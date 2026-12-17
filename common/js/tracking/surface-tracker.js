// ============================================================
// [FILE: common/js/tracking/surface-tracker.js]
// Движок удержания виртуального объекта на поверхности.
// Объединяет FeatureTracker (LK + ORB re-localization),
// HomographyEstimator и ObjectPlacement из Edge.
//
// Работает по кадрам: app.js вызывает processFrame() каждый кадр
// рендер-цикла. Размещение — по тапу в CSS-точку экрана.
// ============================================================

import { FeatureTracker } from './feature-tracker.js';
import { ObjectPlacement } from './object-placement.js';
import { MarkerDetector, resolveDictionaryId } from './marker-detector.js';
import { cssToCv } from '../screen-mapping.js';

const SEARCH_RADIUS = 100;
const REDETECT_RATIO = 0.6;
const RELOCALIZE_INTERVAL = 300;
const MIN_POINTS = 8;

export class SurfaceTracker {
  constructor({ video, cvCanvas, callbacks = {} }) {
    this.video = video;
    this.cvCanvas = cvCanvas;
    this.callbacks = callbacks;

    this.tracker = new FeatureTracker();
    this.placement = new ObjectPlacement();

    this.placed = false;
    this.trackingActive = false;
    this.skipFrames = 0;
    this.warmupFrames = 0;
    this.lastVideoTime = -1;
    this.redetectCount = 0;
    this.relocalizeAttempts = 0;
    this.relocalizeSuccesses = 0;
    this.lastRelocalizeTime = 0;

    this.inliers = 0;
    this.trackedCount = 0;
    this.homographyStatus = '—';
    this.lastDebugPrev = [];
    this.lastDebugNext = [];

    // Переиспользуемый RGBA-буфер для getImageData (без cv.imread/imgcodecs).
    this._srcMat = null;

    // ArUco-детектор создаётся лениво только в режиме marker.
    this._markerDetector = null;
    this._markerKey = null;
  }

  /**
   * Найти ArUco-метку в текущем кадре (для режима placement.mode === 'marker').
   * Использует отдельный grayscale-кадр, не меняя состояние LK-трекера.
   */
  detectMarker(markerConfig = {}) {
    if (!this.isCvReady() || !this.video.videoWidth) return null;

    const dictionaryId = resolveDictionaryId(markerConfig.dictionary);
    const targetId =
      markerConfig.id === null ||
      markerConfig.id === undefined ||
      markerConfig.id === 'any'
        ? null
        : Number(markerConfig.id);
    const key = `${dictionaryId}:${targetId}`;

    if (!this._markerDetector || this._markerKey !== key) {
      this._markerDetector?.dispose();
      this._markerDetector = new MarkerDetector({
        dictionary: dictionaryId,
        id: targetId,
      });
      this._markerKey = key;
    }

    const gray = this._getGrayFrame();
    if (!gray) return null;
    try {
      const found = this._markerDetector.detect(gray);
      if (!found) return null;
      const minSize = Number(markerConfig.minSize ?? 24);
      if (minSize > 0 && found.size < minSize) return null;
      return found;
    } finally {
      gray.delete();
    }
  }

  isCvReady() {
    return (
      window.__cvReady === true &&
      typeof cv !== 'undefined' &&
      typeof cv.findHomography === 'function'
    );
  }

  get cvWidth() {
    return this.cvCanvas.width;
  }

  get cvHeight() {
    return this.cvCanvas.height;
  }

  // ---------- Захват grayscale-кадра из видео ----------
  // cv.imread/imcodecs в slim-сборку не входят: читаем пиксели через
  // getImageData и копируем их в переиспользуемый cv.Mat.
  _getGrayFrame() {
    const canvas = this.cvCanvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!this.video.videoWidth) return null;
    ctx.drawImage(this.video, 0, 0, canvas.width, canvas.height);

    try {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

      if (
        !this._srcMat ||
        this._srcMat.rows !== canvas.height ||
        this._srcMat.cols !== canvas.width
      ) {
        this._srcMat?.delete();
        this._srcMat = new cv.Mat(canvas.height, canvas.width, cv.CV_8UC4);
      }

      this._srcMat.data.set(imgData.data);
      const gray = new cv.Mat();
      cv.cvtColor(this._srcMat, gray, cv.COLOR_RGBA2GRAY);
      return gray;
    } catch (e) {
      console.error('getGrayFrame failed:', e);
      return null;
    }
  }

  _releaseSrcMat() {
    if (this._srcMat) {
      this._srcMat.delete();
      this._srcMat = null;
    }
  }

  _extractPoints(mat) {
    const pts = [];
    if (!mat) return pts;
    for (let i = 0; i < mat.rows; i++) {
      pts.push({
        x: mat.data32F[i * 2],
        y: mat.data32F[i * 2 + 1],
      });
    }
    return pts;
  }

  /**
   * Разместить объект по тапу.
   * cssX/cssY — координаты внутри контейнера (CSS px).
   * Возвращает { ok, reason?, points?, anchor?, cvW?, cvH? }.
   */
  placeAtCss(cssX, cssY, rectW, rectH) {
    if (!this.isCvReady()) {
      return { ok: false, reason: 'cv-loading' };
    }
    if (!this.video.videoWidth || !this.video.videoHeight) {
      return { ok: false, reason: 'no-video' };
    }

    const cvW = this.cvCanvas.width;
    const cvH = this.cvCanvas.height;
    const cvPoint = cssToCv(cssX, cssY, rectW, rectH, cvW, cvH);
    if (!cvPoint.inside) {
      return { ok: false, reason: 'outside' };
    }

    const gray = this._getGrayFrame();
    if (!gray) return { ok: false, reason: 'no-frame' };

    // Не разрушаем текущий трекинг, если в точке тапа мало текстуры
    const count = this.tracker.countFeaturesInRegion(
      gray, cvPoint.x, cvPoint.y, SEARCH_RADIUS
    );
    if (count < MIN_POINTS) {
      gray.delete();
      return { ok: false, reason: 'few-points', points: count };
    }

    const n = this.tracker.detectInRegion(
      gray, Math.round(cvPoint.x), Math.round(cvPoint.y), SEARCH_RADIUS
    );
    if (n < MIN_POINTS) {
      gray.delete();
      return { ok: false, reason: 'few-points', points: n };
    }

    // Сохраняем эталон для re-localization (ORB)
    try {
      this.tracker.saveReference(gray, cvPoint.x, cvPoint.y);
    } catch (e) {
      console.warn('[tracker] saveReference failed:', e);
    }
    gray.delete();

    this.placement.placeAt(cvPoint.x, cvPoint.y);
    this.placed = true;
    this.trackingActive = true;
    this.skipFrames = 2;
    this.warmupFrames = 5;
    this.lastVideoTime = -1;
    this.redetectCount = 0;
    this.relocalizeAttempts = 0;
    this.relocalizeSuccesses = 0;
    this.lastRelocalizeTime = 0;
    this.inliers = 0;
    this.trackedCount = n;
    this.homographyStatus = 'OK';
    this.lastDebugPrev = [];
    this.lastDebugNext = [];

    return {
      ok: true,
      points: n,
      anchor: { x: cvPoint.x, y: cvPoint.y },
      cvW,
      cvH,
    };
  }

  /** Полностью убрать объект и освободить память OpenCV. */
  remove() {
    this.placement.remove();
    this.tracker.reset();
    this.tracker.releaseReference();
    this._releaseSrcMat();
    this._markerDetector?.dispose();
    this._markerDetector = null;
    this._markerKey = null;
    this.placed = false;
    this.trackingActive = false;
    this.skipFrames = 0;
    this.warmupFrames = 0;
    this.lastVideoTime = -1;
    this.redetectCount = 0;
    this.relocalizeAttempts = 0;
    this.relocalizeSuccesses = 0;
    this.lastRelocalizeTime = 0;
    this.inliers = 0;
    this.trackedCount = 0;
    this.homographyStatus = '—';
    this.lastDebugPrev = [];
    this.lastDebugNext = [];
  }

  /** Сброс при смене камеры / остановке. */
  reset() {
    this.remove();
  }

  getAnchor() {
    return this.placement.getAnchor();
  }

  getPrevAnchor() {
    return this.placement.getPrevAnchor();
  }

  // ---------- Главный шаг трекинга (вызывается каждый кадр) ----------
  processFrame() {
    if (!this.placed) return;
    if (!this.isCvReady()) return;
    if (!this.video.videoWidth) return;

    // Если объект размещён, но трекинг потерян — пробуем relocalization
    if (!this.trackingActive) {
      this._tryRelocalize();
      return;
    }

    if (this.skipFrames > 0) {
      this.skipFrames--;
      const g = this._getGrayFrame();
      if (g) {
        if (this.tracker.prevGray) this.tracker.prevGray.delete();
        this.tracker.prevGray = g;
        this.lastVideoTime = this.video.currentTime;
      }
      return;
    }

    if (this.video.currentTime === this.lastVideoTime) {
      return;
    }
    this.lastVideoTime = this.video.currentTime;

    const gray = this._getGrayFrame();
    if (!gray) return;

    const result = this.tracker.track(gray);
    if (!result) {
      gray.delete();
      return;
    }

    const { prevPts, nextPts, status, err } = result;
    if (this.warmupFrames > 0) this.warmupFrames--;

    const filtered = FeatureTracker.filterGoodPoints(prevPts, nextPts, status, err);
    status.delete();
    err.delete();

    const trackedCount = filtered.count;
    this.trackedCount = trackedCount;

    if (trackedCount < MIN_POINTS) {
      if (filtered.goodPrev) filtered.goodPrev.delete();
      if (filtered.goodNext) filtered.goodNext.delete();
      nextPts.delete();
      this.lastDebugPrev = [];
      this.lastDebugNext = [];

      this.placement.lostFrames++;
      if (this.placement.lostFrames > 3) {
        this.trackingActive = false;
        this.homographyStatus = 'LOST';
        this.callbacks.onTrackingLost?.({ reason: 'low-points' });
      }
      gray.delete();
      return;
    }

    // Отладочные точки (до удаления матриц)
    if (filtered.goodPrev && filtered.goodNext) {
      this.lastDebugPrev = this._extractPoints(filtered.goodPrev);
      this.lastDebugNext = this._extractPoints(filtered.goodNext);
    }

    let hRes = this.placement.estimator.estimate(filtered.goodPrev, filtered.goodNext);
    let relaxed = false;

    if (!hRes && trackedCount >= 12) {
      hRes = this.placement.estimator.estimateRelaxed(filtered.goodPrev, filtered.goodNext);
      if (hRes) relaxed = true;
    }

    if (hRes) {
      this.placement.lostFrames = 0;
      this.placement.updateFromHomography();
      this.inliers = hRes.inliers;
      this.homographyStatus = relaxed ? 'OK (relaxed)' : 'OK';

      const affine = this.placement.estimator.decomposeAffine();
      this.callbacks.onTracked?.({
        affine,
        baseScale: this.placement.anchorBaseScale,
        tracked: trackedCount,
        inliers: hRes.inliers,
        relaxed,
        detected: this.tracker.initialPointCount,
      });

      const a = this.placement.getAnchor();
      const needRedetect =
        trackedCount < this.tracker.initialPointCount * REDETECT_RATIO;

      if (needRedetect) {
        filtered.goodPrev.delete();
        filtered.goodNext.delete();

        const n = this.tracker.detectInRegion(
          gray, Math.round(a.x), Math.round(a.y), SEARCH_RADIUS
        );
        this.tracker.initialPointCount = n;
        this.redetectCount++;
        this.lastDebugPrev = [];
        this.lastDebugNext = [];
      } else {
        const newPrev = filtered.goodNext.clone();
        this.tracker.commitTrackedPoints(newPrev, gray);
        filtered.goodPrev.delete();
        filtered.goodNext.delete();
      }

      hRes.mask.delete();
      hRes.H.delete();
    } else {
      if (filtered.goodPrev) filtered.goodPrev.delete();
      if (filtered.goodNext) filtered.goodNext.delete();
      this.lastDebugPrev = [];
      this.lastDebugNext = [];
      this.homographyStatus = 'FAIL';

      this.placement.lostFrames++;
      if (this.placement.lostFrames > 5) {
        this.trackingActive = false;
        this.callbacks.onTrackingLost?.({ reason: 'homography' });
      }
    }

    nextPts.delete();
    gray.delete();
  }

  // ---------- RE-LOCALIZATION (ORB) ----------
  _tryRelocalize() {
    const now = performance.now();
    if (now - this.lastRelocalizeTime < RELOCALIZE_INTERVAL) return;
    this.lastRelocalizeTime = now;

    const gray = this._getGrayFrame();
    if (!gray) return;

    this.relocalizeAttempts++;
    let res = null;
    try {
      res = this.tracker.relocalize(gray);
    } catch (e) {
      console.warn('[tracker] relocalize failed:', e);
      res = null;
    }

    if (!res) {
      gray.delete();
      return;
    }

    this.relocalizeSuccesses++;
    console.log(
      `[RELOCALIZE] #${this.relocalizeSuccesses} OK: ` +
      `${res.inliers} inliers, anchor -> (${res.anchor.x.toFixed(1)}, ${res.anchor.y.toFixed(1)})`
    );

    this.placement.setAnchorFromRelocalization(res.anchor);
    this.placement.setHomographyFromRelocalization(res.H);
    this.tracker.commitRelocalization(res.matchedPts, gray);

    this.placement.lostFrames = 0;
    this.trackingActive = true;
    this.skipFrames = 2;
    this.warmupFrames = 3;
    this.lastVideoTime = -1;
    this.inliers = res.inliers;
    this.homographyStatus = 'RELOCALIZED';

    res.H.delete();
    gray.delete();

    this.callbacks.onRelocalized?.({
      inliers: res.inliers,
      anchor: res.anchor,
    });
  }

  getDebugState() {
    return {
      placed: this.placed,
      trackingActive: this.trackingActive,
      detected: this.tracker.initialPointCount,
      tracked: this.trackedCount,
      inliers: this.inliers,
      homographyStatus: this.homographyStatus,
      anchor: this.getAnchor() || { x: 0, y: 0 },
      prevAnchor: this.getPrevAnchor() || { x: 0, y: 0 },
      redetectCount: this.redetectCount,
      relocalizeAttempts: this.relocalizeAttempts,
      relocalizeSuccesses: this.relocalizeSuccesses,
      prevPoints: this.lastDebugPrev,
      nextPoints: this.lastDebugNext,
      cvW: this.cvCanvas.width,
      cvH: this.cvCanvas.height,
      searchRadius: SEARCH_RADIUS,
    };
  }
}
