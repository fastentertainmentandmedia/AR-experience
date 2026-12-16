// ============================================================
// [FILE: custom/assets/overlays/waterRipples.js]
// Пример шейдер-оверлея на поверхности: расходящиеся круги.
// Контракт: FRAGMENT_SHADER (+ опционально VERTEX_SHADER, PLANE_SIZE).
// Доступные uniform-ы: uTime, uProgress (0..1), uColor.
// ============================================================

export const PLANE_SIZE = 1.6;

export const FRAGMENT_SHADER = /* glsl */`
  uniform float uTime;
  uniform float uProgress;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    if (uProgress < 0.001) discard;

    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);

    // Кольца, расходящиеся от центра
    float phase = d * 16.0 - uTime * 3.2;
    float ring = smoothstep(0.72, 1.0, sin(phase) * 0.5 + 0.5);

    // Затухание к краям плоскости
    float mask = smoothstep(1.0, 0.1, d);
    float alpha = ring * mask * uProgress * 0.9;
    if (alpha < 0.01) discard;

    vec3 color = uColor * (0.8 + 0.45 * ring);
    gl_FragColor = vec4(color, alpha);
  }
`;
