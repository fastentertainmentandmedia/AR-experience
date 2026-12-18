// ============================================================
// [FILE: custom/assets/filters/chromaKeyAR.js]
// AR-фильтр: вырезает зелёный/чёрный фон у видео-текстуры,
// не изменяя изображение с камеры.
//
// Режим задаётся в config.js у видео:
//   keyMode: 0 | 'off'   — выключено
//   keyMode: 1 | 'green' — green key
//   keyMode: 2 | 'black' — black key
// ============================================================

export const DEFAULT_KEY_MODE = 2;

export const FRAGMENT_SHADER = /* glsl */`
  precision highp float;

  uniform sampler2D uTexture;
  uniform float uTime;
  uniform float uPreset;
  uniform float uKeyMode;
  uniform vec2 uVideoAspect;
  uniform vec2 uScreenAspect;

  varying vec2 vUv;

  vec3 rgb2hsv(vec3 c) {
    vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
  }

  float smoothKey(float value, float low, float high) {
    return smoothstep(low, high, value);
  }

  void main() {
    vec2 uv = vUv;
    vec4 color = texture2D(uTexture, uv);

    int mode = int(uKeyMode + 0.5);
    if (mode == 0) {
      gl_FragColor = color;
      return;
    }

    vec3 c = color.rgb;
    float alpha = 1.0;

    if (mode == 1) {
      // GREEN KEY
      vec3 hsv = rgb2hsv(c);
      float hueMask = smoothKey(hsv.x, 0.22, 0.30) * (1.0 - smoothKey(hsv.x, 0.42, 0.50));
      float satMask = smoothKey(hsv.y, 0.25, 0.45);
      float valMask = smoothKey(hsv.z, 0.15, 0.35);
      float greenness = hueMask * satMask * valMask;

      float gDom = c.g - max(c.r, c.b);
      float gDomMask = smoothKey(gDom, 0.05, 0.20);

      float key = clamp(greenness * 0.7 + gDomMask * 0.6, 0.0, 1.0);
      alpha = 1.0 - key;

      float spill = smoothKey(gDom, 0.0, 0.15) * (1.0 - alpha);
      c.g = mix(c.g, max(c.r, c.b), spill * 0.8);
    } else {
      // BLACK KEY (mode 2)
      float luma = dot(c, vec3(0.299, 0.587, 0.114));
      float key = 1.0 - smoothKey(luma, 0.07, 0.20);
      alpha = 1.0 - key;
      c = mix(c, c * 1.15, key);
    }

    gl_FragColor = vec4(c, alpha);
  }
`;
