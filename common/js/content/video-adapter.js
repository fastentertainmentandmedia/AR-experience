// ============================================================
// [FILE: common/js/content/video-adapter.js]
// Адаптер видео-контента (HTML <video> в оверлее).
//
// По умолчанию размещается по центру экрана (attach: 'screen'),
// но может следовать за якорем (attach: 'anchor').
// Событие окончания: ended:<id>.
// ============================================================

import { createDomPositioner } from './positioner.js';

export function createVideoAdapter({ item, overlay, container, scene, emit }) {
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
  if (cfg.width !== undefined) {
    video.style.width = typeof cfg.width === 'number' ? `${cfg.width}px` : String(cfg.width);
  } else {
    video.style.width = 'min(80vw, 420px)';
  }
  if (cfg.height !== undefined) {
    video.style.height = typeof cfg.height === 'number' ? `${cfg.height}px` : String(cfg.height);
  }
  if (cfg.radius !== undefined) {
    video.style.borderRadius = typeof cfg.radius === 'number' ? `${cfg.radius}px` : String(cfg.radius);
  }

  const emitEnded = () => {
    if (wrapper.hidden) return;
    emit(`ended:${item.id}`, { itemId: item.id, target: item.id });
  };
  video.addEventListener('ended', emitEnded);

  wrapper.appendChild(video);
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

    show() {
      wrapper.hidden = false;
      positioner.reset();
      positioner.update();
      if (cfg.autoplay !== false) playFromStart();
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

    update() {
      if (wrapper.hidden) return;
      positioner.update();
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
      wrapper.remove();
    },
  };
}
