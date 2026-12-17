// ============================================================
// [FILE: common/js/content/html-adapter.js]
// Адаптер HTML-контента.
//
// Варианты:
//   1. template: 'carousel' — встроенная HTML-карусель
//      (custom/js/content-carousel.js).
//   2. template: '<name>' — модуль custom/js/content/<name>.js,
//      экспортирующий createContent(ctx) (или default).
//   3. html: '<разметка>' — простая HTML-строка из конфига.
//
// Интерактивные элементы внутри разметки используют data-ar-event:
//   <button data-ar-event="select" data-ar-target="menu" data-ar-value="a">
// и автоматически превращаются в события select:menu с payload { value: 'a' }.
// ============================================================

import { createDomPositioner } from './positioner.js';

async function loadTemplateModule(template) {
  const name = String(template);
  let url;
  if (name.includes('/') || name.endsWith('.js')) {
    url = new URL(name, document.baseURI).href;
  } else {
    url = new URL(`../../../custom/js/content/${name}.js`, import.meta.url).href;
  }
  return import(url);
}

async function createCarouselAdapter({
  item,
  overlay,
  container,
  scene,
  services,
  cfg,
  emitFromItem,
  trackGoal,
}) {
  const appConfig = services.appConfig || {};

  let api = null;
  let element = null;

  try {
    const { initContent } = await import('../../../custom/js/content-carousel.js');
    api = initContent({
      overlay,
      config: {
        ...appConfig,
        slides: cfg.slides ?? appConfig.slides ?? [],
        carouselFollow: cfg.follow !== false,
      },
      trackGoal,
      onEvent: (type, payload) => emitFromItem(type, payload),
    });
    element = api?.element || null;
  } catch (err) {
    console.error(`[content] HTML-карусель "${item.id}" не подключена:`, err);
  }

  if (!api || !element) {
    return {
      id: item.id,
      type: 'html',
      config: cfg,
      inOverlay: true,
      api: null,
      show() { return false; },
      hide() { return true; },
      update() {},
      dispose() {},
    };
  }

  element.hidden = true;
  element.dataset.itemId = item.id;

  const follow = cfg.follow !== false;
  const offset = cfg.offset || appConfig.contentOffset || { x: 0, y: 0 };
  const anchorHeight = cfg.anchorHeight ?? appConfig.contentAnchorHeight ?? 0.8;
  const fixedPoint = cfg.fixedPoint || { x: 0.5, y: 0.5 };
  const smoothFactor = 0.18;

  let smoothX = null;
  let smoothY = null;

  function resetSmoothing() {
    smoothX = null;
    smoothY = null;
  }

  function setFixed() {
    const w = container.clientWidth || window.innerWidth || 1;
    const h = container.clientHeight || window.innerHeight || 1;
    api.setFixedPosition(
      (Number(fixedPoint.x) || 0.5) * w,
      (Number(fixedPoint.y) || 0.5) * h
    );
  }

  function updatePosition() {
    if (!follow) {
      api.reposition?.();
      return;
    }

    const pos = scene.getAnchorScreenPosition(anchorHeight);
    if (!pos) return;

    const targetX = pos.x + (offset.x ?? 0);
    const targetY = pos.y + (offset.y ?? 0);
    if (smoothX === null || smoothY === null) {
      smoothX = targetX;
      smoothY = targetY;
    } else {
      smoothX += (targetX - smoothX) * smoothFactor;
      smoothY += (targetY - smoothY) * smoothFactor;
    }
    api.setScreenPosition(smoothX, smoothY);
  }

  return {
    id: item.id,
    type: 'html',
    config: cfg,
    inOverlay: true,
    api,
    element,

    show() {
      element.hidden = false;
      resetSmoothing();
      if (!follow) setFixed();
      api.refresh?.();
      updatePosition();
      return true;
    },

    hide() {
      element.hidden = true;
      resetSmoothing();
      return true;
    },

    update() {
      if (element.hidden) return;
      updatePosition();
    },

    command(name, payload) {
      switch (name) {
        case 'next':
          api.next?.();
          return true;
        case 'prev':
          api.prev?.();
          return true;
        case 'goTo':
          api.goTo?.(Number(payload) || 0);
          return true;
        default:
          console.warn(`[flow] карусель "${item.id}" не поддерживает команду "${name}"`);
          return false;
      }
    },

    dispose() {
      element.remove();
    },
  };
}

export async function createHtmlAdapter({
  item,
  overlay,
  container,
  scene,
  services,
  emit,
  trackGoal,
}) {
  const cfg = item.config || {};

  const emitFromItem = (type, payload = {}) => {
    const rawType = String(type);
    const eventName = rawType.includes(':') ? rawType : `${rawType}:${item.id}`;
    return emit(eventName, { itemId: item.id, target: item.id, ...payload });
  };

  if (cfg.template === 'carousel') {
    return createCarouselAdapter({
      item,
      overlay,
      container,
      scene,
      services,
      cfg,
      emitFromItem,
      trackGoal,
    });
  }

  const wrapper = document.createElement('div');
  wrapper.className = ['ar-content-item', cfg.className || ''].filter(Boolean).join(' ');
  wrapper.dataset.itemId = item.id;
  wrapper.hidden = true;
  overlay.appendChild(wrapper);

  let hooks = {};

  if (cfg.template) {
    try {
      const module = await loadTemplateModule(cfg.template);
      const factory = module.createContent || module.default;
      if (typeof factory === 'function') {
        hooks = (await factory({
          container: wrapper,
          item: cfg,
          config: services.appConfig,
          overlay,
          emit: emitFromItem,
          trackGoal,
          services,
        })) || {};
      } else {
        console.warn(
          `[content] шаблон "${cfg.template}" не экспортирует createContent()`
        );
      }
    } catch (err) {
      console.error(`[content] шаблон "${cfg.template}" для "${item.id}" не загружен:`, err);
    }
  } else if (typeof cfg.html === 'string') {
    wrapper.innerHTML = cfg.html;
  } else {
    console.warn(`[content] HTML-элемент "${item.id}": не задан template или html`);
  }

  if (hooks.element && wrapper.childElementCount === 0) {
    wrapper.appendChild(hooks.element);
  }

  const positioner = createDomPositioner({
    element: wrapper,
    config: cfg,
    container,
    scene,
    defaultAttach: 'anchor',
    defaultAnchorHeight: 0.45,
  });

  return {
    id: item.id,
    type: 'html',
    config: cfg,
    inOverlay: true,
    element: wrapper,
    hooks,

    show(ctx) {
      wrapper.hidden = false;
      positioner.reset();
      positioner.update();
      hooks.show?.(ctx);
      return true;
    },

    hide(ctx) {
      wrapper.hidden = true;
      positioner.reset();
      hooks.hide?.(ctx);
      return true;
    },

    update(delta, ctx) {
      if (wrapper.hidden) return;
      positioner.update();
      hooks.update?.(delta, ctx);
    },

    command(name, payload, ctx) {
      if (typeof hooks.command === 'function') {
        return hooks.command(name, payload, ctx);
      }
      console.warn(`[flow] HTML-элемент "${item.id}" не поддерживает команду "${name}"`);
      return false;
    },

    dispose() {
      hooks.dispose?.();
      wrapper.remove();
    },
  };
}
