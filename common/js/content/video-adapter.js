// ============================================================
// [FILE: common/js/content/video-adapter.js]
// Адаптер видео-контента (HTML <video> в оверлее).
//
// По умолчанию размещается по центру экрана (attach: 'screen'),
// но может следовать за якорем (attach: 'anchor').
//
// События: ended:<id>, tap:<id>, finish:<id> (после разовой анимации).
// ============================================================

import { createDomPositioner } from './positioner.js';
import { createVideoShaderCanvas } from './video-shader.js';
import { createVideoAnimation } from './video-animation.js';
import { applyDomLayer } from '../layer-order.js';

function readOpacity(cfg) {
  const raw = cfg.opacity;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  return Math.min(1, Math.max(0, num));
}

// Растушёвка краёв видео, % от размера (0..50).
function readFeather(cfg) {
  const raw = cfg.feather;
  if (raw === undefined || raw === null || raw === '') return 0;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(50, num);
}

function applyBoxStyles(element, cfg) {
  if (cfg.width !== undefined) {
    element.style.width = typeof cfg.width === 'number' ? `${cfg.width}px` : String(cfg.width);
  } else {
    element.style.width = 'min(80vw, 420px)';
  }
  if (cfg.height !== undefined) {
    element.style.height = typeof cfg.height === 'number' ? `${cfg.height}px` : String(cfg.height);
  } else {
    element.style.height = '';
  }
  if (cfg.radius !== undefined) {
    element.style.borderRadius = typeof cfg.radius === 'number' ? `${cfg.radius}px` : String(cfg.radius);
  }
  // scale и rotation задаёт video-animation (единый владелец transform),
  // чтобы поворот и масштаб применялись согласованно, от верхнего левого угла.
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

export async function createVideoAdapter({
  item,
  overlay,
  container,
  scene,
  emit,
  hasTapHandler,
}) {
  const cfg = item.config || {};

  const wrapper = document.createElement('div');
  wrapper.className = ['ar-content-item', 'ar-video-item', cfg.className || '']
    .filter(Boolean)
    .join(' ');
  wrapper.dataset.itemId = item.id;
  wrapper.hidden = true;

  // Слой в DOM-оверлее (zOrder → z-index); композитор фото/записи
  // сортирует видео по этому же z-index.
  function applyLayer() {
    applyDomLayer(wrapper, cfg.zOrder);
  }
  applyLayer();

  // Прозрачность применяется к обёртке целиком (видео + canvas шейдера).
  function applyOpacity() {
    const opacity = readOpacity(cfg);
    wrapper.style.opacity = opacity === null ? '' : String(opacity);
  }
  applyOpacity();

  // Мягкие края: маска на самих media-элементах (обёртка .ar-content-item
  // имеет нулевой размер, поэтому маска на ней обрезала бы всё содержимое).
  function applyFeather() {
    const pct = readFeather(cfg);
    const targets = [video, shaderCanvas?.canvas].filter(Boolean);
    const supportsStandard = typeof CSS !== 'undefined'
      && typeof CSS.supports === 'function'
      && CSS.supports('mask-composite', 'intersect');
    let mask = '';
    if (pct) {
      const f = `${pct}%`;
      mask =
        `linear-gradient(to right, transparent 0%, #000 ${f}, #000 calc(100% - ${f}), transparent 100%), ` +
        `linear-gradient(to bottom, transparent 0%, #000 ${f}, #000 calc(100% - ${f}), transparent 100%)`;
    }
    for (const target of targets) {
      if (!mask) {
        target.style.maskImage = '';
        target.style.webkitMaskImage = '';
        target.style.maskComposite = '';
        target.style.webkitMaskComposite = '';
        target.removeAttribute('data-feather');
        continue;
      }
      target.style.maskImage = mask;
      target.style.webkitMaskImage = mask;
      // intersect — только у верхнего слоя; нижний слой остаётся базовым (add).
      if (supportsStandard) target.style.maskComposite = 'intersect, add';
      else target.style.webkitMaskComposite = 'source-in, source-over';
      // Значение для композитора фото/записи (маска в canvas вручную).
      target.dataset.feather = String(pct);
    }
  }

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

    // Видео остаётся в DOM и продолжает играть, но не показывается:
    // на экран выводится canvas с обработанными кадрами.
    video.style.position = 'absolute';
    video.style.left = '0';
    video.style.top = '0';
    video.style.opacity = '0';
  }

  applyFeather();

  // Видео кликабельно, если для него есть правило tap:<id>
  // (или tap не отключён явно через tap: false).
  const clickable = typeof hasTapHandler === 'function'
    ? hasTapHandler(item.id)
    : cfg.tap !== false;

  if (shaderCanvas) {
    shaderCanvas.canvas.style.pointerEvents = clickable ? 'auto' : 'none';
    if (clickable) shaderCanvas.canvas.style.cursor = 'pointer';
    video.style.pointerEvents = 'none';
  } else {
    // controls требуют pointer-events даже без tap-правила.
    video.style.pointerEvents = (clickable || cfg.controls === true) ? 'auto' : 'none';
    if (clickable) video.style.cursor = 'pointer';
  }

  const animationTargets = [video];
  if (shaderCanvas) animationTargets.push(shaderCanvas.canvas);

  const videoAnimation = await createVideoAnimation({
    cfg,
    elements: animationTargets,
    emitFinish: (kind) => {
      if (wrapper.hidden) return;
      emit(`finish:${item.id}`, {
        itemId: item.id,
        target: item.id,
        kind,
      });
    },
  });

  const emitEnded = () => {
    if (wrapper.hidden) return;
    emit(`ended:${item.id}`, { itemId: item.id, target: item.id });
  };
  video.addEventListener('ended', emitEnded);

  const onTap = () => {
    if (wrapper.hidden || !clickable) return;
    emit(`tap:${item.id}`, {
      itemId: item.id,
      target: item.id,
      source: 'video',
    });
  };
  wrapper.addEventListener('click', onTap);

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
    anchorId: item.placement ? item.id : null,
  });

  // Переприменить размеры/масштаб/поворот из cfg (вызывает панель position-debug).
  function applyBox() {
    applyOpacity();
    applyFeather();
    applyLayer();
    applyBoxStyles(video, cfg);
    if (shaderCanvas) applyBoxStyles(shaderCanvas.canvas, cfg);
    videoAnimation?.refreshBase?.();
  }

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
    positioner,
    applyBox,
    applyLayer,

    show() {
      wrapper.hidden = false;
      positioner.reset();
      positioner.update();
      if (cfg.autoplay !== false) playFromStart();
      shaderCanvas?.render(0);
      videoAnimation?.activate();
      return true;
    },

    hide() {
      wrapper.hidden = true;
      positioner.reset();
      videoAnimation?.deactivate();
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
      videoAnimation?.update(delta);
    },

    animate(name = '') {
      if (!videoAnimation) return false;
      return name
        ? videoAnimation.triggerNamed(name)
        : videoAnimation.restartDefault();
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
      wrapper.removeEventListener('click', onTap);
      video.removeEventListener('ended', emitEnded);
      videoAnimation?.dispose();
      video.pause();
      video.removeAttribute('src');
      video.load?.();
      shaderCanvas?.dispose();
      wrapper.remove();
    },
  };
}
