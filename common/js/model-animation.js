// ============================================================
// [FILE: common/js/model-animation.js]
// Универсальная фабрика процедурной анимации 3D-модели.
// Конкретная анимация приходит из custom/assets/animations/<name>.js:
//   export function createAnimation({ model, basePosition }) {
//     return {
//       update(delta) { … },   // вызывается каждый кадр
//       reset() { … },         // опционально: сброс перед циклом
//     };
//   }
//
// Фабрика хранит basePosition (позицию после updateModelPosition)
// и восстанавливает её перед каждым update, чтобы анимация
// не накапливала смещение.
// ============================================================

import * as THREE from 'three';

export function createModelAnimation({ model, animationModule, enabled = true }) {
  if (!model || !animationModule || !animationModule.createAnimation) {
    return {
      update() {},
      activate() {},
      deactivate() {},
      restart() {},
      dispose() {},
    };
  }

  let active = enabled;
  let animTime = 0;

  // Базовая позиция — копия model.position в момент создания.
  // app.js будет обновлять её каждый кадр перед вызовом update().
  const basePosition = model.position.clone();
  const baseRotation = model.rotation.clone();

  const animation = animationModule.createAnimation({
    model,
    basePosition,
    baseRotation,
  });

  return {
    setBasePosition(pos) {
      basePosition.copy(pos);
    },
    update(delta) {
      if (!active) return;
      animTime += delta;
      // Восстанавливаем базовую позицию, чтобы анимация
      // применялась поверх, а не накапливалась
      model.position.copy(basePosition);
      model.rotation.copy(baseRotation);
      animation.update(delta, animTime);
    },
    activate() { active = true; },
    deactivate() {
      active = false;
      // Сброс к базовой позиции при выключении
      model.position.copy(basePosition);
      model.rotation.copy(baseRotation);
      animation.reset?.();
    },
    /** Перезапустить процедурную анимацию с начала (например, по тапу). */
    restart() {
      active = true;
      animTime = 0;
      model.position.copy(basePosition);
      model.rotation.copy(baseRotation);
      animation.reset?.();
    },
    dispose() {},
  };
}