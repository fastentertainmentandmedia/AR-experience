// shadows.js — контактная тень под объектом
// Реализована как отдельная плоскость с радиальным градиентом (CanvasTexture),
// лежащая на поверхности стола (в плоскости XZ сцены).

import * as THREE from 'three';

export function createContactShadow(size = 1.0) {
  const res = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = res;
  const ctx = canvas.getContext('2d');

  // Радиальный градиент: плотный центр -> прозрачные края
  const grad = ctx.createRadialGradient(res / 2, res / 2, res * 0.05, res / 2, res / 2, res / 2);
  grad.addColorStop(0.0, 'rgba(0,0,0,0.75)');
  grad.addColorStop(0.35, 'rgba(0,0,0,0.45)');
  grad.addColorStop(0.7, 'rgba(0,0,0,0.15)');
  grad.addColorStop(1.0, 'rgba(0,0,0,0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, res, res);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;

  const geo = new THREE.PlaneGeometry(size, size);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 1.0,
    color: 0x000000
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.001;
  mesh.renderOrder = 1;

  return mesh;
}