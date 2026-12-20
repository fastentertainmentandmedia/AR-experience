// ============================================================
// [FILE: common/js/content/effect-adapter.js]
// Адаптер шейдер-эффекта на поверхности (overlay-effects.js).
// ============================================================

import { createOverlayEffect } from '../overlay-effects.js';
import { layerRenderOrder, readZOrder } from '../layer-order.js';

export async function createEffectAdapter({ item, scene }) {
  const cfg = item.config || {};
  const effectName = cfg.effect;

  let effectModule = null;
  if (effectName && effectName !== 'none') {
    try {
      effectModule = await import(`../../../custom/assets/overlays/${effectName}.js`);
    } catch (err) {
      console.warn(
        `[effect] эффект "${effectName}" не найден в custom/assets/overlays/, ` +
        'использую fallback (ничего не рисуется)',
        err
      );
    }
  }

  const effect = createOverlayEffect({
    parent: item.placement ? scene.getAnchorGroup(item.id) : scene.anchorRoot,
    effectModule,
    startVisible: false,
    planeSize: cfg.size ?? null,
    horizontal: true,
  });

  effect.applyConfig(cfg);

  const off = cfg.offset || {};
  effect.mesh.position.set(
    off.x ?? 0,
    off.y ?? 0.02,
    off.z ?? 0
  );
  effect.mesh.rotation.set(-Math.PI / 2, 0, cfg.rotation ?? 0);

  // Слой эффекта: zOrder надстраивается над базовым RENDER_ORDER модуля,
  // чтобы при одинаковом слое сохранялся текущий порядок (glow поверх картинок).
  const baseOrder = effect.mesh.renderOrder;
  function applyLayer() {
    const zOrder = readZOrder(cfg);
    effect.mesh.renderOrder = layerRenderOrder(baseOrder, zOrder);
    if (effect.screenMesh) {
      effect.screenMesh.renderOrder = layerRenderOrder(baseOrder + 1, zOrder);
    }
  }
  applyLayer();

  return {
    id: item.id,
    type: 'effect',
    config: cfg,
    inOverlay: false,
    effect,
    mesh: effect.mesh,
    applyLayer,

    show() {
      effect.activate();
      return true;
    },

    hide() {
      effect.deactivate();
      return true;
    },

    update(delta) {
      effect.update(delta);
    },

    dispose() {
      effect.dispose();
    },
  };
}
