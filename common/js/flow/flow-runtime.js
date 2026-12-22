// ============================================================
// [FILE: common/js/flow/flow-runtime.js]
// Оркестратор контента: элементы, события и декларативные сценарии.
//
// Не знает, как устроен конкретный контент: адаптеры регистрируют
// элементы с id, а flow описывает, что показывать/скрывать/запускать
// в ответ на события (placed, tap:<id>, select:<id>, finish:<id> и т.д.).
// ============================================================

import { emitDomTrigger, findDomTrigger } from './dom-events.js';

const RULE_KEYS = new Set(['when', 'do']);

function isRule(step) {
  return !!step
    && typeof step === 'object'
    && !Array.isArray(step)
    && (Object.prototype.hasOwnProperty.call(step, 'do')
      || Object.prototype.hasOwnProperty.call(step, 'when'));
}

function compareValue(actual, expected) {
  if (Array.isArray(expected)) {
    return expected.some((value) => compareValue(actual, value));
  }
  if (
    actual && expected
    && typeof actual === 'object' && typeof expected === 'object'
  ) {
    if (Array.isArray(actual) !== Array.isArray(expected)) return false;
    const aKeys = Object.keys(actual);
    const eKeys = Object.keys(expected);
    if (aKeys.length !== eKeys.length) return false;
    return eKeys.every((key) => compareValue(actual[key], expected[key]));
  }
  return actual === expected;
}

function matchEventPattern(pattern, eventName) {
  if (pattern === eventName) return true;
  if (pattern === '*') return true;
  if (pattern.endsWith('*')) {
    return eventName.startsWith(pattern.slice(0, -1));
  }
  return false;
}

function parseTargets(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value.map(String);
  return [String(value)];
}

function parseAnimateAction(value) {
  if (typeof value === 'string') return { target: value, name: '' };
  if (Array.isArray(value)) {
    return {
      target: value[0] !== undefined && value[0] !== null ? String(value[0]) : null,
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

function parseCommandAction(value) {
  if (Array.isArray(value)) {
    return {
      target: value[0] !== undefined ? String(value[0]) : null,
      name: value[1] !== undefined ? String(value[1]) : null,
      payload: value[2],
    };
  }
  if (value && typeof value === 'object') {
    const target = value.target ?? value.id ?? value.item;
    const name = value.name ?? value.command;
    return {
      target: target !== undefined && target !== null ? String(target) : null,
      name: name !== undefined && name !== null ? String(name) : null,
      payload: value.payload ?? value.value,
    };
  }
  return { target: null, name: null, payload: undefined };
}

function parseCallAction(value) {
  if (typeof value === 'string') return { name: value, payload: undefined };
  if (Array.isArray(value)) {
    return {
      name: value[0] !== undefined ? String(value[0]) : null,
      payload: value[1],
    };
  }
  if (value && typeof value === 'object') {
    const name = value.name ?? value.action;
    return {
      name: name !== undefined && name !== null ? String(name) : null,
      payload: value.payload ?? value.data,
    };
  }
  return { name: null, payload: undefined };
}

export class FlowRuntime {
  constructor({
    flow = {},
    actions = {},
    overlay = null,
    eventRoot = null,
    services = {},
    onLog = null,
  } = {}) {
    this.flow = flow || {};
    this.overlay = overlay;
    // Корень DOM-событий (data-ar-event). Для AR-сценария это overlay,
    // для стартового/контентного экрана — сам экран (overlay при этом null,
    // чтобы _syncOverlay не прятал экран).
    this.eventRoot = eventRoot || overlay;
    this.services = services || {};
    this.onLog = onLog;
    this.items = new Map();
    this.customActions = new Map();
    this.eventLog = [];
    this._queue = Promise.resolve();
    this._pending = 0;

    for (const [name, handler] of Object.entries(actions || {})) {
      if (typeof handler === 'function') this.registerAction(name, handler);
    }

    this._onOverlayClick = (event) => this._handleOverlayEvent(event, 'click');
    this._onOverlayChange = (event) => this._handleOverlayEvent(event, 'change');
    this._onOverlayInput = (event) => this._handleOverlayEvent(event, 'input');
    this.eventRoot?.addEventListener('click', this._onOverlayClick);
    this.eventRoot?.addEventListener('change', this._onOverlayChange);
    this.eventRoot?.addEventListener('input', this._onOverlayInput);
  }

  // === Регистрация элементов и расширений ===

  registerAction(name, handler) {
    if (typeof handler !== 'function') return false;
    this.customActions.set(String(name), handler);
    return true;
  }

  registerItem(adapter) {
    if (!adapter || adapter.id === undefined || adapter.id === null) {
      console.warn('[flow] адаптер без id не зарегистрирован');
      return null;
    }
    const id = String(adapter.id);
    if (this.items.has(id)) {
      console.warn(`[flow] элемент с id "${id}" уже зарегистрирован — заменяю`);
    }
    const record = {
      id,
      type: adapter.type || 'unknown',
      config: adapter.config || {},
      adapter,
      visible: false,
      inOverlay: adapter.inOverlay === true,
      updateFailed: false,
    };
    this.items.set(id, record);
    this._syncOverlay();
    return record;
  }

  getItem(id) {
    return this.items.get(String(id)) || null;
  }

  hasItem(id) {
    return this.items.has(String(id));
  }

  getAdapter(id) {
    return this.getItem(id)?.adapter || null;
  }

  findAdapter(predicate) {
    for (const record of this.items.values()) {
      if (predicate(record.adapter, record)) return record.adapter;
    }
    return null;
  }

  getSummary() {
    return [...this.items.values()].map((record) => ({
      id: record.id,
      type: record.type,
      visible: record.visible,
    }));
  }

  hasVisibleOverlay() {
    for (const record of this.items.values()) {
      if (record.inOverlay && record.visible) return true;
    }
    return false;
  }

  isVisible(id) {
    return this.getItem(id)?.visible === true;
  }

  // === События ===

  _enqueue(runner, { immediate = false } = {}) {
    const canRunNow = immediate === true && this._pending === 0;
    this._pending += 1;
    let task;
    if (canRunNow) {
      // Запускаем обработку синхронно (до первого await): так действие
      // screen → enterAr успевает вызвать getUserMedia прямо в стеке
      // обработчика клика (важно для пользовательского жеста в Safari).
      try {
        task = Promise.resolve(runner());
      } catch (err) {
        task = Promise.reject(err);
      }
    } else {
      task = this._queue.then(() => runner());
    }
    task = task.catch((err) => {
      console.error('[flow] событие/действие не обработано:', err);
    });
    this._queue = task.then(() => {
      this._pending = Math.max(0, this._pending - 1);
    });
    return task;
  }

  emit(eventName, payload = {}) {
    const name = String(eventName);
    const data = payload && typeof payload === 'object' ? payload : { value: payload };
    return this._enqueue(() => this._processEvent(name, data), { immediate: true });
  }

  /** Выполнить действия напрямую (для отладочных API и custom-кода). */
  executeActions(actions, { eventName = 'manual', payload = {} } = {}) {
    const steps = Array.isArray(actions) ? actions : [actions];
    const ctx = { eventName, payload };
    return this._enqueue(async () => {
      for (const step of steps) {
        try {
          await this._executeStep(step, ctx);
        } catch (err) {
          console.error(`[flow] ошибка действия "${eventName}":`, err);
        }
      }
    });
  }

  /** Скрыть все элементы и сбросить состояние. */
  reset() {
    const ctx = { eventName: 'reset', payload: {} };
    return this._enqueue(async () => {
      for (const record of this.items.values()) {
        if (!record.visible) continue;
        record.visible = false;
        this.services?.placement?.onHide?.(record);
        try {
          await record.adapter.hide?.(ctx);
        } catch (err) {
          console.error(`[flow] не удалось скрыть "${record.id}":`, err);
        }
      }
      this._syncOverlay();
    });
  }

  hasHandler(eventName) {
    const name = String(eventName);
    return Object.keys(this.flow).some((pattern) => matchEventPattern(pattern, name));
  }

  async _processEvent(eventName, payload) {
    const matched = [];
    for (const [pattern, steps] of Object.entries(this.flow)) {
      if (!matchEventPattern(pattern, eventName)) continue;
      matched.push({
        pattern,
        steps,
        exact: pattern === eventName,
      });
    }
    // Точные правила выполняются раньше wildcard-правил.
    matched.sort((a, b) => Number(b.exact) - Number(a.exact));

    const ctx = { eventName, payload, patterns: matched.map((m) => m.pattern) };
    this._logEvent(eventName, payload, ctx.patterns);

    for (const { steps } of matched) {
      const list = Array.isArray(steps) ? steps : [steps];
      for (const step of list) {
        try {
          await this._executeStep(step, ctx);
        } catch (err) {
          console.error(
            `[flow] ошибка в сценарии "${eventName}" (${ctx.patterns.join(', ')}):`,
            err
          );
        }
      }
    }
  }

  _logEvent(eventName, payload, patterns) {
    const entry = {
      at: Date.now(),
      event: eventName,
      payload,
      handled: patterns.length > 0,
      patterns,
    };
    this.eventLog.push(entry);
    if (this.eventLog.length > 60) this.eventLog.shift();
    this.onLog?.(entry);
  }

  // === Условия и шаги ===

  _matchesCondition(condition, ctx) {
    if (condition === undefined || condition === null) return true;
    if (typeof condition === 'boolean') return condition;
    if (Array.isArray(condition)) {
      return condition.every((c) => this._matchesCondition(c, ctx));
    }
    if (typeof condition !== 'object') {
      return compareValue(ctx.payload?.value, condition);
    }

    for (const [key, expected] of Object.entries(condition)) {
      if (key === 'all') {
        if (!this._matchesCondition(expected, ctx)) return false;
        continue;
      }
      if (key === 'any') {
        const list = Array.isArray(expected) ? expected : [expected];
        if (!list.some((c) => this._matchesCondition(c, ctx))) return false;
        continue;
      }
      if (key === 'not') {
        if (this._matchesCondition(expected, ctx)) return false;
        continue;
      }
      if (key === 'isVisible') {
        const ids = Array.isArray(expected) ? expected : [expected];
        if (!ids.every((id) => this.isVisible(id))) return false;
        continue;
      }
      if (key === 'isHidden') {
        const ids = Array.isArray(expected) ? expected : [expected];
        if (ids.some((id) => this.isVisible(id))) return false;
        continue;
      }
      if (!compareValue(ctx.payload?.[key], expected)) return false;
    }
    return true;
  }

  async _executeRule(rule, ctx) {
    if (!this._matchesCondition(rule.when, ctx)) return false;
    const body = rule.do;
    const steps = Array.isArray(body) ? body : [body];
    let ok = true;
    for (const step of steps) {
      const res = await this._executeStep(step, ctx);
      ok = res !== false && ok;
    }
    return ok;
  }

  async _executeStep(step, ctx) {
    if (step === undefined || step === null) return true;
    if (Array.isArray(step)) {
      let ok = true;
      for (const nested of step) {
        const res = await this._executeStep(nested, ctx);
        ok = res !== false && ok;
      }
      return ok;
    }
    if (typeof step !== 'object') {
      console.warn('[flow] шаг сценария должен быть объектом или массивом:', step);
      return false;
    }
    if (isRule(step)) return this._executeRule(step, ctx);
    return this._executeAction(step, ctx);
  }

  async _executeAction(action, ctx) {
    if (!action || typeof action !== 'object' || Array.isArray(action)) {
      return this._executeStep(action, ctx);
    }
    if (isRule(action)) return this._executeRule(action, ctx);

    let ok = true;
    for (const [key, value] of Object.entries(action)) {
      if (RULE_KEYS.has(key)) continue;
      const res = await this._executeNamedAction(key, value, ctx);
      ok = res !== false && ok;
    }
    return ok;
  }

  async _executeNamedAction(key, value, ctx) {
    switch (key) {
      case 'show':
        for (const id of parseTargets(value)) {
          const res = await this._showItem(id, ctx);
          if (!res) return false;
        }
        return true;

      case 'hide':
        for (const id of parseTargets(value)) {
          const res = await this._hideItem(id, ctx);
          if (!res) return false;
        }
        return true;

      case 'toggle':
        for (const id of parseTargets(value)) {
          const res = await this._toggleItem(id, ctx);
          if (!res) return false;
        }
        return true;

      case 'animate': {
        const { target, name } = parseAnimateAction(value);
        if (!target) {
          console.warn('[flow] animate: не указан id элемента');
          return false;
        }
        const record = this.getItem(target);
        if (!record) {
          console.warn(`[flow] animate: элемент "${target}" не найден`);
          return false;
        }
        if (typeof record.adapter.animate !== 'function') {
          console.warn(`[flow] animate: элемент "${target}" (${record.type}) не поддерживает анимацию`);
          return false;
        }
        const res = await record.adapter.animate(name, ctx);
        if (res === false && name) {
          console.warn(`[flow] animate: анимация "${name}" не найдена у "${target}"`);
        }
        return res !== false;
      }

      case 'command': {
        const { target, name, payload } = parseCommandAction(value);
        if (!target || !name) {
          console.warn('[flow] command: ожидается [id, команда, payload?]');
          return false;
        }
        const record = this.getItem(target);
        if (!record) {
          console.warn(`[flow] command: элемент "${target}" не найден`);
          return false;
        }
        if (typeof record.adapter.command !== 'function') {
          console.warn(`[flow] command: элемент "${target}" не поддерживает команды`);
          return false;
        }
        const res = await record.adapter.command(name, payload, ctx);
        return res !== false;
      }

      case 'next':
      case 'prev': {
        const [target] = parseTargets(value);
        if (!target) return false;
        return this._executeNamedAction(
          'command',
          [target, key],
          ctx
        );
      }

      case 'slide': {
        let target;
        let index;
        if (Array.isArray(value)) {
          target = value[0] !== undefined ? String(value[0]) : null;
          index = value[1];
        } else if (value && typeof value === 'object') {
          target = value.target ?? value.id ?? value.item;
          index = value.index ?? value.to ?? value.value;
        }
        if (!target) {
          console.warn('[flow] slide: ожидается [id, номер_слайда]');
          return false;
        }
        return this._executeNamedAction(
          'command',
          [String(target), 'goTo', Number(index) || 0],
          ctx
        );
      }

      case 'filter': {
        const filterValue = value;
        if (filterValue === null || filterValue === false || filterValue === 'none') {
          for (const record of this.items.values()) {
            if (record.type === 'filter' && record.visible) {
              await this._hideItem(record.id, ctx);
            }
          }
          return true;
        }
        if (typeof filterValue !== 'string') {
          console.warn('[flow] filter: ожидается id/preset фильтра или "none"');
          return false;
        }
        let target = null;
        for (const record of this.items.values()) {
          if (record.type !== 'filter') continue;
          if (record.id === filterValue || record.config?.preset === filterValue) {
            target = record.id;
            break;
          }
        }
        if (!target) {
          console.warn(`[flow] filter: фильтр "${filterValue}" не найден`);
          return false;
        }
        return this._showItem(target, ctx);
      }

      case 'delay': {
        const ms = Number(value);
        if (Number.isFinite(ms) && ms > 0) {
          await new Promise((resolve) => setTimeout(resolve, ms));
        }
        return true;
      }

      case 'emit': {
        let eventName;
        let data;
        if (Array.isArray(value)) {
          eventName = value[0];
          data = value[1] && typeof value[1] === 'object' ? value[1] : {};
        } else if (typeof value === 'string') {
          eventName = value;
          data = { ...ctx.payload };
        } else {
          console.warn('[flow] emit: ожидается имя события или [имя, payload]');
          return false;
        }
        if (!eventName) return false;
        // Не await: событие встанет в очередь после текущего.
        this.emit(String(eventName), data);
        return true;
      }

      case 'call': {
        const { name, payload } = parseCallAction(value);
        const handler = name ? this.customActions.get(name) : null;
        if (!handler) {
          console.warn(`[flow] call: custom-действие "${name}" не найдено`);
          return false;
        }
        await handler({
          runtime: this,
          services: this.services,
          event: ctx.eventName,
          eventPayload: ctx.payload,
          payload,
          action: value,
        });
        return true;
      }

      case 'screen': {
        let target;
        if (Array.isArray(value)) target = value[0];
        else if (value && typeof value === 'object') {
          target = value.name ?? value.screen ?? value.target ?? value.id;
        } else target = value;
        target = target === undefined || target === null ? '' : String(target);
        if (!target) {
          console.warn('[flow] screen: не указан экран (start | content | ar)');
          return false;
        }
        const handler = this.services?.screens?.go || this.services?.onScreen;
        if (typeof handler !== 'function') {
          console.warn(`[flow] screen: переход на "${target}" недоступен (нет screen-контроллера)`);
          return false;
        }
        const res = await handler.call(this.services.screens || null, target, ctx);
        return res !== false;
      }

      case 'sequence':
        return this._executeStep(value, ctx);

      case 'parallel': {
        const steps = Array.isArray(value) ? value : [value];
        const results = await Promise.all(
          steps.map((step) => this._executeStep(step, ctx))
        );
        return results.every((res) => res !== false);
      }

      default:
        console.warn(`[flow] неизвестное действие: "${key}"`);
        return false;
    }
  }

  // === Управление видимостью элементов ===

  async _showItem(id, ctx) {
    const record = this.getItem(id);
    if (!record) {
      console.warn(`[flow] show: элемент "${id}" не найден`);
      return false;
    }
    if (record.visible) return true;

    if (record.type === 'filter') {
      for (const other of this.items.values()) {
        if (other.type === 'filter' && other !== record && other.visible) {
          await this._hideItem(other.id, ctx);
        }
      }
    }

    record.visible = true;
    this._syncOverlay();

    // Элемент с собственным placement: если его якорь ещё не готов,
    // менеджер размещения откладывает фактический show до появления якоря.
    const placement = this.services?.placement;
    if (placement && typeof placement.onBeforeShow === 'function') {
      const deferred = placement.onBeforeShow(record, ctx, () => {
        if (!record.visible) return;
        this._applyShow(record, ctx);
      });
      if (deferred) return true;
    }

    return this._applyShow(record, ctx);
  }

  async _applyShow(record, ctx) {
    try {
      await record.adapter.show?.(ctx);
      return true;
    } catch (err) {
      record.visible = false;
      this._syncOverlay();
      console.error(`[flow] не удалось показать "${record.id}":`, err);
      return false;
    }
  }

  async _hideItem(id, ctx) {
    const record = this.getItem(id);
    if (!record) {
      console.warn(`[flow] hide: элемент "${id}" не найден`);
      return false;
    }
    if (!record.visible) return true;

    record.visible = false;
    this.services?.placement?.onHide?.(record);
    try {
      await record.adapter.hide?.(ctx);
    } catch (err) {
      console.error(`[flow] не удалось скрыть "${id}":`, err);
    }
    this._syncOverlay();
    return true;
  }

  async _toggleItem(id, ctx) {
    const record = this.getItem(id);
    if (!record) {
      console.warn(`[flow] toggle: элемент "${id}" не найден`);
      return false;
    }
    return record.visible ? this._hideItem(id, ctx) : this._showItem(id, ctx);
  }

  _syncOverlay() {
    if (!this.overlay) return;
    this.overlay.hidden = !this.hasVisibleOverlay();
  }

  // === DOM-события элементов (data-ar-event) ===

  _handleOverlayEvent(event, type = 'click') {
    const found = findDomTrigger(event, this.eventRoot, type);
    if (!found) return;
    emitDomTrigger(found.trigger, found.ownerId, event, (name, payload) => {
      this.emit(name, payload);
    });
  }

  // === Покадровое обновление ===

  update(delta) {
    for (const record of this.items.values()) {
      if (record.updateFailed) continue;
      try {
        record.adapter.update?.(delta);
      } catch (err) {
        record.updateFailed = true;
        console.error(`[flow] ошибка update элемента "${record.id}":`, err);
      }
    }
  }

  dispose() {
    this.eventRoot?.removeEventListener('click', this._onOverlayClick);
    this.eventRoot?.removeEventListener('change', this._onOverlayChange);
    this.eventRoot?.removeEventListener('input', this._onOverlayInput);
    for (const record of this.items.values()) {
      try {
        record.adapter.dispose?.();
      } catch (err) {
        console.error(`[flow] ошибка dispose элемента "${record.id}":`, err);
      }
    }
    this.items.clear();
  }
}
