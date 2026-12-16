// ============================================================
// [FILE: custom/assets/filters/mono.js]
// Пример кастомного фильтра камеры: ч/б с контрастом.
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

    float luma = dot(color.rgb, vec3(0.299, 0.587, 0.114));
    float contrast = clamp((luma - 0.5) * 1.25 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(vec3(contrast), 1.0);
  }
`;
