// ============================================================
// [FILE: custom/assets/overlays/pulseRing.js]
// Пример шейдер-оверлея на поверхности: пульсирующее кольцо.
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

    float pulse = 0.62 + 0.08 * sin(uTime * 2.4);
    float ring = smoothstep(0.07, 0.0, abs(d - pulse));
    float glow = smoothstep(0.95, 0.4, d) * 0.18;

    float alpha = (ring + glow) * uProgress;
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(uColor, alpha);
  }
`;
