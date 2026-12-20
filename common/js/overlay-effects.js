// ============================================================
// [FILE: common/js/overlay-effects.js]
// Универсальная фабрика плоскостных эффектов, привязанных к anchor.
// Конкретный эффект приходит из custom/assets/overlays/<name>.js:
//   { EFFECT_ID, FRAGMENT_SHADER, VERTEX_SHADER?, PLANE_SIZE? }
// Опционально модуль может задать:
//   DEFAULTS     — значения uniform-ов по умолчанию ({ color, intensity });
//   UNIFORMS     — доп. uniform-ы по умолчанию ({ uName: value }); значение
//                  из конфига берётся по ключу без u (uFalloff → falloff);
//   SCREEN_FRAGMENT_SHADER — опциональный полноэкранный аддитивный слой
//                  поверх всего кадра (vUv 0..1, vAnchorNdc — NDC якоря,
//                  vAspect — соотношение сторон экрана);
//   BLENDING     — 'normal' | 'additive';
//   DEPTH_TEST   — true | false (false рисует поверх 3D-объектов);
//   RENDER_ORDER — порядок отрисовки прозрачных объектов.
//
// Возвращает API: { mesh, material, screenMesh?, screenMaterial?,
//                   applyConfig, activate, deactivate, update, dispose }.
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

// Вершинный шейдер полноэкранного слоя: quad рисуется в clip-space,
// а якорь проецируется в NDC через modelMatrix (начало координат эффекта).
const SCREEN_VERTEX_SHADER = /* glsl */`
  varying vec2 vUv;
  varying vec2 vAnchorNdc;
  varying float vAspect;
  void main() {
    vUv = uv;
    vAspect = projectionMatrix[1][1] / max(projectionMatrix[0][0], 0.0001);
    vec4 anchorWorld = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec4 anchorClip = projectionMatrix * viewMatrix * anchorWorld;
    if (anchorClip.w > 0.0001) {
      vAnchorNdc = anchorClip.xy / anchorClip.w;
    } else {
      vAnchorNdc = vec2(100.0);
    }
    gl_Position = vec4(position.xy, 0.0, 1.0);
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

// --- Обёртка кастомных шейдеров эффектов: общие opacity и feather --------
// Модуль эффекта пишет gl_FragColor сам; переименовываем его main() в
// arEffectMain() и добавляем свой main(), который домножает альфу на
// uOpacity (прозрачность) и, если шейдер использует vUv, применяет
// радиальную маску uFeather (растушёвка к краям плоскости).
const DEG_TO_RAD = Math.PI / 180;

function numOr(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function wrapEffectFragment(src) {
  if (typeof src !== 'string' || !/\bvoid\s+main\s*\(/.test(src)) return src;
  const hasUv = /\bvarying\s+vec2\s+vUv\b/.test(src);
  return [
    'uniform float uOpacity;',
    hasUv ? 'uniform float uFeather;' : '',
    src.replace(/\bvoid\s+main\s*\(/, 'void arEffectMain('),
    'void main() {',
    '  arEffectMain();',
    '  float arAlpha = gl_FragColor.a * uOpacity;',
    hasUv
      ? '  if (uFeather > 0.0001) {\n' +
        '    float arR = length((vUv - 0.5) * 2.0);\n' +
        '    arAlpha *= 1.0 - smoothstep(1.0 - uFeather, 1.0, arR);\n' +
        '  }'
      : '',
    '  if (arAlpha <= 0.001) discard;',
    '  gl_FragColor.a = arAlpha;',
    '}',
  ]
    .filter(Boolean)
    .join('\n');
}

// Полноэкранный слой гасим только по uOpacity (feather к плоскости не относится).
function wrapScreenFragment(src) {
  if (typeof src !== 'string' || !/\bvoid\s+main\s*\(/.test(src)) return src;
  return [
    'uniform float uOpacity;',
    src.replace(/\bvoid\s+main\s*\(/, 'void arEffectMain('),
    'void main() {',
    '  arEffectMain();',
    '  gl_FragColor.a *= uOpacity;',
    '  if (gl_FragColor.a <= 0.001) discard;',
    '}',
  ].join('\n');
}

export function createOverlayEffect({
  parent,            // anchorRoot — к чему прикрепить плоскость
  effectModule,      // модуль из custom/assets/overlays/*.js
  startVisible = false,
  planeSize: planeSizeOverride = null,
  horizontal = true, // плоскость лежит на поверхности (XZ), как стол
}) {
  const rawFragmentShader = effectModule?.FRAGMENT_SHADER || FALLBACK_FRAGMENT;
  const vertexShader = effectModule?.VERTEX_SHADER || DEFAULT_VERTEX_SHADER;
  const rawScreenFragmentShader = effectModule?.SCREEN_FRAGMENT_SHADER || null;
  const fragmentShader = wrapEffectFragment(rawFragmentShader);
  const screenFragmentShader = rawScreenFragmentShader
    ? wrapScreenFragment(rawScreenFragmentShader)
    : null;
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
    uOpacity:   { value: 1 },  // прозрачность эффекта целиком (0..1)
    uFeather:   { value: 0 },  // радиальная растушёвка к краям плоскости (0..0.5)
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
  // Группа-держатель: неё ложатся offset/rotation/perspective, чтобы
  // перспектива наклоняла плоскость так же, как у image/model. Сам mesh
  // внутри всегда горизонтален (rotation.x = -PI/2).
  const group = new THREE.Group();
  mesh.rotation.x = horizontal ? -Math.PI / 2 : 0; // горизонтально, как стол
  mesh.renderOrder = renderOrder;
  mesh.visible = startVisible;
  group.add(mesh);
  parent.add(group);

  // Полноэкранный аддитивный слой (если модуль его экспортирует).
  let screenMesh = null;
  let screenGeometry = null;
  let screenMaterial = null;
  if (screenFragmentShader) {
    screenGeometry = new THREE.PlaneGeometry(2, 2);
    screenMaterial = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: SCREEN_VERTEX_SHADER,
      fragmentShader: screenFragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    screenMesh = new THREE.Mesh(screenGeometry, screenMaterial);
    screenMesh.frustumCulled = false;
    screenMesh.renderOrder = renderOrder + 1;
    mesh.add(screenMesh);
  }

  let active = startVisible;
  let progress = startVisible ? 1 : 0;

  function updateScreenVisibility() {
    if (!screenMesh) return;
    const spill = material.uniforms.uSpill
      ? numericConfigValue(material.uniforms.uSpill.value)
      : null;
    screenMesh.visible = mesh.visible && (spill === null || spill > 0.001);
  }

  return {
    mesh,
    group,
    material,
    screenMesh,
    screenMaterial,
    applyConfig(config = {}) {
      const cfg = config || {};
      if (cfg.color) {
        material.uniforms.uColor.value.set(cfg.color);
      }
      const intensity = numericConfigValue(cfg.intensity);
      if (intensity !== null) {
        material.uniforms.uIntensity.value = intensity;
      }
      // Прозрачность (0..1) и радиальная растушёвка (0..50%) — общие для всех эффектов.
      const opacity = numericConfigValue(cfg.opacity);
      if (opacity !== null) {
        material.uniforms.uOpacity.value = Math.min(1, Math.max(0, opacity));
      }
      const feather = numericConfigValue(cfg.feather);
      if (feather !== null) {
        material.uniforms.uFeather.value = Math.min(50, Math.max(0, feather)) / 100;
      }
      for (const [name] of extraUniformDefs) {
        const value = numericConfigValue(cfg[uniformToConfigKey(name)]);
        if (value !== null) {
          material.uniforms[name].value = value;
        }
      }
      updateScreenVisibility();
    },
    // Перспектива: доп. 3D-наклон плоскости в градусах (cfg.perspective:
    // число или { x, y }), семантика как у image/video. Наклоняется группа.
    applyPerspective(persp = null) {
      let x = 0;
      let y = 0;
      if (persp !== undefined && persp !== null && persp !== '') {
        if (typeof persp === 'object') {
          x = numOr(persp.x, 0);
          y = numOr(persp.y, 0);
        } else {
          x = numOr(persp, 0);
        }
      }
      group.rotation.x = x * DEG_TO_RAD;
      group.rotation.y = y * DEG_TO_RAD;
    },
    activate() {
      active = true;
      mesh.visible = true;
      updateScreenVisibility();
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
      updateScreenVisibility();
    },
    dispose() {
      if (screenMesh) {
        mesh.remove(screenMesh);
        screenGeometry.dispose();
        screenMaterial.dispose();
      }
      parent.remove(group);
      geometry.dispose();
      material.dispose();
    },
  };
}