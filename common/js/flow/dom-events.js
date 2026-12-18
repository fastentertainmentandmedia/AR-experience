// ============================================================
// [FILE: common/js/flow/dom-events.js]
// Разбор DOM-событий внутри HTML-контента и отправка их в flow.
//
// Работает и в обычном DOM, и внутри Shadow DOM:
//   - ищет [data-ar-event] по composedPath (событие проходит границу shadow);
//   - владельца (data-item-id) ищет внутри того же дерева;
//   - для select/input/textarea по умолчанию слушает change, для остальных — click;
//   - data-ar-on="input" (или "click change input") позволяет слушать живой ввод,
//     например у <input type="range"> — событие уходит при каждом движении ползунка.
// ============================================================

const FORM_CONTROL_SELECTOR = 'select, input, textarea';

function getEventPath(event) {
  if (event && typeof event.composedPath === 'function') {
    const path = event.composedPath();
    if (Array.isArray(path) && path.length > 0) return path;
  }

  const path = [];
  let node = event?.target || null;
  while (node) {
    path.push(node);
    node = node.parentNode || node.host || null;
  }
  return path;
}

function parseEventList(value) {
  return String(value || '')
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function isElement(node) {
  return !!node && node.nodeType === 1 && typeof node.matches === 'function';
}

/**
 * Найти элемент с data-ar-event, который инициировал событие.
 * Возвращает { trigger, ownerId } или null.
 *
 * @param {Event} event
 * @param {Node|null} root — overlay или shadowRoot, внутри которого слушаем
 * @param {'click'|'change'|'input'} eventType
 */
export function findDomTrigger(event, root, eventType) {
  if (!event) return null;
  const path = getEventPath(event);

  let trigger = path.find((node) => isElement(node) && node.matches('[data-ar-event]')) || null;
  if (!trigger) {
    const target = event.target;
    if (target && typeof target.closest === 'function') {
      trigger = target.closest('[data-ar-event]');
    }
  }
  if (!trigger) return null;

  if (root) {
    const inPath = path.includes(root);
    const inRoot = typeof root.contains === 'function' && root.contains(trigger);
    if (!inPath && !inRoot) return null;
  }

  const isControl = typeof trigger.matches === 'function'
    && trigger.matches(FORM_CONTROL_SELECTOR);
  const customOn = trigger.dataset?.arOn;
  const allowed = customOn
    ? parseEventList(customOn)
    : [isControl ? 'change' : 'click'];
  if (eventType && !allowed.includes(eventType)) return null;

  let owner = trigger.closest?.('[data-item-id]') || null;
  if (!owner) {
    owner = path.find(
      (node) => isElement(node) && node.matches('[data-item-id]')
    ) || null;
  }

  return {
    trigger,
    ownerId: owner?.dataset?.itemId || null,
  };
}

/**
 * Превратить data-ar-* атрибуты триггера в событие flow и отправить его.
 * data-ar-event="select" data-ar-target="menu" → select:menu.
 * Для select/input/textarea в payload попадает актуальное value (и checked).
 */
export function emitDomTrigger(trigger, ownerId, event, emit) {
  if (!trigger || typeof emit !== 'function') return false;

  const rawType = trigger.dataset?.arEvent;
  if (!rawType) return false;

  const target = trigger.dataset.arTarget || ownerId || null;
  const payload = { itemId: ownerId, target };

  for (const [dataKey, dataValue] of Object.entries(trigger.dataset || {})) {
    if (!dataKey.startsWith('ar')) continue;
    if (dataKey === 'arEvent' || dataKey === 'arTarget' || dataKey === 'arOn') continue;
    const key = dataKey.slice(2);
    payload[key.charAt(0).toLowerCase() + key.slice(1)] = dataValue;
  }

  if (typeof trigger.matches === 'function' && trigger.matches(FORM_CONTROL_SELECTOR)) {
    payload.value = trigger.value;
    if (trigger.type === 'checkbox' || trigger.type === 'radio') {
      payload.checked = !!trigger.checked;
    }
    // Для range/number удобно иметь числовое значение: value остаётся строкой,
    // а valueNum появляется, если значение парсится как число.
    const num = Number(trigger.value);
    if (trigger.value !== '' && Number.isFinite(num)) payload.valueNum = num;
  }

  const eventName = rawType.includes(':')
    ? rawType
    : (target ? `${rawType}:${target}` : rawType);

  emit(eventName, payload);
  return true;
}
