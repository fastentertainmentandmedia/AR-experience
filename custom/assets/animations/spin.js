// ============================================================
// [FILE: custom/assets/animations/spin.js]
// Пример процедурной анимации: равномерное вращение + лёгкий пульс.
// ============================================================

export function createAnimation({ model, basePosition, baseRotation }) {
  const baseScale = model.scale.clone();
  return {
    update(delta, time) {
      model.rotation.y = baseRotation.y + time * 1.4;
      const pulse = 1.0 + Math.sin(time * 3.0) * 0.035;
      model.scale.copy(baseScale).multiplyScalar(pulse);
      model.position.y = basePosition.y + Math.abs(Math.sin(time * 3.0)) * 0.04;
    },
    reset() {
      model.position.copy(basePosition);
      model.rotation.copy(baseRotation);
      model.scale.copy(baseScale);
    },
  };
}
