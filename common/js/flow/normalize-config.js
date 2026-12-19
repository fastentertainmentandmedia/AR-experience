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
