// ============================================================
// [FILE: common/js/content/positioner.js]
// Позиционирование DOM-элемента контента:
//   attach: 'anchor' — следовать за спроецированным якорем;
//   attach: 'screen' — фиксированная точка экрана (доли контейнера).
//
// Значения читаются из config на каждом кадре, поэтому панель
// position-debug может менять offset/at/anchorHeight/smooth вживую.
// ============================================================

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}

function toNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function createDomPositioner({
  element,
  config = {},
  container,
  scene,
  defaultAttach = 'anchor',
  defaultAnchorHeight = 0.45,
  smoothFactor = 0.18,
  anchorId = null,
}) {
  let smoothX = null;
  let smoothY = null;

  function reset() {
    smoothX = null;
    smoothY = null;
  }

  function resolveAttach() {
    const raw = config.attach ?? config.layer ?? config.mount ?? defaultAttach;
    return ['screen', 'hud', 'fixed'].includes(raw) ? 'screen' : 'anchor';
  }

  function update() {
    const attach = resolveAttach();
    const at = (config.at && typeof config.at === 'object') ? config.at : {};
    const offset = (config.offset && typeof config.offset === 'object') ? config.offset : {};
    const anchorHeight = toNumber(config.anchorHeight, defaultAnchorHeight);
    const smoothCfg = Number(config.smooth);
    const smooth = Number.isFinite(smoothCfg) ? Math.max(0, smoothCfg) : smoothFactor;

    let x;
    let y;

    if (attach === 'screen') {
      const w = container.clientWidth || window.innerWidth || 1;
      const h = container.clientHeight || window.innerHeight || 1;
      x = clamp01(at.x ?? 0.5) * w + toNumber(offset.x);
      y = clamp01(at.y ?? 0.5) * h + toNumber(offset.y);
    } else {
      const pos = anchorId
        ? scene.getAnchorScreenPosition(anchorId, anchorHeight)
        : scene.getAnchorScreenPosition(anchorHeight);
      if (!pos) return;
      const targetX = pos.x + toNumber(offset.x);
      const targetY = pos.y + toNumber(offset.y);

      if (smooth > 0) {
        if (smoothX === null || smoothY === null) {
          smoothX = targetX;
          smoothY = targetY;
        } else {
          smoothX += (targetX - smoothX) * smooth;
          smoothY += (targetY - smoothY) * smooth;
        }
        x = smoothX;
        y = smoothY;
      } else {
        x = targetX;
        y = targetY;
      }
    }

    element.style.left = `${x.toFixed(2)}px`;
    element.style.top = `${y.toFixed(2)}px`;
  }

  return {
    update,
    reset,
    get attach() {
      return resolveAttach();
    },
  };
}
