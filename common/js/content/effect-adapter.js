// ============================================================
// [FILE: common/js/content/effect-adapter.js]
// Адаптер шейдер-эффекта на поверхности (overlay-effects.js).
// ============================================================

import { createOverlayEffect } from '../overlay-effects.js';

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
    parent: scene.anchorRoot,
    effectModule,
    startVisible: false,
    planeSize: cfg.size ?? null,
    horizontal: true,
  });

  if (cfg.color) {
    effect.material.uniforms.uColor.value.set(cfg.color);
  }
  if (cfg.intensity !== undefined && cfg.intensity !== null && cfg.intensity !== '') {
    const intensity = Number(cfg.intensity);
    if (Number.isFinite(intensity)) {
      effect.material.uniforms.uIntensity.value = intensity;
    }
  }

  const off = cfg.offset || {};
  effect.mesh.position.set(
    off.x ?? 0,
    off.y ?? 0.02,
    off.z ?? 0
  );
  effect.mesh.rotation.set(-Math.PI / 2, 0, cfg.rotation ?? 0);

  return {
    id: item.id,
    type: 'effect',
    config: cfg,
    inOverlay: false,
    effect,
    mesh: effect.mesh,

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
