// ============================================================
// [FILE: common/js/content/html-adapter.js]
// Адаптер HTML-контента (type: 'html').
//
// Источники:
//   1. template: 'name' — пакет custom/assets/html/<name>/
//      (template.html + style.css + content.js) или старый
//      модуль custom/js/content/<name>.js;
//   2. template: './custom/assets/html/<name>' / '.../x.html' / '.../x.js' —
//      явный путь;
//   3. html: '<разметка>' — простая строка из конфига.
//
// Пакеты по умолчанию рендерятся в Shadow DOM (isolate: true):
// стили пакета не конфликтуют с другими пакетами и темой, а CSS-переменные
// из :root (custom/css/theme.css) продолжают наследоваться внутрь.
// isolate: false — рендер в общий DOM (стили пакета подключаются в <head>).
//
// Контракт content.js:
//   export function createContent(ctx) { ...; return { show, hide, update, command, dispose }; }
// ctx: container, root, data, item, config, overlay, emit, trackGoal, services, asset, shadow
//
// Интерактив внутри разметки:
//   <button data-ar-event="select" data-ar-target="menu" data-ar-value="a">
//   <select data-ar-event="select">...</select>
// FlowRuntime превращает это в события flow (select:menu и т.д.).
// ============================================================

import { createDomPositioner } from './positioner.js';
import { acquireDocumentStyles, loadHtmlTemplate } from './html-loader.js';
import { emitDomTrigger, findDomTrigger } from '../flow/dom-events.js';
import { applyDomLayer } from '../layer-order.js';

function waitForStyleLink(parent, url) {
  return new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    link.dataset.arHtmlStyle = url;
    link.addEventListener('load', resolve, { once: true });
    link.addEventListener('error', resolve, { once: true });
    parent.appendChild(link);
  });
}

export async function createHtmlAdapter({
  item,
  overlay,
  container,
  scene,
  services,
  emit,
  trackGoal,
  host = 'overlay',
  pageContainer = null,
}) {
  const cfg = item.config || {};
  const appConfig = services?.appConfig || {};
  const isPageHost = host === 'page';
  const hostName = isPageHost ? 'page' : 'overlay';
  const mountRoot = isPageHost ? (pageContainer || overlay) : overlay;

  const emitFromItem = (type, payload = {}) => {
    const rawType = String(type);
    const eventName = rawType.includes(':') ? rawType : `${rawType}:${item.id}`;
    return emit(eventName, { itemId: item.id, target: item.id, ...payload });
  };

  let loaded = null;
  if (cfg.template) {
    try {
      loaded = await loadHtmlTemplate(cfg.template);
    } catch (err) {
      console.error(`[content] шаблон "${cfg.template}" для "${item.id}" не загружен:`, err);
    }
  } else if (typeof cfg.html !== 'string') {
    console.warn(`[content] HTML-элемент "${item.id}": не задан template или html`);
  }

  const wantsShadow = cfg.isolate === true
    || (loaded?.kind === 'package' && cfg.isolate !== false);

  const wrapper = document.createElement('div');
  wrapper.className = [
    isPageHost ? 'ar-content-page-item' : 'ar-content-item',
    cfg.className || '',
  ].filter(Boolean).join(' ');
  wrapper.dataset.itemId = item.id;
  wrapper.dataset.host = hostName;
  wrapper.hidden = true;
  if (!mountRoot) {
    throw new Error(`HTML-элемент "${item.id}": не найден контейнер для host=${hostName}`);
  }
  mountRoot.appendChild(wrapper);

  // Слой в DOM-оверлее (zOrder → z-index). В page-режиме слой задаёт поток.
  function applyLayer() {
    if (isPageHost) return;
    applyDomLayer(wrapper, cfg.zOrder);
  }
  applyLayer();

  let shadowRoot = null;
  let mount = wrapper;
  let releaseDocumentStyles = null;

  if (wantsShadow) {
    shadowRoot = wrapper.attachShadow({ mode: 'open' });
    // .ar-content-item > * { pointer-events:auto } не видит элементы внутри
    // Shadow DOM, поэтому включаем pointer-events на хосте (он нулевого размера).
    wrapper.style.pointerEvents = 'auto';

    const styleTasks = (loaded?.styles || []).map((url) =>
      waitForStyleLink(shadowRoot, url)
    );

    mount = document.createElement('div');
    mount.className = 'ar-html-root';
    mount.dataset.itemId = item.id;
    shadowRoot.appendChild(mount);

    if (styleTasks.length > 0) await Promise.all(styleTasks);
  } else if (loaded?.styles?.length) {
    releaseDocumentStyles = acquireDocumentStyles(loaded.styles);
  }

  if (loaded?.html) {
    mount.innerHTML = loaded.html;
  } else if (typeof cfg.html === 'string') {
    mount.innerHTML = cfg.html;
  }

  const data = (cfg.data && typeof cfg.data === 'object') ? cfg.data : {};
  const baseUrl = loaded?.baseUrl || document.baseURI;
  const asset = (path) => new URL(String(path), baseUrl).href;

  let hooks = {};
  if (loaded?.module) {
    const factory = loaded.module.createContent || loaded.module.default;
    if (typeof factory === 'function') {
      try {
        hooks = (await factory({
          container: mount,
          root: shadowRoot || wrapper,
          shadow: shadowRoot,
          item: cfg,
          config: appConfig,
          data,
          overlay,
          emit: emitFromItem,
          trackGoal,
          services,
          asset,
          host: hostName,
        })) || {};
      } catch (err) {
        console.error(`[content] ошибка инициализации шаблона "${cfg.template}" для "${item.id}":`, err);
      }
    } else {
      console.warn(
        `[content] шаблон "${cfg.template}" не экспортирует createContent()`
      );
    }
  }

  if (hooks.element && !mount.contains(hooks.element)) {
    mount.appendChild(hooks.element);
  }

  // change/input не всегда всплывают через границу Shadow DOM, поэтому
  // ловим их внутри shadow root. stopPropagation не даёт FlowRuntime
  // отправить то же событие второй раз через overlay.
  if (shadowRoot) {
    const handleShadowFormEvent = (event) => {
      const found = findDomTrigger(event, shadowRoot, event.type);
      if (!found) return;
      event.stopPropagation();
      emitDomTrigger(found.trigger, found.ownerId || item.id, event, emitFromItem);
    };
    shadowRoot.addEventListener('change', handleShadowFormEvent);
    shadowRoot.addEventListener('input', handleShadowFormEvent);
  }

  // follow: false — фиксированная точка экрана. Значения пишем прямо в cfg,
  // чтобы панель position-debug могла менять их вживую (positioner читает cfg).
  // В page-режиме позиционер не нужен: элемент живёт в обычном потоке страницы.
  if (!isPageHost && cfg.follow === false) {
    cfg.attach = 'screen';
    if (!cfg.at) cfg.at = cfg.fixedPoint || { x: 0.5, y: 0.5 };
  }

  const positioner = isPageHost
    ? { reset() {}, update() {} }
    : createDomPositioner({
      element: wrapper,
      config: cfg,
      container,
      scene,
      defaultAttach: 'anchor',
      defaultAnchorHeight: 0.45,
      anchorId: item.placement ? item.id : null,
    });

  const withHookContext = (ctx = {}) => ({
    ...ctx,
    item: cfg,
    config: appConfig,
    data,
    emit: emitFromItem,
    asset,
    services,
  });

  return {
    id: item.id,
    type: 'html',
    config: cfg,
    inOverlay: !isPageHost,
    host: hostName,
    element: wrapper,
    container: mount,
    shadowRoot,
    hooks,
    positioner,
    applyLayer,

    show(ctx) {
      wrapper.hidden = false;
      if (!isPageHost) {
        positioner.reset();
        positioner.update();
      }
      hooks.show?.(withHookContext(ctx));
      return true;
    },

    hide(ctx) {
      wrapper.hidden = true;
      if (!isPageHost) positioner.reset();
      hooks.hide?.(withHookContext(ctx));
      return true;
    },

    update(delta, ctx) {
      if (wrapper.hidden) return;
      if (!isPageHost) positioner.update();
      hooks.update?.(delta, withHookContext(ctx));
    },

    command(name, payload, ctx) {
      if (typeof hooks.command === 'function') {
        return hooks.command(name, payload, withHookContext(ctx));
      }
      console.warn(`[flow] HTML-элемент "${item.id}" не поддерживает команду "${name}"`);
      return false;
    },

    dispose() {
      try {
        hooks.dispose?.();
      } finally {
        releaseDocumentStyles?.();
        wrapper.remove();
      }
    },
  };
}
