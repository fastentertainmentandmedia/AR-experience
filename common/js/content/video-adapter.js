// ============================================================
// [FILE: common/js/content/video-adapter.js]
// Адаптер видео-контента (HTML <video> в оверлее).
//
// По умолчанию размещается по центру экрана (attach: 'screen'),
// но может следовать за якорем (attach: 'anchor').
// Событие окончания: ended:<id>.
// ============================================================

import { createDomPositioner } from './positioner.js';
import { createVideoShaderCanvas } from './video-shader.js';

function normalizeScale(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 1;
}

function applyBoxStyles(element, cfg) {
  if (cfg.width !== undefined) {
    element.style.width = typeof cfg.width === 'number' ? `${cfg.width}px` : String(cfg.width);
  } else {
    element.style.width = 'min(80vw, 420px)';
  }
  if (cfg.height !== undefined) {
    element.style.height = typeof cfg.height === 'number' ? `${cfg.height}px` : String(cfg.height);
  }
  if (cfg.radius !== undefined) {
    element.style.borderRadius = typeof cfg.radius === 'number' ? `${cfg.radius}px` : String(cfg.radius);
  }
  const scale = normalizeScale(cfg.scale);
  if (scale !== 1) {
    // Масштабируем от верхнего левого угла — как width/height,
    // чтобы позиция, заданная offset/at/anchor, оставалась на месте.
    element.style.transformOrigin = '0 0';
    element.style.transform = `scale(${scale})`;
  }
}

function normalizeKeyMode(value, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'string') {
    const key = value.trim().toLowerCase();
    if (key === 'off' || key === 'none') return 0;
    if (key === 'green') return 1;
    if (key === 'black') return 2;
    const num = Number(key);
    if (Number.isFinite(num)) return num;
    return fallback;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export async function createVideoAdapter({ item, overlay, container, scene, emit }) {
  const cfg = item.config || {};

  const wrapper = document.createElement('div');
  wrapper.className = ['ar-content-item', 'ar-video-item', cfg.className || '']
    .filter(Boolean)
    .join(' ');
  wrapper.dataset.itemId = item.id;
  wrapper.hidden = true;

  const video = document.createElement('video');
  video.setAttribute('playsinline', '');
  video.playsInline = true;
  video.muted = cfg.muted !== false;
  if (video.muted) video.setAttribute('muted', '');
  video.loop = cfg.loop === true;
  video.controls = cfg.controls === true;
  video.preload = cfg.preload ?? 'metadata';
  if (cfg.poster) video.poster = cfg.poster;
  if (cfg.src) video.src = cfg.src;

  video.style.display = 'block';
  applyBoxStyles(video, cfg);

  video.addEventListener('error', () => {
    const mediaError = video.error;
    const detail = mediaError
      ? `code=${mediaError.code}${mediaError.message ? `, ${mediaError.message}` : ''}`
      : 'нет данных';
    console.warn(
      `[video] "${item.id}" не удалось загрузить источник ` +
      `"${cfg.src || '(пусто)'}" (${detail})`
    );
  });

  // Шейдер поверх самого видео (хромакей и т.п.).
  // shader: 'chromaKeyAR' — имя файла custom/assets/filters/<name>.js.
  let shaderCanvas = null;
  const shaderName = cfg.shader ?? cfg.chromaKey ?? null;
  if (shaderName && shaderName !== 'none') {
    try {
      const shaderModule = await import(
        `../../../custom/assets/filters/${shaderName}.js`
      );
      const shaderUniforms = {};
      const defaultKeyMode = shaderModule.DEFAULT_KEY_MODE !== undefined
        ? Number(shaderModule.DEFAULT_KEY_MODE)
        : null;
      const keyMode = normalizeKeyMode(cfg.keyMode, defaultKeyMode);
      if (keyMode !== null && Number.isFinite(keyMode)) {
        shaderUniforms.uKeyMode = keyMode;
      }
      shaderCanvas = createVideoShaderCanvas({
        video,
        fragmentShader: shaderModule.FRAGMENT_SHADER,
        presetId: shaderModule.PRESET_ID ?? 1,
        uniforms: shaderUniforms,
      });
    } catch (err) {
      console.warn(
        `[video] шейдер "${shaderName}" не найден в custom/assets/filters/, ` +
        'видео будет без обработки',
        err
      );
    }
  }

  if (shaderCanvas) {
    const canvas = shaderCanvas.canvas;
    applyBoxStyles(canvas, cfg);
    canvas.style.display = 'block';
    canvas.style.pointerEvents = 'none';

    // Видео остаётся в DOM и продолжает играть, но не показывается:
    // на экран выводится canvas с обработанными кадрами.
    video.style.position = 'absolute';
    video.style.left = '0';
    video.style.top = '0';
    video.style.opacity = '0';
    video.style.pointerEvents = 'none';
  }

  const emitEnded = () => {
    if (wrapper.hidden) return;
    emit(`ended:${item.id}`, { itemId: item.id, target: item.id });
  };
  video.addEventListener('ended', emitEnded);

  wrapper.appendChild(video);
  if (shaderCanvas) wrapper.appendChild(shaderCanvas.canvas);
  overlay.appendChild(wrapper);

  const positioner = createDomPositioner({
    element: wrapper,
    config: cfg,
    container,
    scene,
    defaultAttach: 'screen',
    defaultAnchorHeight: 0.45,
  });

  function playFromStart() {
    if (cfg.restartOnShow !== false) {
      try {
        video.currentTime = 0;
      } catch {
        // метаданные ещё не загружены — play() начнёт с начала
      }
    }
    const promise = video.play();
    if (promise?.catch) {
      promise.catch((err) => {
        // AbortError — нормальный случай, если видео скрыли до старта.
        if (err?.name === 'AbortError') return;
        console.warn(`[video] "${item.id}" не удалось запустить воспроизведение:`, err);
      });
    }
  }

  return {
    id: item.id,
    type: 'video',
    config: cfg,
    inOverlay: true,
    element: wrapper,
    video,
    canvas: shaderCanvas?.canvas || null,

    show() {
      wrapper.hidden = false;
      positioner.reset();
      positioner.update();
      if (cfg.autoplay !== false) playFromStart();
      shaderCanvas?.render(0);
      return true;
    },

    hide() {
      wrapper.hidden = true;
      positioner.reset();
      video.pause();
      if (cfg.resetOnHide !== false) {
        try {
          video.currentTime = 0;
        } catch {
          // ignore
        }
      }
      return true;
    },

    update(delta) {
      if (wrapper.hidden) return;
      positioner.update();
      shaderCanvas?.render(delta);
    },

    command(name) {
      switch (name) {
        case 'play': {
          const promise = video.play();
          promise?.catch?.(() => {});
          return true;
        }
        case 'pause':
          video.pause();
          return true;
        case 'restart':
          playFromStart();
          return true;
        default:
          console.warn(`[flow] видео "${item.id}" не поддерживает команду "${name}"`);
          return false;
      }
    },

    dispose() {
      video.removeEventListener('ended', emitEnded);
      video.pause();
      video.removeAttribute('src');
      video.load?.();
      shaderCanvas?.dispose();
      wrapper.remove();
    },
  };
}
