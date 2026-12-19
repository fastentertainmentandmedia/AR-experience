// ============================================================
// [FILE: custom/assets/animations/spin.js]
// Процедурная анимация для ПЛОСКОГО СПРАЙТА:
// вращение вокруг собственной нормали (локальная Z).
// Пульс/подпрыгивание убраны — если нужны, делаются отдельно.
// ============================================================

import * as THREE from 'three';

// «Своя ось» плоской картинки — нормаль к плоскости (локальная Z).
// Если нужен кувырок в плоскости картинки — поменяй на (1,0,0) или (0,1,0).
const LOCAL_AXIS = new THREE.Vector3(0, 0, 1);

const SPIN_SPEED = 1.4; // рад/сек

export function createAnimation({ model, basePosition, baseRotation }) {
  // Реальное состояние модели на момент старта
  const baseQuat  = model.quaternion.clone();
  const basePos   = model.position.clone();
  const baseScale = model.scale.clone();

  // Мировая ось = локальная Z, повёрнутая базовой ориентацией спрайта
  const worldAxis = LOCAL_AXIS.clone().applyQuaternion(baseQuat).normalize();

  const spinQuat = new THREE.Quaternion();

  return {
    update(delta, time) {
      spinQuat.setFromAxisAngle(worldAxis, time * SPIN_SPEED);
      model.quaternion.copy(spinQuat).multiply(baseQuat);
    },

    reset() {
      model.position.copy(basePos);
      model.quaternion.copy(baseQuat);
      model.scale.copy(baseScale);
    },
  };
}