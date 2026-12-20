// ============================================================
// [FILE: common/js/frame-compositor.js]
// Сборка итогового кадра «как на экране» для фото и записи видео.
//
// WebGL-холст уже содержит фон камеры (фильтр), 3D-модели, картинки
// и эффекты. DOM-видео (обычное и с шейдером) живёт в оверлее поверх
// холста, поэтому переносится в кадр отдельно — с учётом:
//   • CSS-трансформации (perspective, rotateX/Y/Z, scale, translate),
//     включая трансформации обёртки и transform-origin;
//   • прозрачности обёртки и самого media-элемента;
//   • растушёвки краёв (feather, data-feather от video-adapter);
//   • скругления углов (border-radius);
//   • порядка слоёв (z-index обёртки, затем DOM-порядок).
//
// Аффинные преобразования рисуются напрямую через setTransform,
// перспектива — проекцией сетки (аффинные треугольники), т.к.
// 2D-контекст не умеет гомографию.
// ============================================================

const PERSPECTIVE_CELL_PX = 64;
const MAX_GRID = 8;
const TRIANGLE_EXPAND_PX = 0.6;

let layerBuffer = null;
let layerBufferCtx = null;
let maskBuffer = null;
let maskBufferCtx = null;

function parseCssNumber(value, fallback = 0) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseTransformOrigin(style, width, height) {
  const parts = String(style.transformOrigin || '').trim().split(/\s+/);
  const resolve = (raw, size) => {
    if (!raw) return size / 2;
    if (raw.endsWith('%')) return (parseCssNumber(raw, 50) / 100) * size;
    return parseCssNumber(raw, size / 2);
  };
  return {
    x: resolve(parts[0], width),
    y: resolve(parts[1] ?? '50%', height),
  };
}

// Позиция узла относительно его offsetParent (для absolute/fixed берём
// вычисленные left/top — они не округляются до целых пикселей).
function layoutPosition(node) {
  const style = getComputedStyle(node);
  if (style.position === 'absolute' || style.position === 'fixed') {
    const left = parseFloat(style.left);
    const top = parseFloat(style.top);
    return {
      x: Number.isFinite(left) ? left : node.offsetLeft || 0,
      y: Number.isFinite(top) ? top : node.offsetTop || 0,
    };
  }
  return { x: node.offsetLeft || 0, y: node.offsetTop || 0 };
}

function collectChain(element, container) {
  const chain = [];
  let node = element;
  while (node && node !== container) {
    chain.push(node);
    node = node.parentElement;
  }
  return chain.reverse();
}

// Матрица «локальные CSS-координаты media → координаты viewport».
function buildMediaMatrix(media, container, containerRect) {
  const chain = collectChain(media, container);
  let matrix = new DOMMatrix().translate(containerRect.left, containerRect.top);

  for (const node of chain) {
    const style = getComputedStyle(node);
    const pos = layoutPosition(node);
    matrix = matrix.translate(pos.x, pos.y);

    const transform = style.transform;
    if (!transform || transform === 'none') continue;

    let nodeMatrix = null;
    try {
      nodeMatrix = new DOMMatrix(transform);
    } catch {
      nodeMatrix = null;
    }
    if (!nodeMatrix) continue;

    const width = node === media ? media.offsetWidth : (node.offsetWidth || 0);
    const height = node === media ? media.offsetHeight : (node.offsetHeight || 0);
    const origin = parseTransformOrigin(style, width, height);
    matrix = matrix
      .translate(origin.x, origin.y)
      .multiply(nodeMatrix)
      .translate(-origin.x, -origin.y);
  }

  return matrix;
}

function projectPoint(matrix, localX, localY, containerRect, scaleX, scaleY) {
  const p = new DOMPoint(localX, localY, 0, 1).matrixTransform(matrix);
  const w = p.w || 1;
  return {
    x: (p.x / w - containerRect.left) * scaleX,
    y: (p.y / w - containerRect.top) * scaleY,
    w,
  };
}

// Аффинная матрица (a,b,c,d,e,f для ctx.setTransform), переводящая
// локальные точки p0,p1,p2 в экранные (x,y) этих же точек.
function triangleAffine(p0, p1, p2) {
  const u1 = p1.lx - p0.lx;
  const v1 = p1.ly - p0.ly;
  const u2 = p2.lx - p0.lx;
  const v2 = p2.ly - p0.ly;
  const det = u1 * v2 - u2 * v1;
  if (!det) return null;

  const dx1 = p1.x - p0.x;
  const dx2 = p2.x - p0.x;
  const dy1 = p1.y - p0.y;
  const dy2 = p2.y - p0.y;

  const a = (dx1 * v2 - dx2 * v1) / det;
  const c = (dx2 * u1 - dx1 * u2) / det;
  const b = (dy1 * v2 - dy2 * v1) / det;
  const d = (dy2 * u1 - dy1 * u2) / det;

  return {
    a,
    b,
    c,
    d,
    e: p0.x - a * p0.lx - c * p0.ly,
    f: p0.y - b * p0.lx - d * p0.ly,
  };
}

function expandTriangle(points, px) {
  const cx = (points[0].x + points[1].x + points[2].x) / 3;
  const cy = (points[0].y + points[1].y + points[2].y) / 3;
  return points.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / len) * px, y: p.y + (dy / len) * px };
  });
}

function getLayerBuffer() {
  if (!layerBuffer) {
    layerBuffer = document.createElement('canvas');
    layerBufferCtx = layerBuffer.getContext('2d');
  }
  return { canvas: layerBuffer, ctx: layerBufferCtx };
}

function getMaskBuffer() {
  if (!maskBuffer) {
    maskBuffer = document.createElement('canvas');
    maskBufferCtx = maskBuffer.getContext('2d');
  }
  return { canvas: maskBuffer, ctx: maskBufferCtx };
}

function roundedRectPath(ctx, x, y, width, height, radii) {
  const maxR = Math.min(width, height) / 2;
  const [tl, tr, br, bl] = radii.map((r) => Math.max(0, Math.min(r, maxR)));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + width - tr, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + tr);
  ctx.lineTo(x + width, y + height - br);
  ctx.quadraticCurveTo(x + width, y + height, x + width - br, y + height);
  ctx.lineTo(x + bl, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - bl);
  ctx.lineTo(x, y + tl);
  ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

function readRadii(style) {
  return [
    parseCssNumber(style.borderTopLeftRadius),
    parseCssNumber(style.borderTopRightRadius),
    parseCssNumber(style.borderBottomRightRadius),
    parseCssNumber(style.borderBottomLeftRadius),
  ];
}

function addFeatherStops(gradient, frac) {
  const t = Math.max(0, Math.min(0.5, frac));
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(t, 'rgba(0,0,0,1)');
  gradient.addColorStop(1 - t, 'rgba(0,0,0,1)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
}

// Растушёвка краёв (как CSS-маска из video-adapter):
// горизонтальный градиент × вертикальный (destination-in).
function applyFeatherMask(ctx, width, height, pct) {
  const frac = Math.max(0, Math.min(50, pct)) / 100;
  if (frac <= 0) return;

  const mask = getMaskBuffer();
  if (mask.canvas.width !== width || mask.canvas.height !== height) {
    mask.canvas.width = width;
    mask.canvas.height = height;
  }
  const mctx = mask.ctx;
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.globalAlpha = 1;
  mctx.globalCompositeOperation = 'source-over';
  mctx.clearRect(0, 0, width, height);

  let gradient = mctx.createLinearGradient(0, 0, width, 0);
  addFeatherStops(gradient, frac);
  mctx.fillStyle = gradient;
  mctx.fillRect(0, 0, width, height);

  mctx.globalCompositeOperation = 'destination-in';
  gradient = mctx.createLinearGradient(0, 0, 0, height);
  addFeatherStops(gradient, frac);
  mctx.fillStyle = gradient;
  mctx.fillRect(0, 0, width, height);
  mctx.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask.canvas, 0, 0);
  ctx.restore();
}

// Подготовить промежуточный слой: media с скруглением и растушёвкой.
function prepareLayer(media, localW, localH, scale, radii, featherPct) {
  const width = Math.max(1, Math.round(localW * scale));
  const height = Math.max(1, Math.round(localH * scale));
  const layer = getLayerBuffer();
  if (layer.canvas.width !== width || layer.canvas.height !== height) {
    layer.canvas.width = width;
    layer.canvas.height = height;
  }
  const ctx = layer.ctx;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);

  ctx.save();
  if (radii.some((r) => r > 0)) {
    roundedRectPath(ctx, 0, 0, width, height, radii.map((r) => r * scale));
    ctx.clip();
  }
  ctx.drawImage(media, 0, 0, width, height);
  ctx.restore();

  if (featherPct > 0) {
    applyFeatherMask(ctx, width, height, featherPct);
  }
  return layer.canvas;
}

function drawTriangle(ctx, source, localW, localH, p0, p1, p2) {
  const affine = triangleAffine(p0, p1, p2);
  if (!affine) return;
  const clip = expandTriangle([p0, p1, p2], TRIANGLE_EXPAND_PX);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath();
  ctx.moveTo(clip[0].x, clip[0].y);
  ctx.lineTo(clip[1].x, clip[1].y);
  ctx.lineTo(clip[2].x, clip[2].y);
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(affine.a, affine.b, affine.c, affine.d, affine.e, affine.f);
  try {
    ctx.drawImage(source, 0, 0, localW, localH);
  } catch (err) {
    console.warn('[frame] не удалось нарисовать видео:', err);
  }
  ctx.restore();
}

function drawPerspective(ctx, source, localW, localH, matrix, containerRect, scaleX, scaleY, opacity) {
  const cols = Math.max(2, Math.min(MAX_GRID, Math.ceil(localW / PERSPECTIVE_CELL_PX)));
  const rows = Math.max(2, Math.min(MAX_GRID, Math.ceil(localH / PERSPECTIVE_CELL_PX)));

  const grid = [];
  for (let r = 0; r <= rows; r++) {
    const row = [];
    const ly = (r / rows) * localH;
    for (let c = 0; c <= cols; c++) {
      const lx = (c / cols) * localW;
      const p = projectPoint(matrix, lx, ly, containerRect, scaleX, scaleY);
      row.push({ lx, ly, x: p.x, y: p.y });
    }
    grid.push(row);
  }

  ctx.save();
  ctx.globalAlpha = opacity;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = grid[r][c];
      const b = grid[r][c + 1];
      const d = grid[r + 1][c + 1];
      const e = grid[r + 1][c];
      drawTriangle(ctx, source, localW, localH, a, b, d);
      drawTriangle(ctx, source, localW, localH, a, d, e);
    }
  }
  ctx.restore();
}

function pickVisibleMedia(wrapper) {
  for (const el of wrapper.querySelectorAll('video, canvas')) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (parseFloat(style.opacity) === 0) continue;
    if (el.tagName === 'VIDEO') {
      if (el.readyState >= 2 && el.videoWidth > 0) return el;
    } else if (el.width > 0 && el.height > 0) {
      return el;
    }
  }
  return null;
}

function drawVideoItem(ctx, item, container, containerRect, scaleX, scaleY) {
  const { media, wrapperOpacity } = item;
  const mediaStyle = getComputedStyle(media);
  const mediaOpacity = parseFloat(mediaStyle.opacity);
  const opacity = Math.max(
    0,
    Math.min(1, wrapperOpacity * (Number.isFinite(mediaOpacity) ? mediaOpacity : 1))
  );
  if (opacity <= 0) return;

  const localW = media.offsetWidth || (media.tagName === 'VIDEO' ? media.videoWidth : media.width);
  const localH = media.offsetHeight || (media.tagName === 'VIDEO' ? media.videoHeight : media.height);
  if (!localW || !localH) return;

  let matrix;
  try {
    matrix = buildMediaMatrix(media, container, containerRect);
  } catch (err) {
    console.warn('[frame] не удалось вычислить трансформацию видео:', err);
    return;
  }

  const radii = readRadii(mediaStyle);
  const hasRadius = radii.some((r) => r > 0);
  const feather = parseCssNumber(media.dataset.feather, 0);

  let source = media;
  if (hasRadius || feather > 0) {
    try {
      source = prepareLayer(media, localW, localH, Math.max(scaleX, scaleY), radii, feather);
    } catch (err) {
      console.warn('[frame] не удалось подготовить слой видео:', err);
      source = media;
    }
  }

  const p00 = projectPoint(matrix, 0, 0, containerRect, scaleX, scaleY);
  const p10 = projectPoint(matrix, localW, 0, containerRect, scaleX, scaleY);
  const p01 = projectPoint(matrix, 0, localH, containerRect, scaleX, scaleY);
  const p11 = projectPoint(matrix, localW, localH, containerRect, scaleX, scaleY);

  const wRef = p00.w || 1;
  const needsPerspective = [p10, p01, p11].some(
    (p) => Math.abs((p.w || 1) - wRef) > 1e-6 * Math.abs(wRef)
  );

  if (needsPerspective) {
    drawPerspective(ctx, source, localW, localH, matrix, containerRect, scaleX, scaleY, opacity);
    return;
  }

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(
    (p10.x - p00.x) / localW,
    (p10.y - p00.y) / localW,
    (p01.x - p00.x) / localH,
    (p01.y - p00.y) / localH,
    p00.x,
    p00.y
  );
  try {
    ctx.drawImage(source, 0, 0, localW, localH);
  } catch (err) {
    console.warn('[frame] не удалось нарисовать видео:', err);
  }
  ctx.restore();
}

/**
 * Перенести видимые видео-элементы из HTML-оверлея в собранный кадр.
 * Рисует в порядке слоёв (z-index обёртки), при равенстве — DOM-порядок.
 */
export function drawOverlayVideos(ctx, overlay, container, targetCanvas) {
  if (!overlay || overlay.hidden) return;
  const containerRect = container.getBoundingClientRect();
  if (!containerRect.width || !containerRect.height) return;

  const scaleX = targetCanvas.width / containerRect.width;
  const scaleY = targetCanvas.height / containerRect.height;

  const items = [];
  let domIndex = 0;
  for (const wrapper of overlay.querySelectorAll('.ar-video-item')) {
    const order = domIndex++;
    if (wrapper.hidden) continue;
    const wrapperStyle = getComputedStyle(wrapper);
    if (wrapperStyle.display === 'none' || wrapperStyle.visibility === 'hidden') continue;
    const wrapperOpacity = parseFloat(wrapperStyle.opacity);
    if (Number.isFinite(wrapperOpacity) && wrapperOpacity <= 0) continue;

    const media = pickVisibleMedia(wrapper);
    if (!media) continue;

    const zIndex = parseInt(wrapperStyle.zIndex, 10);
    items.push({
      wrapper,
      media,
      order,
      zIndex: Number.isFinite(zIndex) ? zIndex : 0,
      wrapperOpacity: Number.isFinite(wrapperOpacity) ? wrapperOpacity : 1,
    });
  }

  items.sort((a, b) => (a.zIndex - b.zIndex) || (a.order - b.order));

  for (const item of items) {
    try {
      drawVideoItem(ctx, item, container, containerRect, scaleX, scaleY);
    } catch (err) {
      console.warn('[frame] не удалось перенести видео в кадр:', err);
    }
  }
}

/** Размер холста кадра под контейнер (CSS-размер × dpr). */
export function sizeCompositeCanvas(canvas, container, dpr = Math.min(window.devicePixelRatio || 1, 2)) {
  const width = container?.clientWidth || 0;
  const height = container?.clientHeight || 0;
  if (!width || !height) return null;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  return { width: canvas.width, height: canvas.height };
}

/**
 * Собрать кадр в targetCanvas: WebGL-сцена (фон камеры + 3D) + DOM-видео.
 * render=true — отрисовать сцену перед сборкой (фото);
 * render=false — использовать уже отрисованный кадр (запись, тик приложения).
 */
export function composeFrame({
  renderer,
  scene,
  camera,
  container,
  overlay,
  targetCanvas,
  render = true,
}) {
  if (!renderer || !targetCanvas || !container) return null;
  if (render && scene && camera) renderer.render(scene, camera);

  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  try {
    ctx.drawImage(renderer.domElement, 0, 0, targetCanvas.width, targetCanvas.height);
  } catch (err) {
    console.warn('[frame] не удалось перенести WebGL-кадр:', err);
  }
  ctx.restore();

  drawOverlayVideos(ctx, overlay, container, targetCanvas);
  return targetCanvas;
}
