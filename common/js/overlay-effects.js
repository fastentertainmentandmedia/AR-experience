// ============================================================
// [FILE: common/js/overlay-effects.js]
// Универсальная фабрика плоскостных эффектов, привязанных к anchor.
// Конкретный эффект приходит из custom/assets/overlays/<name>.js:
//   { EFFECT_ID, FRAGMENT_SHADER, VERTEX_SHADER?, PLANE_SIZE? }
// Опционально модуль может задать:
//   DEFAULTS     — значения uniform-ов по умолчанию ({ color, intensity });
//   UNIFORMS     — доп. uniform-ы по умолчанию ({ uName: value }); значение
//                  из конфига берётся по ключу без u (uFalloff → falloff);
//   BLENDING     — 'normal' | 'additive';
//   DEPTH_TEST   — true | false (false рисует поверх 3D-объектов);
//   RENDER_ORDER — порядок отрисовки прозрачных объектов.
//
// Возвращает API: { mesh, material, activate, deactivate, update, dispose }.
// ============================================================

import * as THREE from 'three';

const BLENDING_MODES = {
  normal: THREE.NormalBlending,
  additive: THREE.AdditiveBlending,
};

function numericConfigValue(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function uniformToConfigKey(name) {
  if (!name.startsWith('u') || name.length < 2) return name;
  return name[1].toLowerCase() + name.slice(2);
}

const DEFAULT_VERTEX_SHADER = /* glsl */`
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorldPos = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FALLBACK_FRAGMENT = /* glsl */`
  uniform float uTime;
  uniform float uProgress;
  varying vec2 vUv;
  void main() {
    // Ничего не рисуем, если эффект не активен
    if (uProgress < 0.001) discard;
    gl_FragColor = vec4(0.0);
  }
`;

export function createOverlayEffect({
  parent,            // anchorRoot — к чему прикрепить плоскость
  effectModule,      // модуль из custom/assets/overlays/*.js
  startVisible = false,
  planeSize: planeSizeOverride = null,
  horizontal = true, // плоскость лежит на поверхности (XZ), как стол
}) {
  const fragmentShader = effectModule?.FRAGMENT_SHADER || FALLBACK_FRAGMENT;
  const vertexShader = effectModule?.VERTEX_SHADER || DEFAULT_VERTEX_SHADER;
  const planeSize = planeSizeOverride ?? effectModule?.PLANE_SIZE ?? 1.0;

  const defaults = effectModule?.DEFAULTS || {};
  const defaultColor = defaults.color ?? 0xffffff;
  const defaultIntensity = numericConfigValue(defaults.intensity) ?? 1;
  const blending = BLENDING_MODES[effectModule?.BLENDING] ?? THREE.NormalBlending;
  const depthTest = effectModule?.DEPTH_TEST ?? true;
  const renderOrder = effectModule?.RENDER_ORDER ?? 1;

  const baseUniforms = {
    uTime:      { value: 0 },
    uProgress:  { value: startVisible ? 1 : 0 }, // 0..1, плавное включение
    uColor:     { value: new THREE.Color(defaultColor) },
    uIntensity: { value: defaultIntensity },
  };
  const extraUniformDefs = Object.entries(effectModule?.UNIFORMS || {})
    .filter(([name]) => !(name in baseUniforms));
  const uniforms = { ...baseUniforms };
  for (const [name, value] of extraUniformDefs) {
    uniforms[name] = { value };
  }

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending,
  });

  const geometry = new THREE.PlaneGeometry(planeSize, planeSize);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = horizontal ? -Math.PI / 2 : 0; // горизонтально, как стол
  mesh.renderOrder = renderOrder;
  mesh.visible = startVisible;
  parent.add(mesh);

  let active = startVisible;
  let progress = startVisible ? 1 : 0;

  return {
    mesh,
    material,
    applyConfig(config = {}) {
      const cfg = config || {};
      if (cfg.color) {
        material.uniforms.uColor.value.set(cfg.color);
      }
      const intensity = numericConfigValue(cfg.intensity);
      if (intensity !== null) {
        material.uniforms.uIntensity.value = intensity;
      }
      for (const [name] of extraUniformDefs) {
        const value = numericConfigValue(cfg[uniformToConfigKey(name)]);
        if (value !== null) {
          material.uniforms[name].value = value;
        }
      }
    },
    activate() {
      active = true;
      mesh.visible = true;
    },
    deactivate() {
      active = false;
    },
    update(delta) {
      material.uniforms.uTime.value += delta;

      // Плавное появление/затухание
      const target = active ? 1 : 0;
      progress += (target - progress) * Math.min(1, delta * 4);
      material.uniforms.uProgress.value = progress;

      if (progress < 0.001) {
        mesh.visible = false;
      } else {
        mesh.visible = true;
      }
    },
    dispose() {
      parent.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}