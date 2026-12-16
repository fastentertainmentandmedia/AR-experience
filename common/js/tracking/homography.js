// homography.js — оценка гомографии (RANSAC), накопление, перенос точки

export class HomographyEstimator {
  constructor() {
    this.Hcum = null;
    this.identity = null;
    this.inlierCount = 0;
    this.ransacThresh = 5.0;
    this.maxInlierError = 0;
    this.lastSuccess = false;
  }

  reset() {
    this.release();
    this.Hcum = cv.Mat.eye(3, 3, cv.CV_64F);
    this.inlierCount = 0;
    this.lastSuccess = false;
  }

  estimate(prevPts, nextPts) {
    return this._estimateInternal(prevPts, nextPts, this.ransacThresh, 8, 0.25, false);
  }

  estimateRelaxed(prevPts, nextPts) {
    return this._estimateInternal(prevPts, nextPts, 8.0, 6, 0.15, true);
  }

  _estimateInternal(prevPts, nextPts, ransacThresh, minInliers, minRatio, relaxed) {
    if (!prevPts || !nextPts || prevPts.rows < 4) return null;

    const mask = new cv.Mat();
    let H = null;
    try {
      H = cv.findHomography(prevPts, nextPts, cv.RANSAC, ransacThresh, mask);
    } catch (e) {
      if (mask) mask.delete();
      if (H) H.delete();
      return null;
    }

    if (!H || H.rows !== 3) {
      if (mask) mask.delete();
      if (H) H.delete();
      return null;
    }

    let inl = 0;
    for (let i = 0; i < mask.rows; i++) if (mask.data[i] === 1) inl++;
    this.inlierCount = inl;

    const ratio = inl / prevPts.rows;

    if (window.__hDebug) {
      console.log(
        `[H] ${relaxed ? 'relaxed' : 'normal'} inliers=${inl}/${prevPts.rows} ` +
        `ratio=${(ratio * 100).toFixed(1)}% thresh=${ransacThresh}`
      );
    }

    if (inl < minInliers || ratio < minRatio) {
      if (window.__hDebug) {
        console.log(`[H] rejected: inliers=${inl} < ${minInliers} || ratio=${ratio.toFixed(2)} < ${minRatio}`);
      }
      mask.delete();
      H.delete();
      this.lastSuccess = false;
      return null;
    }

    if (!this.isReasonable(H)) {
      if (window.__hDebug) {
        console.log(`[H] rejected: isReasonable failed`);
      }
      mask.delete();
      H.delete();
      this.lastSuccess = false;
      return null;
    }

    if (!this.Hcum) this.reset();
    const newCum = new cv.Mat();
    const zero = new cv.Mat();
    cv.gemm(H, this.Hcum, 1.0, zero, 0.0, newCum);
    zero.delete();
    HomographyEstimator.normalizeH(newCum);
    this.Hcum.delete();
    this.Hcum = newCum;

    this.lastSuccess = true;
    return { H, inliers: inl, mask };
  }

  isReasonable(H) {
    const d = H.data64F;
    const h22 = d[8];
    if (Math.abs(h22) < 1e-6) return false;
    const s = Math.abs(d[0]) + Math.abs(d[4]);
    if (s < 1e-4 || s > 1e4) return false;
    if (Math.abs(d[6]) > 0.05 || Math.abs(d[7]) > 0.05) return false;
    return true;
  }

  static normalizeH(H) {
    const d = H.data64F;
    const z = d[8];
    if (Math.abs(z) < 1e-12) return;
    for (let i = 0; i < 9; i++) d[i] /= z;
  }

  applyToPoint(x, y) {
    if (!this.Hcum) return { x, y };
    const d = this.Hcum.data64F;
    const w = d[6] * x + d[7] * y + d[8];
    const nx = (d[0] * x + d[1] * y + d[2]) / w;
    const ny = (d[3] * x + d[4] * y + d[5]) / w;
    return { x: nx, y: ny };
  }

  decomposeAffine() {
    if (!this.Hcum) return null;
    const d = this.Hcum.data64F;
    const a = d[0], b = d[1], c = d[3], e = d[4];
    const scaleX = Math.hypot(a, b);
    const scaleY = Math.hypot(c, e);
    const rotation = Math.atan2(b, a);
    return { scaleX, scaleY, rotation };
  }

  release() {
    if (this.Hcum) { this.Hcum.delete(); this.Hcum = null; }
  }
}