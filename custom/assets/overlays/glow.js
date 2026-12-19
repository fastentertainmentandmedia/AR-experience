// ============================================================
// [FILE: custom/assets/overlays/glow.js]
// Шейдер-оверлей «glow»: мягкое световое свечение вокруг якоря.
// Рисуется аддитивно поверх всего кадра, поэтому свечение видно
// и на виртуальных 3D-объектах, и на физических объектах в сцене
// камеры (аддитивно складывается с фоном камеры).
//
// Все настройки задаются в config.js у элемента type: 'effect':
//   glow: {
//     type: 'effect',
//     effect: 'glow',
//     color: '#6ef2ff',   // цвет свечения (hex / css)
//     intensity: 1.6,     // сила свечения: 0..3 (0 — выключено)
//     falloff: 3.2,       // затухание к краям: 0.5..10 (больше — компактнее)
//     core: 0.55,         // доля яркого ядра: 0..1
//     pulse: 0.08,        // амплитуда пульсации: 0..1 (0 — без пульсации)
//     pulseSpeed: 2.0,    // скорость пульсации: 0..10
//     size: 1.6,          // размер плоскости: 0.5..4
//     spill: 0.5,         // засветка всего кадра: 0..3 (0 — только плоскость)
//     spillRange: 1.2,    // радиус засветки кадра: 0.2..5 (1 — примерно весь кадр)
//     offset: { x: 0, y: 0.02, z: 0 },
//     rotation: 0,
//   }
//
// Значения ниже — fallback, если поле не указано в конфиге.
// ============================================================

// Свечение должно ложиться поверх виртуальных объектов и фона камеры,
// поэтому blending аддитивный, а depthTest выключен.
export const BLENDING = 'additive';
export const DEPTH_TEST = false;
export const RENDER_ORDER = 2;

export const PLANE_SIZE = 1.6;

export const DEFAULTS = {
  color: '#6ef2ff',
  intensity: 1.6,
};

// Дополнительные uniform-ы: имя → значение по умолчанию.
// Ключ конфига получается из имени без u: uFalloff → falloff, uPulseSpeed → pulseSpeed.
export const UNIFORMS = {
  uFalloff: 3.2,
  uCore: 0.55,
  uPulse: 0.08,
  uPulseSpeed: 2.0,
  uSpill: 0.5,
  uSpillRange: 1.2,
};

export const FRAGMENT_SHADER = /* glsl */`
  uniform float uTime;
  uniform float uProgress;
  uniform float uIntensity;
  uniform vec3 uColor;
  uniform float uFalloff;
  uniform float uCore;
  uniform float uPulse;
  uniform float uPulseSpeed;
  varying vec2 vUv;

  void main() {
    if (uProgress < 0.001 || uIntensity <= 0.001) discard;

    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);

    // Мягкий край плоскости, чтобы не было видно границ quad-а
    float edge = smoothstep(1.0, 0.55, d);

    // Широкий ореол + яркое ядро в центре
    float falloff = max(uFalloff, 0.001);
    float coreMix = clamp(uCore, 0.0, 1.0);
    float halo = exp(-d * d * falloff);
    float coreGlow = exp(-d * d * falloff * 7.0);

    // Лёгкое «дыхание» свечения
    float breathe = 1.0 + uPulse * sin(uTime * uPulseSpeed);
    float energy = (halo * (1.0 - coreMix) + coreGlow * coreMix)
      * edge * breathe * uProgress;
    if (energy < 0.002) discard;

    // Аддитивное свечение: складывается с цветом камеры и 3D-объектов
    vec3 color = mix(uColor, vec3(1.0), coreGlow * 0.22);
    gl_FragColor = vec4(color * uIntensity, clamp(energy, 0.0, 1.0));
  }
`;

// Полноэкранный световой слой: мягкая засветка всего кадра вокруг
// экранной проекции якоря. Нужен, чтобы свет от объекта на столе падал
// на физические объекты в кадре (например, на человека за столом).
export const SCREEN_FRAGMENT_SHADER = /* glsl */`
  uniform float uTime;
  uniform float uProgress;
  uniform float uIntensity;
  uniform vec3 uColor;
  uniform float uPulse;
  uniform float uPulseSpeed;
  uniform float uSpill;
  uniform float uSpillRange;
  varying vec2 vUv;
  varying vec2 vAnchorNdc;
  varying float vAspect;

  void main() {
    if (uProgress < 0.001 || uIntensity <= 0.001 || uSpill <= 0.001) discard;
    if (abs(vAnchorNdc.x) > 4.0 || abs(vAnchorNdc.y) > 4.0) discard;

    vec2 ndc = vUv * 2.0 - 1.0;
    vec2 delta = ndc - vAnchorNdc;
    delta.x *= vAspect;

    // Нормируем расстояние на диагональ кадра: range = 1 примерно
    // накрывает весь кадр, больше — светит ещё дальше к краям.
    float diag = length(vec2(vAspect * 2.0, 2.0));
    float d = length(delta) / max(diag, 0.001);
    float t = d / max(uSpillRange, 0.05);

    float halo = exp(-t * t * 2.2);
    float fill = 0.18 / (1.0 + t * t * 3.0);
    float energy = (halo * 0.82 + fill) * uProgress;
    energy *= 1.0 + uPulse * sin(uTime * uPulseSpeed);
    if (energy < 0.002) discard;

    vec3 color = mix(uColor, vec3(1.0), halo * 0.12);
    gl_FragColor = vec4(color * uIntensity * uSpill, clamp(energy, 0.0, 1.0));
  }
`;
