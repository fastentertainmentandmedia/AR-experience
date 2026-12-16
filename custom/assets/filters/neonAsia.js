// ============================================================
// [FILE: custom/assets/filters/neonAsia.js]
// Пример кастомного фильтра камеры: неоновая тонировка.
// ============================================================

export const PRESET_ID = 1;

export const FRAGMENT_SHADER = /* glsl */`
  uniform sampler2D uTexture;
  uniform float uTime;
  uniform float uPreset;
  uniform vec2 uVideoAspect;
  uniform vec2 uScreenAspect;
  varying vec2 vUv;

  vec2 coverUV(vec2 uv) {
    float videoA = uVideoAspect.x / uVideoAspect.y;
    float screenA = uScreenAspect.x / uScreenAspect.y;
    vec2 scale = vec2(1.0);
    if (videoA > screenA) {
      scale.x = screenA / videoA;
    } else {
      scale.y = videoA / screenA;
    }
    return clamp((uv - 0.5) * scale + 0.5, vec2(0.0), vec2(1.0));
  }

  void main() {
    vec2 uv = coverUV(vUv);
    vec4 color = texture2D(uTexture, uv);

    if (uPreset < 0.5) {
      gl_FragColor = vec4(color.rgb, 1.0);
      return;
    }

    vec3 c = color.rgb;
    float luma = dot(c, vec3(0.299, 0.587, 0.114));

    vec3 shadowTint = vec3(0.10, 0.35, 0.95);
    vec3 highTint = vec3(1.00, 0.20, 0.70);
    vec3 tint = mix(shadowTint, highTint, smoothstep(0.15, 0.85, luma));

    vec3 outC = mix(c, c * tint * 1.45, 0.75);
    // лёгкие сканлайны
    float scan = 0.94 + 0.06 * sin(vUv.y * 900.0);
    outC *= scan;

    gl_FragColor = vec4(outC, 1.0);
  }
`;
