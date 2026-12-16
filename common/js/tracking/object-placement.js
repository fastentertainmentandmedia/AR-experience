// ============================================================
// [FILE: common/js/tracking/object-placement.js]
// Координация размещения и обновления якоря на поверхности.
// Не зависит от сцены: хранит координаты якоря в CV-кадре.
// (Адаптировано из Edge/js/object-placement.js)
// ============================================================

import { HomographyEstimator } from './homography.js';

export class ObjectPlacement {
  constructor() {
    this.estimator = new HomographyEstimator();
    this.anchorImage0 = null;
    this.anchorCurrent = null;
    this.prevAnchor = null;
    this.anchorBaseScale = 1.0;
    this.placed = false;
    this.lostFrames = 0;
  }

  placeAt(cvX, cvY) {
    this.anchorImage0 = { x: cvX, y: cvY };
    this.anchorCurrent = { x: cvX, y: cvY };
    this.prevAnchor = { x: cvX, y: cvY };
    this.placed = true;
    this.lostFrames = 0;
    this.estimator.reset();
    this.anchorBaseScale = 1.0;
  }

  remove() {
    this.placed = false;
    this.anchorImage0 = null;
    this.anchorCurrent = null;
    this.prevAnchor = null;
    this.lostFrames = 0;
    this.estimator.release();
  }

  resetTracking() {
    if (!this.placed) return;
    this.estimator.reset();
    if (this.anchorImage0) {
      this.anchorCurrent = { x: this.anchorImage0.x, y: this.anchorImage0.y };
      this.prevAnchor = { x: this.anchorImage0.x, y: this.anchorImage0.y };
    }
    this.lostFrames = 0;
  }

  updateFromHomography() {
    if (!this.placed || !this.anchorImage0) return false;
    this.prevAnchor = { ...this.anchorCurrent };
    const p = this.estimator.applyToPoint(this.anchorImage0.x, this.anchorImage0.y);
    if (!isFinite(p.x) || !isFinite(p.y)) return false;
    this.anchorCurrent = p;
    return true;
  }

  // === RE-LOCALIZATION SUPPORT ===

  setAnchorFromRelocalization(newAnchor) {
    if (!this.placed) return;
    this.prevAnchor = { ...this.anchorCurrent };
    this.anchorCurrent = { x: newAnchor.x, y: newAnchor.y };
    this.lostFrames = 0;
  }

  setHomographyFromRelocalization(H) {
    this.estimator.release();
    const Hcopy = new cv.Mat();
    H.copyTo(Hcopy);
    this.estimator.Hcum = Hcopy;
    this.estimator.lastSuccess = true;
  }

  getAnchor() {
    return this.anchorCurrent;
  }

  getPrevAnchor() {
    return this.prevAnchor;
  }
}
