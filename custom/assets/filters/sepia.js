// ============================================================
// [FILE: custom/assets/filters/sepia.js]
// Пример кастомного фильтра камеры.
// Контракт: PRESET_ID + FRAGMENT_SHADER.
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
    vec3 sepia = vec3(
      dot(c, vec3(0.393, 0.769, 0.189)),
      dot(c, vec3(0.349, 0.686, 0.168)),
      dot(c, vec3(0.272, 0.534, 0.131))
    );

    float d = distance(vUv, vec2(0.5));
    float vignette = smoothstep(0.85, 0.32, d);
    vec3 outC = mix(c, sepia, 0.85) * mix(0.72, 1.0, vignette);

    gl_FragColor = vec4(outC, 1.0);
  }
`;
