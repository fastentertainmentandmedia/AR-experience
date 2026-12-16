// ============================================================
// [FILE: custom/assets/animations/giftBox.js]
// Пример процедурной анимации объекта (контракт model-animation.js):
//   createAnimation({ model, basePosition, baseRotation })
//     -> { update(delta, time), reset?() }
// Фабрика перед каждым update восстанавливает basePosition/baseRotation,
// поэтому анимация задаёт смещения/повороты относительно базы.
// ============================================================

export function createAnimation({ model, basePosition, baseRotation }) {
  return {
    update(delta, time) {
      // Плавное парение и покачивание
      model.position.y = basePosition.y + Math.sin(time * 2.2) * 0.045;
      model.rotation.y = baseRotation.y + Math.sin(time * 0.9) * 0.35;
      model.rotation.z = baseRotation.z + Math.sin(time * 1.4) * 0.04;
    },
    reset() {
      model.position.copy(basePosition);
      model.rotation.copy(baseRotation);
    },
  };
}
