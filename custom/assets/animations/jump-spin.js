// ============================================================
// [FILE: custom/assets/animations/jump-spin.js]
// Пример процедурной анимации: прыжок с вращением вперёд (вокруг оси X).
// ============================================================

export function createAnimation({ model, basePosition, baseRotation }) {
  const baseScale = model.scale.clone();

  // Длительность одного цикла прыжка (в секундах)
  const JUMP_DURATION = 1.2;
  // Высота прыжка
  const JUMP_HEIGHT = 1.5;
  // Количество полных оборотов за прыжок
  const SPIN_TURNS = 1;

  return {
    // Длительность одного цикла: контроллер использует её, чтобы после
    // разовой анимации по тапу вернуться к дефолтной.
    duration: JUMP_DURATION,

    update(delta, time) {
      // Фаза цикла в диапазоне [0, 1)
      const phase = (time % JUMP_DURATION) / JUMP_DURATION;

      // Вертикальная траектория: парабола (плавный подъём и падение)
      const jumpArc = 4 * phase * (1 - phase); // 0 -> 1 -> 0
      model.position.y = basePosition.y + jumpArc * JUMP_HEIGHT;

      // Вращение вперёд вокруг оси X: полный оборот за цикл
      model.rotation.x = baseRotation.x + phase * Math.PI * 2 * SPIN_TURNS;

      // Лёгкое сжатие/растяжение для "живости" (squash & stretch)
      const stretch = 1.0 + Math.sin(phase * Math.PI) * 0.08;
      model.scale.copy(baseScale).multiplyScalar(stretch);

      // Небольшой наклон по Y можно оставить базовым
      model.rotation.y = baseRotation.y;
      model.rotation.z = baseRotation.z;
    },
    reset() {
      model.position.copy(basePosition);
      model.rotation.copy(baseRotation);
      model.scale.copy(baseScale);
    },
  };
}