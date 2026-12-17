// ============================================================
// [FILE: common/js/tracking/marker-detector.js]
// Детектор ArUco-метки (OpenCV objdetect/aruco, WASM).
//
// Метка используется ТОЛЬКО как триггер появления и начального
// расположения объекта. После размещения детектор отключается,
// а поверхность удерживает обычный LK/гомография/ORB-трекер.
// ============================================================

// Значения enum cv::aruco::PredefinedDictionaryType в OpenCV 4.10.
const DICTIONARY_IDS = {
  DICT_4X4_50: 0,
  DICT_4X4_100: 1,
  DICT_4X4_250: 2,
  DICT_4X4_1000: 3,
  DICT_5X5_50: 4,
  DICT_5X5_100: 5,
  DICT_5X5_250: 6,
  DICT_5X5_1000: 7,
  DICT_6X6_50: 8,
  DICT_6X6_100: 9,
  DICT_6X6_250: 10,
  DICT_6X6_1000: 11,
  DICT_7X7_50: 12,
  DICT_7X7_100: 13,
  DICT_7X7_250: 14,
  DICT_7X7_1000: 15,
  ARUCO_ORIGINAL: 16,
  APRILTAG_16h5: 17,
  APRILTAG_25h9: 18,
  APRILTAG_36h10: 19,
  APRILTAG_36h11: 20,
};

export function resolveDictionaryId(dictionary) {
  if (typeof dictionary === 'number' && Number.isFinite(dictionary)) {
    return dictionary;
  }
  const name = String(dictionary ?? 'DICT_4X4_50').trim();
  if (name in DICTIONARY_IDS) return DICTIONARY_IDS[name];
  const asNumber = Number(name);
  if (Number.isFinite(asNumber)) return asNumber;
  console.warn(
    `[marker] неизвестный словарь "${dictionary}", использую DICT_4X4_50`
  );
  return DICTIONARY_IDS.DICT_4X4_50;
}

export class MarkerDetector {
  constructor({ dictionary = 'DICT_4X4_50', id = 0 } = {}) {
    this.dictionaryId = resolveDictionaryId(dictionary);
    this.targetId = id === null || id === undefined || id === 'any' ? null : Number(id);
    this._dictionary = null;
    this._detector = null;
    this._params = null;
  }

  static isSupported() {
    return (
      typeof window !== 'undefined' &&
      window.__cvReady === true &&
      typeof cv !== 'undefined' &&
      typeof cv.getPredefinedDictionary === 'function' &&
      typeof cv.aruco_ArucoDetector === 'function'
    );
  }

  _ensureDetector() {
    if (this._detector) return true;
    if (!MarkerDetector.isSupported()) return false;

    try {
      this._dictionary = cv.getPredefinedDictionary(this.dictionaryId);
      this._params = new cv.aruco_DetectorParameters();
      const refine = new cv.aruco_RefineParameters(10, 3, true);
      this._detector = new cv.aruco_ArucoDetector(
        this._dictionary,
        this._params,
        refine
      );
      refine?.delete?.();
      return true;
    } catch (e) {
      console.warn('[marker] не удалось создать ArucoDetector:', e);
      this.dispose();
      return false;
    }
  }

  /**
   * Найти метку в grayscale-кадре.
   * @param {cv.Mat} gray — CV_8UC1
   * @returns {null | { id, corners, center:{x,y}, size, angle, cvW, cvH }}
   */
  detect(gray) {
    if (!gray || !this._ensureDetector()) return null;

    const cornersVec = new cv.MatVector();
    const ids = new cv.Mat();
    const rejected = new cv.MatVector();
    let quad = null;

    try {
      try {
        this._detector.detectMarkers(gray, cornersVec, ids, rejected);
      } catch (e1) {
        // На случай сборки без варианта с rejectedImgPoints.
        this._detector.detectMarkers(gray, cornersVec, ids);
      }

      const count = cornersVec.size();
      const idCount = ids.rows * ids.cols;
      if (count <= 0 || idCount <= 0) return null;

      let foundIndex = -1;
      let foundId = -1;
      const n = Math.min(count, idCount);
      for (let i = 0; i < n; i++) {
        const markerId = ids.data32S[i];
        if (this.targetId === null || markerId === this.targetId) {
          foundIndex = i;
          foundId = markerId;
          break;
        }
      }
      if (foundIndex < 0) return null;

      quad = cornersVec.get(foundIndex);
      if (!quad || quad.rows * quad.cols < 4) return null;

      const corners = [];
      const total = quad.rows * quad.cols;
      for (let i = 0; i < Math.min(4, total); i++) {
        corners.push({
          x: quad.data32F[i * 2],
          y: quad.data32F[i * 2 + 1],
        });
      }
      if (corners.length < 4) return null;

      const center = {
        x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4,
        y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4,
      };
      const sideLengths = corners.map((p, i) => {
        const q = corners[(i + 1) % 4];
        return Math.hypot(q.x - p.x, q.y - p.y);
      });
      const size = sideLengths.reduce((a, b) => a + b, 0) / 4;
      const angle = Math.atan2(
        corners[1].y - corners[0].y,
        corners[1].x - corners[0].x
      );

      return {
        id: foundId,
        corners,
        center,
        size,
        angle,
        cvW: gray.cols,
        cvH: gray.rows,
      };
    } catch (e) {
      console.warn('[marker] detect failed:', e);
      return null;
    } finally {
      if (quad) {
        try {
          quad.delete();
        } catch (_) {}
      }
      try {
        cornersVec.delete();
      } catch (_) {}
      try {
        ids.delete();
      } catch (_) {}
      try {
        rejected.delete();
      } catch (_) {}
    }
  }

  dispose() {
    try {
      this._detector?.delete?.();
    } catch (_) {}
    try {
      this._params?.delete?.();
    } catch (_) {}
    try {
      this._dictionary?.delete?.();
    } catch (_) {}
    this._detector = null;
    this._params = null;
    this._dictionary = null;
  }
}
