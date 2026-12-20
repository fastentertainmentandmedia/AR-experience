// ============================================================
// [FILE: common/js/layer-order.js]
// Слои (zOrder) виртуальных объектов: какой объект над каким.
//
//   zOrder — целое число в конфиге элемента (по умолчанию 0/нет).
//   Больше — выше. 0/нет — прежний порядок отрисовки.
//
//   WebGL (image/effect/model) — renderOrder = zOrder * 100 + базовый.
//     Плоские прозрачные объекты (картинки, эффекты) не пишут глубину,
//     поэтому renderOrder полностью задаёт их взаимный порядок.
//     Базовый порядок сохраняет текущую иерархию (например, glow поверх
//     картинки при одинаковом zOrder). Объёмные 3D-модели перекрываются
//     по глубине сцены — renderOrder влияет только на порядок отрисовки.
//   DOM-оверлей (video/html) — z-index = 100 + zOrder.
// ============================================================

export const LAYER_STEP = 100;
export const DOM_LAYER_BASE = 100;

function toLayerNumber(value) {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

/** zOrder из конфига элемента (целое, по умолчанию 0). */
export function readZOrder(cfg) {
  return toLayerNumber(cfg?.zOrder);
}

/** Итоговый renderOrder для Three.js: слой * 100 + базовый порядок. */
export function layerRenderOrder(baseOrder, zOrder) {
  const base = Number.isFinite(Number(baseOrder)) ? Number(baseOrder) : 0;
  return toLayerNumber(zOrder) * LAYER_STEP + base;
}

/**
 * Проставить renderOrder всем мешам объекта (модель, картинка).
 * baseOrder — исходный порядок (0 для моделей/картинок).
 */
export function applyObjectLayer(root, zOrder, baseOrder = 0) {
  const order = layerRenderOrder(baseOrder, zOrder);
  root?.traverse?.((node) => {
    if (!node) return;
    if (node.isMesh || node.isSprite || node.isPoints || node.isLine) {
      node.renderOrder = order;
    }
  });
  return order;
}

/** z-index для DOM-элемента оверлея (video/html). */
export function domLayerZIndex(zOrder) {
  return DOM_LAYER_BASE + toLayerNumber(zOrder);
}

/** Применить слой к DOM-обёртке контента (video/html). */
export function applyDomLayer(element, zOrder) {
  if (!element) return;
  element.style.zIndex = String(domLayerZIndex(zOrder));
}
