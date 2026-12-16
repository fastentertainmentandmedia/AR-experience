// ============================================================
// [FILE: common/js/debug-overlay.js]
// Диагностический оверлей трекинга + копирование диагностики.
// Адаптировано из Edge/js/debug.js: рисует в CSS-координатах
// через переданный mapPoint(cvX, cvY) -> {x, y}.
// ============================================================

export class DebugOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.visible = false;
    this.stats = {
      placed: false,
      trackingActive: false,
      detected: 0,
      tracked: 0,
      inliers: 0,
      fps: 0,
      homographyStatus: '—',
      anchor: { x: 0, y: 0 },
      prevAnchor: { x: 0, y: 0 },
    };
    this._cssW = 0;
    this._cssH = 0;
  }

  toggle() {
    this.visible = !this.visible;
    this.canvas.classList.toggle('visible', this.visible);
    if (this.visible) {
      // Канвас получает размеры только после появления (display:block),
      // поэтому пересчитываем размер сразу после переключения класса.
      this.resize();
    } else {
      this.ctx.clearRect(0, 0, this._cssW, this._cssH);
    }
    return this.visible;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._cssW = rect.width;
    this._cssH = rect.height;
  }

  update(stats) {
    Object.assign(this.stats, stats);
  }

  getDiagnosticsText(extra = '') {
    const s = this.stats;
    const dAnchor = Math.hypot(
      s.anchor.x - s.prevAnchor.x,
      s.anchor.y - s.prevAnchor.y
    );

    const lines = [
      '=== WebAR Debug ===',
      `Timestamp: ${new Date().toISOString()}`,
      `UserAgent: ${navigator.userAgent}`,
      `OpenCV: ${window.__cvReady ? 'loaded' : 'not ready'}`,
      `CV frame: ${s.cvW || 0}x${s.cvH || 0}`,
      `Screen: ${this._cssW || 0}x${this._cssH || 0}`,
      '',
      `Placed:     ${s.placed}`,
      `Tracking:   ${s.trackingActive}`,
      `Detected:   ${s.detected}`,
      `Tracked:    ${s.tracked}`,
      `Inliers:    ${s.inliers}`,
      `FPS:        ${(s.fps || 0).toFixed(1)}`,
      `Homography: ${s.homographyStatus}`,
      `Anchor:     (${s.anchor.x.toFixed(2)}, ${s.anchor.y.toFixed(2)})`,
      `PrevAnchor: (${s.prevAnchor.x.toFixed(2)}, ${s.prevAnchor.y.toFixed(2)})`,
      `dAnchor:    ${dAnchor.toFixed(2)} px`,
      `Redetect:   ${s.redetectCount ?? 0}`,
      `Relocalize: ${s.relocalizeSuccesses ?? 0}/${s.relocalizeAttempts ?? 0}`,
    ];
    if (extra) lines.push('', extra);
    return lines.join('\n');
  }

  async copyToClipboard(extra = '') {
    const text = this.getDiagnosticsText(extra);

    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        console.warn('Clipboard API failed, trying fallback:', e);
      }
    }

    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      console.error('Fallback copy failed:', e);
      return false;
    }
  }

  /**
   * Отрисовать диагностику.
   * mapPoint(cvX, cvY) переводит координаты CV-кадра в CSS-пиксели оверлея.
   */
  draw({ stats, prevPoints = [], nextPoints = [], anchor, prevAnchor, searchRadius = 100, mapPoint }) {
    if (!this.visible) return;
    this.update(stats);

    if (!this._cssW || !this._cssH) this.resize();
    const ctx = this.ctx;
    const W = this._cssW;
    const H = this._cssH;
    ctx.clearRect(0, 0, W, H);

    if (!mapPoint || !anchor) return;

    const a = mapPoint(anchor.x, anchor.y);

    // 1. Область поиска характерных точек
    const edge = mapPoint(anchor.x + searchRadius, anchor.y);
    const rCss = Math.max(1, Math.abs(edge.x - a.x));
    ctx.strokeStyle = 'rgba(255,255,0,0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(a.x, a.y, rCss, 0, Math.PI * 2);
    ctx.stroke();

    // 2. Векторы движения LK
    if (prevPoints.length && nextPoints.length) {
      ctx.strokeStyle = 'rgba(0,180,255,0.9)';
      ctx.lineWidth = 1.5;
      const n = Math.min(prevPoints.length, nextPoints.length);
      for (let i = 0; i < n; i++) {
        const p1 = mapPoint(prevPoints[i].x, prevPoints[i].y);
        const p2 = mapPoint(nextPoints[i].x, nextPoints[i].y);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }

    // 3. Отслеживаемые точки
    if (nextPoints.length) {
      ctx.fillStyle = 'rgba(0,255,120,0.9)';
      for (const p of nextPoints) {
        const s = mapPoint(p.x, p.y);
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4. Точка привязки
    if (prevAnchor) {
      const pa = mapPoint(prevAnchor.x, prevAnchor.y);
      ctx.strokeStyle = 'rgba(255,80,80,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pa.x, pa.y, 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(255,0,0,0.95)';
    ctx.beginPath();
    ctx.arc(a.x, a.y, 7, 0, Math.PI * 2);
    ctx.fill();

    // 5. Текстовая диагностика
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(10, H - 190, 265, 178);
    ctx.fillStyle = '#fff';
    ctx.font = '12px monospace';
    const s = this.stats;
    const lines = [
      `Placed: ${s.placed}  Tracking: ${s.trackingActive}`,
      `Detected: ${s.detected}`,
      `Tracked:  ${s.tracked}`,
      `Inliers:  ${s.inliers}`,
      `FPS:      ${(s.fps || 0).toFixed(1)}`,
      `Homography: ${s.homographyStatus}`,
      `Anchor:   (${s.anchor.x.toFixed(1)}, ${s.anchor.y.toFixed(1)})`,
      `Prev:     (${s.prevAnchor.x.toFixed(1)}, ${s.prevAnchor.y.toFixed(1)})`,
    ];
    lines.forEach((l, i) => ctx.fillText(l, 18, H - 170 + i * 18));
  }
}
