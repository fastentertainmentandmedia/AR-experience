// ============================================================
// [FILE: common/js/content/model-adapter.js]
// Адаптер 3D-моделей и изображений для FlowRuntime.
// Загружает модели через общую фабрику и управляет их видимостью,
// анимациями и событиями окончания разовых анимаций.
// ============================================================

import { loadModels } from '../model-factory.js';

export async function createModelAdapters({ items = [], scene, emit }) {
  const adapters = [];
  if (items.length === 0) return adapters;

  let instances = [];
  try {
    instances = await loadModels({ models: items.map((item) => item.config) });
  } catch (err) {
    console.error('[models] модели не загружены:', err);
    return adapters;
  }

  // Сопоставляем по объекту конфига: loadModels сохраняет ссылку cfg в inst.config.
  const byConfig = new Map();
  for (const inst of instances) {
    if (inst?.config) byConfig.set(inst.config, inst);
  }

  for (const item of items) {
    const inst = byConfig.get(item.config);
    if (!inst) continue;

    const root = inst.object;
    const parent = item.placement ? scene.getAnchorGroup(item.id) : scene.anchorRoot;
    parent.add(root);
    root.visible = false;

    // Стартуем скрытыми: показом управляет flow.
    inst.animation?.deactivate();
    if (inst.mixer) inst.mixer.setTime(0);

    const emitFinish = (kind) => {
      if (!root.visible) return;
      emit(`finish:${item.id}`, {
        itemId: item.id,
        target: item.id,
        kind,
      });
    };

    // Колбэк из model-factory для glTF-клипов, сыгранных один раз.
    inst.onOneShotFinished = () => emitFinish('gltf');

    const adapter = {
      id: item.id,
      type: item.type,
      config: item.config,
      inOverlay: false,
      instance: inst,

      show() {
        root.visible = true;
        if (inst.mixer) inst.mixer.setTime(0);
        inst.animation?.activate();
        // glTF-дефолтный клип уже создан в mixer (autoplay учитывается фабрикой).
        return true;
      },

      hide() {
        root.visible = false;
        inst.animation?.deactivate();
        if (inst.mixer) inst.mixer.setTime(0);
        return true;
      },

      animate(name = '') {
        return inst.triggerAnimation(name);
      },

      update(delta) {
        if (!root.visible) return;

        if (inst.mixer) inst.mixer.update(delta);

        const animation = inst.animation;
        if (!animation) return;

        const before = animation.getState?.().mode;
        animation.update(delta);
        const after = animation.getState?.().mode;

        // Разовая процедурная анимация завершилась (tap -> default/idle).
        if (before === 'tap' && after !== 'tap') {
          emitFinish('procedural');
        }
      },

      dispose() {
        parent.remove(root);
      },
    };

    adapters.push(adapter);
  }

  return adapters;
}
