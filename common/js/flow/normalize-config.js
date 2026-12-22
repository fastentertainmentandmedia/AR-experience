// ============================================================
// [FILE: common/js/flow/normalize-config.js]
// Приводит конфиг заказчика к единому виду «элементы контента + flow».
//
// Поддерживаются оба формата:
//   - новый: content: { id: {...} } + flow: { событие: действия }
//   - старый: models/model, filter, overlay, carousel, slides + tap у моделей
//
// Старый формат разворачивается в те же элементы и правила, поэтому
// существующие клиентские конфиги продолжают работать без изменений.
// ============================================================

const CONTENT_TYPES = new Set(['model', 'image', 'html', 'video', 'filter', 'effect']);
const PLACEMENT_MODES = new Set(['auto', 'marker', 'tap']);

const TYPE_ALIASES = {
  model3d: 'model',
  '3d': 'model',
  shader: 'effect',
  overlay: 'effect',
};

function normalizeType(type) {
  if (typeof type !== 'string') return null;
  const key = type.trim().toLowerCase();
  const resolved = TYPE_ALIASES[key] || key;
  return CONTENT_TYPES.has(resolved) ? resolved : null;
}

// placement элемента: строка 'auto' | 'marker' | 'tap' или объект { mode, ... }.
// null/undefined — элемент использует общий placement из APP_CONFIG.placement.
function normalizePlacement(value, itemId) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    const mode = value.trim().toLowerCase();
    if (!PLACEMENT_MODES.has(mode)) {
      console.warn(
        `[flow] элемент "${itemId}": неизвестный placement.mode "${value}" — используется общий placement`
      );
      return null;
    }
    return { mode };
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const rawMode = typeof value.mode === 'string' ? value.mode.trim().toLowerCase() : '';
    if (!PLACEMENT_MODES.has(rawMode)) {
      console.warn(
        `[flow] элемент "${itemId}": неизвестный placement.mode "${value.mode}" — используется общий placement`
      );
      return null;
    }
    return { ...value, mode: rawMode };
  }
  console.warn(
    `[flow] элемент "${itemId}": placement должен быть строкой или объектом — используется общий placement`
  );
  return null;
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) out[key] = cloneValue(val);
    return out;
  }
  return value;
}

function toIdList(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.filter((v) => v !== undefined && v !== null).map(String);
  return [String(value)];
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function collectFlow(rawFlow, flow) {
  if (!rawFlow) return;

  if (Array.isArray(rawFlow)) {
    for (const rule of rawFlow) {
      if (!rule || typeof rule !== 'object') continue;
      const { on, ...rest } = rule;
      for (const eventName of toIdList(on)) {
        if (!hasOwn(flow, eventName)) flow[eventName] = [];
        flow[eventName].push(cloneValue(rest));
      }
    }
    return;
  }

  if (typeof rawFlow !== 'object') return;

  for (const [eventName, value] of Object.entries(rawFlow)) {
    if (eventName === 'rules') continue;
    flow[eventName] = cloneValue(value);
  }

  if (Array.isArray(rawFlow.rules)) {
    for (const rule of rawFlow.rules) {
      if (!rule || typeof rule !== 'object') continue;
      const { on, ...rest } = rule;
      for (const eventName of toIdList(on)) {
        const existing = flow[eventName];
        const ruleValue = cloneValue(rest);
        if (existing === undefined) flow[eventName] = [ruleValue];
        else if (Array.isArray(existing)) flow[eventName] = [...existing, ruleValue];
        else flow[eventName] = [existing, ruleValue];
      }
    }
  }
}

function parseAnimate(value) {
  if (typeof value === 'string') return { target: value, name: '' };
  if (Array.isArray(value)) {
    return {
      target: value[0] !== undefined ? String(value[0]) : null,
      name: typeof value[1] === 'string' ? value[1] : '',
    };
  }
  if (value && typeof value === 'object') {
    const target = value.target ?? value.id ?? value.item;
    const name = value.animation ?? value.clip ?? value.name ?? '';
    return {
      target: target !== undefined && target !== null ? String(target) : null,
      name: typeof name === 'string' ? name : '',
    };
  }
  return { target: null, name: '' };
}

function collectAnimations(node, namesByTarget) {
  if (Array.isArray(node)) {
    for (const item of node) collectAnimations(item, namesByTarget);
    return;
  }
  if (!node || typeof node !== 'object') return;

  for (const [key, value] of Object.entries(node)) {
    if (key === 'animate') {
      const { target, name } = parseAnimate(value);
      if (target && name) {
        if (!namesByTarget.has(target)) namesByTarget.set(target, new Set());
        namesByTarget.get(target).add(name);
      }
    }
    collectAnimations(value, namesByTarget);
  }
}

/**
 * Нормализовать APP_CONFIG.
 * Возвращает { items, flow, actions, legacy }.
 *   items  — [{ id, type, config, source, autoShow }]
 *   flow   — { 'событие': действие | [действия/правила] }
 *   legacy — id элементов, созданных из старых секций конфига
 */
export function normalizeScenarioConfig(rawConfig = {}) {
  const raw = rawConfig || {};
  const items = [];
  const usedIds = new Set();
  const legacy = {
    carouselId: null,
    filterId: null,
    overlayId: null,
  };

  let generatedSeq = 0;
  function reserveId(preferred, prefix) {
    let id = preferred !== undefined && preferred !== null && preferred !== ''
      ? String(preferred)
      : null;
    if (id && usedIds.has(id)) {
      console.warn(`[flow] дублирующийся id "${id}" — элемент будет переименован`);
      id = null;
    }
    if (!id) {
      do {
        id = `${prefix}-${generatedSeq++}`;
      } while (usedIds.has(id));
    }
    usedIds.add(id);
    return id;
  }

  // === Старые модели / изображения ===
  const legacyModels = Array.isArray(raw.models)
    ? raw.models
    : (raw.model ? [raw.model] : []);

  for (const sourceCfg of legacyModels) {
    if (!sourceCfg || typeof sourceCfg !== 'object') continue;
    const type = sourceCfg.type === 'image' ? 'image' : 'model';
    const cfg = { ...sourceCfg, type };
    cfg.id = reserveId(cfg.id, type === 'image' ? 'image' : 'model');
    items.push({
      id: cfg.id,
      type,
      config: cfg,
      source: 'legacy',
      autoShow: cfg.visible !== false,
    });
  }

  const hasNewSchema = hasOwn(raw, 'content') || hasOwn(raw, 'flow');

  // === Старый шейдер-оверлей ===
  const overlayCfg = raw.overlay;
  if (overlayCfg && overlayCfg.effect && overlayCfg.effect !== 'none') {
    const cfg = { ...overlayCfg, type: 'effect' };
    cfg.id = reserveId(cfg.id, 'overlay');
    items.push({
      id: cfg.id,
      type: 'effect',
      config: cfg,
      source: 'legacy',
      autoShow: true,
    });
    legacy.overlayId = cfg.id;
  }

  // === Старый фильтр камеры ===
  const filterCfg = raw.filter;
  if (filterCfg && filterCfg.preset && filterCfg.preset !== 'none') {
    const cfg = { ...filterCfg, type: 'filter' };
    cfg.id = reserveId(cfg.id, 'filter');
    items.push({
      id: cfg.id,
      type: 'filter',
      config: cfg,
      source: 'legacy',
      autoShow: true,
    });
    legacy.filterId = cfg.id;
  }

  // === Старая HTML-карусель ===
  // В новом формате секции carousel/slides не подключаются автоматически:
  // нужно явно указать carousel: true или элемент content типа html.
  const legacyCarouselEnabled = hasNewSchema ? raw.carousel === true : raw.carousel !== false;
  if (legacyCarouselEnabled) {
    const cfg = {
      type: 'html',
      template: 'carousel',
      slides: raw.slides || [],
      follow: raw.carouselFollow !== false,
      offset: raw.contentOffset || { x: 0, y: 0 },
      anchorHeight: raw.contentAnchorHeight ?? 0.8,
      fixedPoint: { x: 0.5, y: 0.5 },
      legacy: true,
    };
    cfg.id = reserveId('carousel', 'carousel');
    items.push({
      id: cfg.id,
      type: 'html',
      config: cfg,
      source: 'legacy',
      autoShow: raw.contentAutoShow !== false,
    });
    legacy.carouselId = cfg.id;
  }

  // === Новый реестр content ===
  const rawContent = raw.content;
  if (rawContent) {
    const entries = Array.isArray(rawContent)
      ? rawContent.map((cfg, idx) => [cfg?.id ?? `item-${idx}`, cfg])
      : Object.entries(rawContent);

    for (const [key, sourceCfg] of entries) {
      if (!sourceCfg || typeof sourceCfg !== 'object') continue;
      const type = normalizeType(sourceCfg.type);
      if (!type) {
        console.warn(`[flow] элемент "${key}": неизвестный type "${sourceCfg.type}" — пропущен`);
        continue;
      }
      const cfg = { ...sourceCfg, type };
      cfg.id = reserveId(cfg.id ?? key, type);
      items.push({
        id: cfg.id,
        type,
        config: cfg,
        source: 'content',
        autoShow: cfg.visible !== false,
      });
    }
  }

  // === Placement каждого элемента ===
  // Элемент может задать собственный способ появления якоря:
  //   placement: 'auto' | 'marker' | 'tap'
  //   placement: { mode: 'auto', point: { x, y } }
  // Без placement элемент использует общий APP_CONFIG.placement.
  for (const item of items) {
    const placement = normalizePlacement(item.config.placement, item.id);
    item.placement = placement;
    if (placement) {
      item.config.placement = placement;
    } else {
      delete item.config.placement;
    }
  }

  // === Flow ===
  const flow = {};
  collectFlow(raw.flow, flow);

  // Если явного placed нет — показываем стартовые элементы по умолчанию.
  if (!hasOwn(flow, 'placed')) {
    const autoIds = items.filter((item) => item.autoShow).map((item) => item.id);
    if (autoIds.length > 0) flow.placed = [{ show: autoIds }];
  }

  // === Совместимость: tap из старых моделей/контента -> правила flow ===
  for (const item of items) {
    if (
      item.type !== 'model'
      && item.type !== 'image'
      && item.type !== 'video'
    ) continue;

    const tap = item.config.tap;
    if (tap === false) continue;

    const eventName = `tap:${item.id}`;
    if (hasOwn(flow, eventName)) continue;

    if (tap === undefined || tap === null || tap === true) {
      // Старое поведение: тап перезапускает дефолтную анимацию модели,
      // изображения или видео. Так объект становится кликабельным и
      // попадает под Raycaster/клик, даже если правил flow ещё нет.
      flow[eventName] = [{ animate: item.id }];
      continue;
    }

    if (typeof tap === 'string') {
      flow[eventName] = [{ animate: [item.id, tap] }];
      continue;
    }

    if (typeof tap !== 'object') continue;

    const actions = [];

    if ('animation' in tap && tap.animation !== false && tap.animation !== null) {
      const name = typeof tap.animation === 'string' ? tap.animation : '';
      actions.push({ animate: [item.id, name] });
    }

    for (const id of toIdList(tap.show)) actions.push({ show: id });
    for (const id of toIdList(tap.hide)) actions.push({ hide: id });
    for (const id of toIdList(tap.toggle)) actions.push({ toggle: id });

    if ('animate' in tap) {
      const anim = tap.animate;
      const list = Array.isArray(anim) && Array.isArray(anim[0]) ? anim : [anim];
      for (const value of list) actions.push({ animate: value });
    }

    if ('emit' in tap) {
      const value = tap.emit;
      const isEventWithPayload =
        Array.isArray(value)
        && value.length === 2
        && typeof value[0] === 'string'
        && value[1] && typeof value[1] === 'object';
      if (isEventWithPayload) {
        actions.push({ emit: value });
      } else if (Array.isArray(value)) {
        for (const name of value) {
          if (typeof name === 'string' && name) actions.push({ emit: name });
        }
      } else if (typeof value === 'string' && value) {
        actions.push({ emit: value });
      }
    }

    if ('call' in tap) actions.push({ call: tap.call });
    if ('command' in tap) actions.push({ command: tap.command });

    if ('content' in tap) {
      const contentAction = tap.content;
      const carouselId = legacy.carouselId;
      if (!carouselId) {
        console.warn(
          `[flow] "${item.id}": tap.content задан, но HTML-карусель не подключена — действие пропущено`
        );
      } else if (typeof contentAction === 'number' && Number.isFinite(contentAction)) {
        actions.push({ show: carouselId });
        actions.push({ command: [carouselId, 'goTo', contentAction] });
      } else if (contentAction === 'next' || contentAction === 'prev') {
        actions.push({ show: carouselId });
        actions.push({ command: [carouselId, contentAction] });
      } else if (contentAction === 'show' || contentAction === 'hide' || contentAction === 'toggle') {
        actions.push({ [contentAction]: carouselId });
      } else {
        console.warn(`[flow] "${item.id}": неизвестное действие content:`, contentAction);
      }
    }

    if (actions.length > 0) flow[eventName] = actions;
  }

  // === Какие процедурные анимации нужно предзагрузить моделям/изображениям/видео ===
  const animationNames = new Map();
  collectAnimations(flow, animationNames);
  for (const item of items) {
    if (item.type !== 'model' && item.type !== 'image' && item.type !== 'video') continue;
    const names = animationNames.get(item.id);
    if (names && names.size > 0) {
      item.config.flowAnimations = [...names];
    }
  }

  // Старый фильтр камеры включался сразу после запуска камеры, а не после
  // размещения объекта. Сохраняем это: событие start покажет его при старте.
  const legacyStartIds = items
    .filter((item) => item.source === 'legacy' && item.type === 'filter')
    .map((item) => item.id);
  if (legacyStartIds.length > 0) {
    const existing = flow.start;
    const startList = Array.isArray(existing)
      ? [...existing]
      : (existing !== undefined ? [existing] : []);
    startList.push({ show: legacyStartIds });
    flow.start = startList;
  }

  return {
    items,
    flow,
    actions: raw.actions && typeof raw.actions === 'object' ? raw.actions : {},
    legacy,
  };
}

// ============================================================
// Экраны (новый многоэкранный сценарий):
//   start   — стартовый экран с кнопками заказчика и privacy-тостом;
//   content — сценарий 1: самостоятельный HTML-контент без камеры (page);
//   ar      — сценарий 2: камера + трекинг (overlay, как раньше).
//
// Конфиг опционален: если секции screens нет (или screens.enabled === false),
// приложение работает по старой схеме (интро-модалка → камера).
// ============================================================

const SCREEN_NAMES = new Set(['start', 'content', 'ar']);

const DEFAULT_START_BUTTONS = [
  { id: 'content', label: 'Кнопка 1', event: 'open', target: 'content' },
  { id: 'ar', label: 'Кнопка 2', event: 'open', target: 'ar' },
];

function normalizeItemScreens(item) {
  const raw = item?.config?.screens ?? item?.config?.screen;
  if (raw === undefined || raw === null) return null;
  const list = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (const value of list) {
    const name = String(value ?? '').trim().toLowerCase();
    if (!name) continue;
    if (!SCREEN_NAMES.has(name)) {
      console.warn(`[flow] элемент "${item.id}": неизвестный screen "${value}" — пропущен`);
      continue;
    }
    if (!out.includes(name)) out.push(name);
  }
  return out.length > 0 ? out : null;
}

function flowDefinesEvent(rawFlow, eventName) {
  if (!rawFlow) return false;
  if (Array.isArray(rawFlow)) {
    return rawFlow.some(
      (rule) => rule && typeof rule === 'object' && toIdList(rule.on).includes(eventName)
    );
  }
  if (typeof rawFlow !== 'object') return false;
  if (hasOwn(rawFlow, eventName)) return true;
  if (Array.isArray(rawFlow.rules)) {
    return rawFlow.rules.some(
      (rule) => rule && typeof rule === 'object' && toIdList(rule.on).includes(eventName)
    );
  }
  return false;
}

function mergeFlow(defaults, userFlow) {
  const merged = {};
  for (const [name, steps] of Object.entries(defaults || {})) {
    merged[name] = cloneValue(steps);
  }
  const collected = {};
  collectFlow(userFlow, collected);
  for (const [name, steps] of Object.entries(collected)) {
    // Пользовательское правило события полностью заменяет дефолтное,
    // чтобы не было двойного перехода/показа.
    merged[name] = steps;
  }
  return merged;
}

function isStartButtonFor(button, screen) {
  if (!button || typeof button !== 'object') return false;
  const target = String(button.target ?? button.screen ?? button.action ?? '').toLowerCase();
  if (target === screen) return true;
  const id = String(button.id ?? '').toLowerCase();
  if (id === screen || id === `${screen}Button`.toLowerCase()) return true;
  const role = String(button.role ?? '').toLowerCase();
  if (role === screen || role === `${screen}Button`.toLowerCase()) return true;
  return false;
}

function defaultArHint(placementMode) {
  if (placementMode === 'auto') return 'Наведите камеру на поверхность';
  if (placementMode === 'tap') return 'Нажмите на поверхность, чтобы разместить объект';
  return 'Наведите на метку';
}

/**
 * Нормализовать секцию screens.
 * @param {object} rawConfig — исходный APP_CONFIG
 * @param {object} scenario  — результат normalizeScenarioConfig(rawConfig)
 * @returns {object} { enabled: false } для старого формата либо
 *   { enabled: true, start, content, ar, preload }
 */
export function normalizeScreensConfig(rawConfig = {}, scenario = null) {
  const raw = rawConfig || {};
  const rawScreens = raw.screens;
  if (!rawScreens || typeof rawScreens !== 'object' || Array.isArray(rawScreens)) {
    return { enabled: false };
  }
  if (rawScreens.enabled === false) return { enabled: false };

  const base = scenario || normalizeScenarioConfig(raw);
  const allItems = base.items || [];

  const startCfg = rawScreens.start && typeof rawScreens.start === 'object'
    ? rawScreens.start
    : {};
  const contentCfg = rawScreens.content && typeof rawScreens.content === 'object'
    ? rawScreens.content
    : {};
  const arCfg = rawScreens.ar && typeof rawScreens.ar === 'object'
    ? rawScreens.ar
    : {};

  const contentEnabled = contentCfg.enabled !== false;
  const arEnabled = arCfg.enabled !== false;

  // === Распределение элементов content по сценариям ===
  const contentIds = new Set(
    toIdList(contentCfg.items).map((id) => id.trim()).filter(Boolean)
  );
  const knownIds = new Set(allItems.map((item) => item.id));
  for (const id of contentIds) {
    if (!knownIds.has(id)) {
      console.warn(`[flow] screens.content.items: элемент "${id}" не найден в content — пропущен`);
    }
  }

  const contentItems = [];
  const arItems = [];
  for (const item of allItems) {
    const declared = normalizeItemScreens(item);
    const inContent = declared
      ? declared.includes('content')
      : contentIds.has(item.id);
    const inAr = declared ? declared.includes('ar') : true;

    if (contentEnabled && inContent) {
      if (item.type === 'html') contentItems.push(item);
      else {
        console.warn(
          `[flow] элемент "${item.id}" (${item.type}): сценарий content поддерживает только type 'html' — пропущен`
        );
      }
    }
    if (inAr) arItems.push(item);
  }

  // === AR-сценарий: flow из raw.flow, но дефолтный placed — только по AR-элементам ===
  const arFlow = {};
  for (const [name, steps] of Object.entries(base.flow || {})) {
    arFlow[name] = cloneValue(steps);
  }
  if (!flowDefinesEvent(raw.flow, 'placed')) {
    const arAutoIds = arItems.filter((item) => item.autoShow).map((item) => item.id);
    arFlow.placed = arAutoIds.length > 0 ? [{ show: arAutoIds }] : [];
  }

  // === Сценарий 1 (content): page-режим, без камеры ===
  const contentAutoIds = contentItems.map((item) => item.id);
  const contentDefaults = {
    'open:ar': [{ screen: 'ar' }],
    'open:start': [{ screen: 'start' }],
    'back:start': [{ screen: 'start' }],
    'close:content': [{ screen: 'start' }],
    enter: contentAutoIds.length > 0 ? [{ show: contentAutoIds }] : [],
  };
  const content = {
    enabled: contentEnabled,
    items: contentItems,
    flow: mergeFlow(contentDefaults, contentCfg.flow),
    actions: {
      ...(base.actions || {}),
      ...(contentCfg.actions && typeof contentCfg.actions === 'object' ? contentCfg.actions : {}),
    },
  };

  // === AR-сценарий (сценарий 2) ===
  const placementMode = raw.placement?.mode || 'tap';
  const ar = {
    enabled: arEnabled,
    items: arItems,
    flow: arFlow,
    actions: {
      ...(base.actions || {}),
      ...(arCfg.actions && typeof arCfg.actions === 'object' ? arCfg.actions : {}),
    },
    hint: typeof arCfg.hint === 'string' && arCfg.hint.trim()
      ? arCfg.hint
      : defaultArHint(placementMode),
    persistentHint: arCfg.persistentHint !== false,
    showPlacedHint: arCfg.showPlacedHint === true,
    backButton: arCfg.backButton !== false,
    backTarget: typeof arCfg.backTarget === 'string' && arCfg.backTarget
      ? arCfg.backTarget
      : 'start',
    backLabel: typeof arCfg.backLabel === 'string' && arCfg.backLabel
      ? arCfg.backLabel
      : '←',
  };

  // === Стартовый экран ===
  const startData = startCfg.data && typeof startCfg.data === 'object' && !Array.isArray(startCfg.data)
    ? cloneValue(startCfg.data)
    : {};
  const rawButtons = Array.isArray(startCfg.buttons)
    ? startCfg.buttons
    : (Array.isArray(startData.buttons) ? startData.buttons : null);
  let buttons = (rawButtons || DEFAULT_START_BUTTONS).map((btn) => ({ ...btn }));
  const showArButton = startCfg.showArButton !== false
    && arEnabled
    && arCfg.hideButtonOnStart !== true;
  const showContentButton = startCfg.showContentButton !== false && contentEnabled;
  if (!showArButton) buttons = buttons.filter((btn) => !isStartButtonFor(btn, 'ar'));
  if (!showContentButton) buttons = buttons.filter((btn) => !isStartButtonFor(btn, 'content'));
  startData.buttons = buttons;
  startData.hideArButton = !showArButton;
  startData.hideContentButton = !showContentButton;

  const startFlow = mergeFlow({
    'open:content': [{ screen: 'content' }],
    'open:ar': [{ screen: 'ar' }],
    'start:content': [{ screen: 'content' }],
    'start:ar': [{ screen: 'ar' }],
  }, startCfg.flow);

  const privacyRaw = startCfg.privacy && typeof startCfg.privacy === 'object'
    ? startCfg.privacy
    : {};
  const privacy = {
    enabled: privacyRaw.enabled !== false,
    text: typeof privacyRaw.text === 'string'
      ? privacyRaw.text
      : 'Оставаясь на сайте вы соглашаетесь с ',
    linkText: typeof privacyRaw.linkText === 'string'
      ? privacyRaw.linkText
      : 'политикой конфиденциальности',
    href: typeof privacyRaw.href === 'string' && privacyRaw.href
      ? privacyRaw.href
      : './privacy.html',
    dismissible: privacyRaw.dismissible !== false,
    dismissLabel: typeof privacyRaw.dismissLabel === 'string'
      ? privacyRaw.dismissLabel
      : 'Скрыть',
    storageKey: typeof privacyRaw.storageKey === 'string' && privacyRaw.storageKey
      ? privacyRaw.storageKey
      : 'ar_privacy_toast_dismissed',
  };

  const start = {
    template: startCfg.template === false ? null : (startCfg.template || 'start'),
    data: startData,
    flow: startFlow,
    actions: {
      ...(base.actions || {}),
      ...(startCfg.actions && typeof startCfg.actions === 'object' ? startCfg.actions : {}),
    },
    privacy,
  };

  // === Фоновая предзагрузка ===
  const rawPreload = rawScreens.preload;
  let preload;
  if (rawPreload === false) preload = { enabled: false };
  else if (rawPreload && typeof rawPreload === 'object') {
    preload = { enabled: rawPreload.enabled !== false, ...rawPreload };
  } else preload = { enabled: true };

  return {
    enabled: true,
    start,
    content,
    ar,
    preload,
  };
}
