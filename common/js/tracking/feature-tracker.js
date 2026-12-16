// feature-tracking.js — поиск характерных точек, LK, ORB re-localization

export class FeatureTracker {
  constructor() {
    this.prevGray = null;
    this.prevPoints = null;
    this.currentPoints = null;
    this.anchors = [];
    this.initialPointCount = 0;
    this.trackingActive = false;

    // === Reference state для re-localization (ORB) ===
    this.refGray = null;
    this.refKeypoints = null;      // cv.KeyPointVector
    this.refDescriptors = null;    // cv.Mat (N×32, CV_8U)
    this.refAnchor = null;         // { x, y } — координаты якоря на эталонном кадре
  }

  /**
   * Неразрушающая проверка: сколько характерных точек есть в окрестности.
   * Используется перед попыткой размещения, чтобы не сломать текущий трекинг,
   * если палец попал на однотонную область.
   */
  countFeaturesInRegion(gray, cx, cy, radius = 100) {
    const mask = new cv.Mat.zeros(gray.rows, gray.cols, cv.CV_8UC1);
    cv.circle(mask, new cv.Point(Math.round(cx), Math.round(cy)), radius, new cv.Scalar(255), -1);
    const corners = new cv.Mat();
    let count = 0;
    try {
      cv.goodFeaturesToTrack(
        gray, corners, 150, 0.01, 12,
        mask, 5, false, 0.04
      );
      count = corners.rows;
    } catch (e) {
      count = 0;
    }
    corners.delete();
    mask.delete();
    return count;
  }

  detectInRegion(gray, cx, cy, radius = 100) {
    this.releasePoints();
    if (this.prevGray) { this.prevGray.delete(); this.prevGray = null; }
    this.prevGray = gray.clone();

    const mask = new cv.Mat.zeros(gray.rows, gray.cols, cv.CV_8UC1);
    cv.circle(mask, new cv.Point(cx, cy), radius, new cv.Scalar(255), -1);

    const maxCorners = 150;
    const quality = 0.01;
    const minDistance = 12;
    const blockSize = 5;
    let corners = new cv.Mat();
    try {
      cv.goodFeaturesToTrack(
        gray, corners, maxCorners, quality, minDistance,
        mask, blockSize, false, 0.04
      );
    } catch (e) {
      mask.delete();
      if (corners) corners.delete();
      this.trackingActive = false;
      return 0;
    }

    if (corners.rows > 80) {
      const kept = [];
      const step = Math.ceil(corners.rows / 80);
      for (let i = 0; i < corners.rows; i += step) {
        const p = corners.data32F.slice(i * 2, i * 2 + 2);
        kept.push(p[0], p[1]);
      }
      const newCorners = cv.matFromArray(kept.length / 2, 1, cv.CV_32FC2, kept);
      corners.delete();
      corners = newCorners;
    }

    this.prevPoints = corners;
    this.initialPointCount = corners.rows;
    this.anchors = [];
    for (let i = 0; i < corners.rows; i++) {
      this.anchors.push({ x: corners.data32F[i * 2], y: corners.data32F[i * 2 + 1] });
    }

    mask.delete();
    this.trackingActive = corners.rows >= 8;
    return corners.rows;
  }

  track(gray) {
    if (!this.prevGray || !this.prevPoints || this.prevPoints.rows < 8) {
      return null;
    }

    const nextPts = new cv.Mat();
    const status = new cv.Mat();
    const err = new cv.Mat();

    const winSize = new cv.Size(21, 21);
    const maxLevel = 3;
    const criteria = new cv.TermCriteria(
      cv.TermCriteria_EPS | cv.TermCriteria_COUNT, 30, 0.01
    );

    try {
      cv.calcOpticalFlowPyrLK(
        this.prevGray, gray, this.prevPoints, nextPts,
        status, err, winSize, maxLevel, criteria
      );
    } catch (e) {
      nextPts.delete(); status.delete(); err.delete();
      return null;
    }

    return { prevPts: this.prevPoints, nextPts, status, err };
  }

  commitTrackedPoints(goodNextPts, gray) {
    if (this.prevPoints) this.prevPoints.delete();
    if (this.prevGray) this.prevGray.delete();

    this.prevPoints = goodNextPts;
    this.prevGray = gray.clone();
  }

  // =========================================================
  // === RE-LOCALIZATION (ORB) ===
  // =========================================================

  /**
   * Сохранить эталон для re-localization.
   * Вызывается при размещении объекта.
   * @param {cv.Mat} gray — grayscale-кадр в момент размещения
   * @param {number} anchorX — координата якоря
   * @param {number} anchorY
   */
  saveReference(gray, anchorX, anchorY) {
    this.releaseReference();

    this.refGray = gray.clone();
    this.refAnchor = { x: anchorX, y: anchorY };

    const orb = new cv.ORB(1000);
    this.refKeypoints = new cv.KeyPointVector();
    this.refDescriptors = new cv.Mat();

    try {
      orb.detectAndCompute(gray, new cv.Mat(), this.refKeypoints, this.refDescriptors);
    } catch (e) {
      console.warn('[ORB] saveReference failed:', e);
      this.releaseReference();
      orb.delete();
      return;
    }
    orb.delete();

    console.log(`[ORB] reference saved: ${this.refKeypoints.size()} keypoints, ` +
                `${this.refDescriptors.rows} descriptors`);
  }

  /**
   * Попытаться найти эталон в текущем кадре через ORB + feature matching.
   * Возвращает { anchor: {x, y}, H: cv.Mat, inliers: number, matchedPts: cv.Mat }
   * или null, если не удалось.
   *
   * ВАЖНО: возвращаемый H — это гомография ref → current (CV_64F 3×3).
   * matchedPts — точки в текущем кадре (CV_32FC2), готовые для LK.
   */
  relocalize(gray) {
    if (!this.refDescriptors || !this.refKeypoints || this.refDescriptors.rows < 15) {
      return null;
    }

    const orb = new cv.ORB(1000);
    const curKeypoints = new cv.KeyPointVector();
    const curDescriptors = new cv.Mat();

    try {
      orb.detectAndCompute(gray, new cv.Mat(), curKeypoints, curDescriptors);
    } catch (e) {
      console.warn('[ORB] detectAndCompute failed:', e);
      orb.delete();
      curKeypoints.delete();
      curDescriptors.delete();
      return null;
    }
    orb.delete();

    if (curDescriptors.rows < 15) {
      curKeypoints.delete();
      curDescriptors.delete();
      return null;
    }

    // BFMatcher с Hamming distance + knnMatch (k=2) для ratio test
    const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
    const knnMatches = new cv.DMatchVectorVector();
    try {
      matcher.knnMatch(curDescriptors, this.refDescriptors, knnMatches, 2);
    } catch (e) {
      console.warn('[ORB] knnMatch failed:', e);
      matcher.delete();
      curKeypoints.delete();
      curDescriptors.delete();
      knnMatches.delete();
      return null;
    }
    matcher.delete();

    // Ratio test (Lowe, 0.75)
    const RATIO = 0.75;
    const refPtsArr = [];
    const curPtsArr = [];
    let goodCount = 0;

    for (let i = 0; i < knnMatches.size(); i++) {
      const pair = knnMatches.get(i);
      if (pair.size() < 2) continue;
      const m1 = pair.get(0);
      const m2 = pair.get(1);
      if (m1.distance < RATIO * m2.distance) {
        // m1.queryIdx — индекс в curDescriptors (текущий кадр)
        // m1.trainIdx — индекс в refDescriptors (эталон)
        const curKp = curKeypoints.get(m1.queryIdx);
        const refKp = this.refKeypoints.get(m1.trainIdx);
        refPtsArr.push(refKp.pt.x, refKp.pt.y);
        curPtsArr.push(curKp.pt.x, curKp.pt.y);
        goodCount++;
      }
    }

    // Освобождаем временные
    knnMatches.delete();
    curDescriptors.delete();

    if (goodCount < 15) {
      if (window.__orbDebug) console.log(`[ORB] relocalize: only ${goodCount} good matches (need 15)`);
      curKeypoints.delete();
      return null;
    }

    const refPts = cv.matFromArray(goodCount, 1, cv.CV_32FC2, refPtsArr);
    const curPts = cv.matFromArray(goodCount, 1, cv.CV_32FC2, curPtsArr);

    // findHomography ref -> current
    const mask = new cv.Mat();
    let H = null;
    try {
      H = cv.findHomography(refPts, curPts, cv.RANSAC, 5.0, mask);
    } catch (e) {
      console.warn('[ORB] findHomography failed:', e);
      refPts.delete(); curPts.delete(); mask.delete(); curKeypoints.delete();
      return null;
    }

    if (!H || H.rows !== 3) {
      refPts.delete(); curPts.delete(); mask.delete(); curKeypoints.delete();
      if (H) H.delete();
      return null;
    }

    // Подсчёт inliers
    let inl = 0;
    for (let i = 0; i < mask.rows; i++) if (mask.data[i] === 1) inl++;

    if (inl < 10) {
      if (window.__orbDebug) console.log(`[ORB] relocalize: only ${inl} inliers (need 10)`);
      refPts.delete(); curPts.delete(); mask.delete(); curKeypoints.delete();
      H.delete();
      return null;
    }

    // Проверка разумности H
    if (!FeatureTracker._isReasonableH(H)) {
      if (window.__orbDebug) console.log(`[ORB] relocalize: isReasonable failed`);
      refPts.delete(); curPts.delete(); mask.delete(); curKeypoints.delete();
      H.delete();
      return null;
    }

    // Перенос якоря: anchor_ref -> anchor_current
    const anchorCur = FeatureTracker._applyH(H, this.refAnchor.x, this.refAnchor.y);
    if (!isFinite(anchorCur.x) || !isFinite(anchorCur.y)) {
      refPts.delete(); curPts.delete(); mask.delete(); curKeypoints.delete();
      H.delete();
      return null;
    }

    // Собираем inlier-точки в текущем кадре (для LK)
    const inlierArr = [];
    for (let i = 0; i < mask.rows; i++) {
      if (mask.data[i] === 1) {
        inlierArr.push(curPts.data32F[i * 2], curPts.data32F[i * 2 + 1]);
      }
    }
    const matchedPts = cv.matFromArray(inl, 1, cv.CV_32FC2, inlierArr);

    refPts.delete();
    curPts.delete();
    mask.delete();
    curKeypoints.delete();

    if (window.__orbDebug) {
      console.log(`[ORB] relocalize OK: ${goodCount} matches, ${inl} inliers, ` +
                  `anchor -> (${anchorCur.x.toFixed(1)}, ${anchorCur.y.toFixed(1)})`);
    }

    return { anchor: anchorCur, H, inliers: inl, matchedPts };
  }

  /**
   * После успешной re-localization — установить состояние трекера:
   * prevGray = текущий кадр, prevPoints = inlier-точки.
   */
  commitRelocalization(matchedPts, gray) {
    if (this.prevPoints) this.prevPoints.delete();
    if (this.prevGray) this.prevGray.delete();

    this.prevPoints = matchedPts;
    this.prevGray = gray.clone();
    this.initialPointCount = matchedPts.rows;
    this.trackingActive = matchedPts.rows >= 8;
  }

  static _applyH(H, x, y) {
    const d = H.data64F;
    const w = d[6] * x + d[7] * y + d[8];
    return {
      x: (d[0] * x + d[1] * y + d[2]) / w,
      y: (d[3] * x + d[4] * y + d[5]) / w
    };
  }

  static _isReasonableH(H) {
    const d = H.data64F;
    const h22 = d[8];
    if (Math.abs(h22) < 1e-6) return false;
    const s = Math.abs(d[0]) + Math.abs(d[4]);
    if (s < 1e-4 || s > 1e4) return false;
    if (Math.abs(d[6]) > 0.1 || Math.abs(d[7]) > 0.1) return false;
    return true;
  }

  releaseReference() {
    if (this.refGray) { this.refGray.delete(); this.refGray = null; }
    if (this.refKeypoints) { this.refKeypoints.delete(); this.refKeypoints = null; }
    if (this.refDescriptors) { this.refDescriptors.delete(); this.refDescriptors = null; }
    this.refAnchor = null;
  }

  reset() {
    this.releasePoints();
    if (this.prevGray) { this.prevGray.delete(); this.prevGray = null; }
    this.anchors = [];
    this.initialPointCount = 0;
    this.trackingActive = false;
    // reference НЕ сбрасываем — он нужен для re-localization после resetTracking
  }

  releasePoints() {
    if (this.prevPoints) { this.prevPoints.delete(); this.prevPoints = null; }
    if (this.currentPoints) { this.currentPoints.delete(); this.currentPoints = null; }
  }

  static filterGoodPoints(prevPts, nextPts, status, err, maxErr = 60, maxJump = 150) {
    const errs = [];
    for (let i = 0; i < status.rows; i++) {
      if (status.data[i] === 1) {
        const e = err.data[i];
        if (isFinite(e)) errs.push(e);
      }
    }
    if (errs.length === 0) return { goodPrev: null, goodNext: null, count: 0 };

    errs.sort((a, b) => a - b);
    const median = errs[Math.floor(errs.length / 2)];
    const adaptiveMaxErr = Math.max(maxErr, Math.min(median * 5, 2000));

    const goodPrevArr = [];
    const goodNextArr = [];
    let statusOk = 0, errOk = 0, jumpOk = 0;
    const n = status.rows;
    for (let i = 0; i < n; i++) {
      if (status.data[i] !== 1) continue;
      statusOk++;
      const e = err.data[i];
      if (!isFinite(e) || e > adaptiveMaxErr) continue;
      errOk++;

      const px = prevPts.data32F[i * 2];
      const py = prevPts.data32F[i * 2 + 1];
      const nx = nextPts.data32F[i * 2];
      const ny = nextPts.data32F[i * 2 + 1];

      if (!isFinite(px) || !isFinite(py) || !isFinite(nx) || !isFinite(ny)) continue;
      if (Math.hypot(nx - px, ny - py) > maxJump) continue;
      jumpOk++;

      goodPrevArr.push(px, py);
      goodNextArr.push(nx, ny);
    }

    if (window.__lkDebug) {
      console.log(
        `[LK] status=${statusOk}/${n} err=${errOk}/${statusOk} jump=${jumpOk}/${errOk} ` +
        `median=${median.toFixed(1)} threshold=${adaptiveMaxErr.toFixed(1)}`
      );
    }

    const count = goodPrevArr.length / 2;
    if (count === 0) return { goodPrev: null, goodNext: null, count: 0 };
    const goodPrev = cv.matFromArray(count, 1, cv.CV_32FC2, goodPrevArr);
    const goodNext = cv.matFromArray(count, 1, cv.CV_32FC2, goodNextArr);
    return { goodPrev, goodNext, count };
  }
}