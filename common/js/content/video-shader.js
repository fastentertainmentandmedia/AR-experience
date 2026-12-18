// ============================================================
// [FILE: common/js/content/video-shader.js]
// WebGL-полотно для видео: рисует кадры <video> через
// фрагментный шейдер из custom/assets/filters/<name>.js.
//
// Нужно для хромакея и других эффектов, которые должны
// применяться к самому видео, а не к фону камеры.
//
// Контракт шейдера тот же, что у фильтров камеры:
//   uniform sampler2D uTexture;
//   uniform float uTime;
//   uniform float uPreset;
//   uniform vec2 uVideoAspect;
//   uniform vec2 uScreenAspect;
//   varying vec2 vUv;
// ============================================================

const VERTEX_SHADER = /* glsl */`
  attribute vec2 aPosition;
  varying vec2 vUv;

  void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`[video-shader] ошибка компиляции: ${log}`);
  }
  return shader;
}

/**
 * Создать canvas с WebGL-конвейером «видео -> шейдер -> canvas».
 * Возвращает null, если WebGL недоступен или шейдер не собрался.
 */
export function createVideoShaderCanvas({
  video,
  fragmentShader,
  presetId = 1,
  uniforms: extraUniforms = {},
}) {
  if (!video || !fragmentShader) return null;

  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    // Нужно, чтобы canvas можно было корректно перенести в снимок.
    preserveDrawingBuffer: true,
  });
  if (!gl) {
    console.warn('[video-shader] WebGL недоступен, видео будет без шейдера');
    return null;
  }

  let program;
  let vertexShader;
  let pixelShader;
  let buffer;
  let texture;

  try {
    vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    pixelShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentShader);

    program = gl.createProgram();
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, pixelShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      throw new Error(`[video-shader] ошибка линковки: ${log}`);
    }

    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -1, -1,
        1, -1,
        -1, 1,
        -1, 1,
        1, -1,
        1, 1,
      ]),
      gl.STATIC_DRAW
    );

    const positionLocation = gl.getAttribLocation(program, 'aPosition');
    if (positionLocation < 0) {
      throw new Error('[video-shader] в вершинном шейдере нет атрибута aPosition');
    }
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA
    );
    gl.clearColor(0, 0, 0, 0);
  } catch (err) {
    console.warn(err.message || err);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  }

  const uniforms = {
    uTexture: gl.getUniformLocation(program, 'uTexture'),
    uTime: gl.getUniformLocation(program, 'uTime'),
    uPreset: gl.getUniformLocation(program, 'uPreset'),
    uVideoAspect: gl.getUniformLocation(program, 'uVideoAspect'),
    uScreenAspect: gl.getUniformLocation(program, 'uScreenAspect'),
  };

  // Дополнительные float-uniform-ы из конфига (например, uKeyMode).
  const extraLocations = [];
  for (const [name, value] of Object.entries(extraUniforms || {})) {
    const num = Number(value);
    if (!Number.isFinite(num)) continue;
    const location = gl.getUniformLocation(program, name);
    if (location) extraLocations.push({ location, value: num });
  }

  let disposed = false;
  let time = 0;

  function render(delta = 0) {
    if (disposed) return;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || video.readyState < 2) return;

    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width = vw;
      canvas.height = vh;
    }

    time += delta;

    gl.viewport(0, 0, vw, vh);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      video
    );

    if (uniforms.uTexture) gl.uniform1i(uniforms.uTexture, 0);
    if (uniforms.uTime) gl.uniform1f(uniforms.uTime, time);
    if (uniforms.uPreset) gl.uniform1f(uniforms.uPreset, presetId);
    if (uniforms.uVideoAspect) gl.uniform2f(uniforms.uVideoAspect, vw, vh);
    if (uniforms.uScreenAspect) gl.uniform2f(uniforms.uScreenAspect, vw, vh);

    for (const item of extraLocations) {
      gl.uniform1f(item.location, item.value);
    }

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(pixelShader);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  return { canvas, render, dispose };
}
