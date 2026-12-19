// ============================================================
// [FILE: custom/assets/overlays/glow.js]
// Шейдер-оверлей «glow»: мягкое световое свечение вокруг якоря.
// Рисуется аддитивно поверх всего кадра, поэтому свечение видно
// и на виртуальных 3D-объектах, и на физических объектах в сцене
// камеры (аддитивно складывается с фоном камеры).
//
// РУЧКИ УПРАВЛЕНИЯ (правьте значения здесь):
// ============================================================

export const GLOW_SETTINGS = {
  color: '#6ef2ff',   // цвет свечения (hex / css)
  intensity: 1.6,     // сила свечения: 0 — выключено, 2 — ярко
  falloff: 3.2,       // скорость затухания к краям (больше — компактнее)
  core: 0.55,         // доля яркого ядра в центре (0..1)
  pulse: 0.08,        // амплитуда пульсации (0 — без пульсации)
  pulseSpeed: 2.0,    // скорость пульсации
};

// Свечение должно ложиться поверх виртуальных объектов и фона камеры,
// поэтому blending аддитивный, а depthTest выключен.
export const BLENDING = 'additive';
export const DEPTH_TEST = false;
export const RENDER_ORDER = 2;

export const PLANE_SIZE = 1.6;

// Значения uniform-ов по умолчанию. В config.js их можно переопределить:
//   { type: 'effect', effect: 'glow', color: '#ffbf5a', intensity: 2 }
export const DEFAULTS = {
  color: GLOW_SETTINGS.color,
  intensity: GLOW_SETTINGS.intensity,
};

const FALLOFF = Number(GLOW_SETTINGS.falloff) || 3.2;
const CORE = Math.min(1, Math.max(0, Number(GLOW_SETTINGS.core) || 0));
const PULSE = Number(GLOW_SETTINGS.pulse) || 0;
const PULSE_SPEED = Number(GLOW_SETTINGS.pulseSpeed) || 0;
const CORE_FALLOFF = FALLOFF * 7;

export const FRAGMENT_SHADER = /* glsl */`
  uniform float uTime;
  uniform float uProgress;
  uniform float uIntensity;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    if (uProgress < 0.001 || uIntensity <= 0.001) discard;

    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);

    // Мягкий край плоскости, чтобы не было видно границ quad-а
    float edge = smoothstep(1.0, 0.55, d);

    // Широкий ореол + яркое ядро в центре
    float halo = exp(-d * d * ${FALLOFF.toFixed(3)});
    float coreGlow = exp(-d * d * ${CORE_FALLOFF.toFixed(3)});

    // Лёгкое «дыхание» свечения
    float breathe = 1.0 + ${PULSE.toFixed(3)} * sin(uTime * ${PULSE_SPEED.toFixed(3)});
    float energy = (halo * (1.0 - ${CORE.toFixed(3)}) + coreGlow * ${CORE.toFixed(3)})
      * edge * breathe * uProgress;
    if (energy < 0.002) discard;

    // Аддитивное свечение: складывается с цветом камеры и 3D-объектов
    vec3 color = mix(uColor, vec3(1.0), coreGlow * 0.22);
    gl_FragColor = vec4(color * uIntensity, clamp(energy, 0.0, 1.0));
  }
`;
