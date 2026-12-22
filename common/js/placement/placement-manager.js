// ============================================================
// [FILE: common/js/placement/placement-manager.js]
// Размещение якорей: общий mode из APP_CONFIG.placement и
// индивидуальный placement у элементов content.
//
// Модель:
//   - корневой якорь (anchorRoot) — один на приложение, его ставит
//     первый сработавший триггер (auto / marker / tap) и удерживает
//     существующий LK+гомография трекер;
//   - дополнительные якоря элементов — дочерние группы anchorRoot
//     со смещением в его локальных координатах. Они следуют за корневым
//     якорем без отдельного OpenCV-трекинга;
//   - авто-триггеры элементов ждут только пока элемент вооружён (arm),
//     детекция метки запускается только при наличии ожидающего marker-
//     элемента, поэтому фоновой нагрузки на CPU не добавляется.
//
// Показ элемента с собственным placement откладывается до готовности
// его якоря (FlowRuntime вызывает onBeforeShow / onHide).
// ============================================================

import { cvToCss } from '../screen-mapping.js';

const SCREEN_ATTACHES = new Set(['screen', 'hud', 'fixed']);
const MARKER_OVERRIDE_KEYS = ['dictionary', 'id', 'confirmFrames', 'scanIntervalMs', 'minSize'];

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, n));
}

function requiresAnchor(item) {
  const cfg = item.config || {};
  if (item.type === 'model' || item.type === 'image' || item.type === 'effect') {
    return true;
  }
  if (item.type === 'html') {
    if (cfg.follow === false) return false;
    const raw = cfg.attach ?? cfg.layer ?? cfg.mount ?? 'anchor';
    return !SCREEN_ATTACHES.has(raw);
  }
  if (item.type === 'video') {
    const raw = cfg.attach ?? cfg.layer ?? cfg.mount ?? 'screen';
    return !SCREEN_ATTACHES.has(raw);
  }
  return false;
}

export class PlacementManager {
  constructor({
    appConfig = {},
    items = [],
    scene,
    tracker,
    video,
    container,
    cameraManager,
    emit,
    setStatus,
    showHint,
    trackGoal,
    showPlacedHint = true,
  }) {
    this.appConfig = appConfig || {};
    this.scene = scene;
    this.tracker = tracker;
    this.video = video;
    this.container = container;
    this.cameraManager = cameraManager;
    this.emit = typeof emit === 'function' ? emit : () => {};
    this.setStatus = typeof setStatus === 'function' ? setStatus : () => {};
    this.showHint = typeof showHint === 'function' ? showHint : () => {};
    this.trackGoal = typeof trackGoal === 'function' ? trackGoal : () => {};
    // В новом AR-сценарии подсказка «Наведите на метку» живёт до распознавания,
    // поэтому transient-хинт «Объект размещён…» после placed не показываем.
    this.showPlacedHint = showPlacedHint !== false;

    const placementCfg = this.appConfig.placement || {};
    this.mode = placementCfg.mode || 'tap';
    this.allowTapPlacement = this.mode === 'tap' || placementCfg.allowTap === true;
    this.autoPoint = placementCfg.autoPoint || { x: 0.5, y: 0.62 };
    this.autoRetryMs = placementCfg.retryMs ?? 500;
    this.markerDefaults = placementCfg.marker || {};

    // Элементы, которым нужен якорь на поверхности.
    this.items = new Map();
    for (const item of items) {
      if (!requiresAnchor(item)) continue;
      const id = String(item.id);
      this.items.set(id, {
        id,
        item,
        placement: item.placement || null,
        anchorId: item.placement ? id : null,
        autoShow: item.autoShow !== false,
      });
    }

    // Общий триггер из APP_CONFIG.placement работает, только если есть
    // элементы без собственного placement (обратная совместимость).
    const list = [...this.items.values()];
    this.globalActive = list.length === 0 || list.some((entry) => !entry.placement);

    this.armed = new Map();   // id элемента -> состояние триггера
    this.pending = new Map(); // id элемента -> отложенный show
    this._global = this._createTriggerState();
  }

  _createTriggerState() {
    return {
      lastTryAt: 0,
      autoFailReason: '',
      markerHits: 0,
      markerFailAt: 0,
    };
  }

  _markerConfigFor(entry) {
    const placement = entry.placement || {};
    const marker = { ...this.markerDefaults, ...(placement.marker || {}) };
    for (const key of MARKER_OVERRIDE_KEYS) {
      if (placement[key] !== undefined) marker[key] = placement[key];
    }
    return marker;
  }

  _detectMarker(markerCfg, cache) {
    const key = `${markerCfg.dictionary ?? ''}|${markerCfg.id ?? ''}|${markerCfg.minSize ?? 24}`;
    if (cache.has(key)) return cache.get(key);
    let marker = null;
    try {
      marker = this.tracker.detectMarker(markerCfg);
    } catch (e) {
      console.warn('[marker] ошибка детекции:', e);
    }
    cache.set(key, marker);
    return marker;
  }

  _logMarker(marker, css) {
    console.log(
      `[marker] найден id=${marker.id} size=${marker.size.toFixed(1)} ` +
      `center=(${marker.center.x.toFixed(1)}, ${marker.center.y.toFixed(1)}) -> css=(${css.x.toFixed(1)}, ${css.y.toFixed(1)})`
    );
  }

  _resolveSurfacePoint(cssX, cssY, w, h, allowFallback) {
    let hit = this.scene.screenPointOnSurface(cssX, cssY, w, h);
    if (hit) return { cssX, cssY, hit };

    if (!allowFallback) return null;

    for (const step of [0.06, 0.12, 0.2]) {
      const y = Math.min(h - 1, cssY + h * step);
      hit = this.scene.screenPointOnSurface(cssX, y, w, h);
      if (hit) return { cssX, cssY: y, hit };
    }
    return null;
  }

  // ---------- Общий триггер (старое поведение) ----------

  tryPlaceAt(cssX, cssY, source = 'tap', state = null) {
    const failState = state || this._global;
    if (!this.cameraManager.isRunning()) return false;

    if (!this.tracker.isCvReady()) {
      if (source !== 'auto') this.showHint('Модуль трекинга ещё загружается…', 2000);
      return false;
    }

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;

    // Точка должна проецироваться на плоскость поверхности
    const target = this._resolveSurfacePoint(cssX, cssY, w, h, source !== 'tap');
    if (!target) {
      if (source === 'tap') {
        this.showHint('Наведите камеру на поверхность (стол) в кадре', 2200);
      }
      return false;
    }

    if (target.cssY !== cssY) {
      console.log(
        `[${source}] точка (${cssX.toFixed(1)}, ${cssY.toFixed(1)}) выше горизонта, ` +
        `смещена на (${target.cssX.toFixed(1)}, ${target.cssY.toFixed(1)})`
      );
      cssX = target.cssX;
      cssY = target.cssY;
    }

    const res = this.tracker.placeAtCss(cssX, cssY, w, h);

    if (!res.ok) {
      if (source === 'auto') {
        // Авто-режим: без спама подсказками, только статус при смене причины
        if (res.reason !== failState.autoFailReason) {
          failState.autoFailReason = res.reason;
          if (res.reason === 'few-points') {
            this.setStatus('Ищу текстурированную поверхность…', 'warn');
          }
        }
        return false;
      }

      switch (res.reason) {
        case 'few-points':
          this.setStatus('Недостаточно характерных точек', 'warn');
          if (source === 'marker') {
            const now = performance.now();
            if (now - failState.markerFailAt > 1500) {
              failState.markerFailAt = now;
              this.showHint(
                'Метка найдена, но вокруг мало текстуры. Наведите камеру на более текстурированную поверхность',
                2800
              );
            }
          } else {
            this.showHint(
              'Наведите камеру на более текстурированную поверхность (стол с узором, крошки, предметы)',
              2800
            );
          }
          break;
        case 'cv-loading':
          this.showHint('Модуль трекинга ещё загружается…', 2000);
          break;
        case 'no-frame':
        case 'no-video':
          this.showHint('Кадр камеры ещё не готов', 1800);
          break;
        case 'outside':
          break;
        default:
          this.showHint('Не удалось разместить объект', 2000);
      }
      return false;
    }

    // Успешно: ставим якорь и сообщаем сценарию событие placed.
    // Что именно показать/запустить — решают правила flow.
    failState.autoFailReason = '';
    this.scene.placeAtCss(cssX, cssY, w, h);
    this._flushGlobalPending();
    this.emit('placed', {
      source,
      anchor: { x: res.anchor.x, y: res.anchor.y },
      css: { x: cssX, y: cssY },
      points: res.points,
    });

    this.setStatus('Отслеживание активно', 'ok');
    if (this.showPlacedHint) {
      const prefix = source === 'marker' ? 'Метка найдена. ' : '';
      this.showHint(
        `${prefix}Объект размещён. Точек: ${res.points}. Медленно двигайте камерой.`,
        3000
      );
    }
    this.trackGoal(
      source === 'marker'
        ? 'object_placed_marker'
        : source === 'auto'
          ? 'object_placed_auto'
          : 'object_placed'
    );
    console.log(
      `Размещено (${source}) в CV`, res.anchor.x.toFixed(1), res.anchor.y.toFixed(1),
      'точек:', res.points
    );
    return true;
  }

  _updateGlobal(now, markerCache) {
    if (this.tracker.placed) {
      this._global.markerHits = 0;
      return;
    }
    if (!this.cameraManager.isRunning()) return;

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;

    if (this.mode === 'auto') {
      if (now - this._global.lastTryAt < this.autoRetryMs) return;
      this._global.lastTryAt = now;
      if (!this.tracker.isCvReady() || !this.video.videoWidth) return;

      const ax = clamp01(this.autoPoint.x ?? 0.5);
      const ay = clamp01(this.autoPoint.y ?? 0.62);
      this.tryPlaceAt(w * ax, h * ay, 'auto', this._global);
      return;
    }

    if (this.mode === 'marker') {
      const mcfg = this.markerDefaults;
      const interval = mcfg.scanIntervalMs ?? 120;
      if (now - this._global.lastTryAt < interval) return;
      this._global.lastTryAt = now;
      if (!this.tracker.isCvReady() || !this.video.videoWidth) return;

      const marker = this._detectMarker(mcfg, markerCache);
      if (!marker) {
        this._global.markerHits = 0;
        return;
      }

      this._global.markerHits++;
      const need = Math.max(1, mcfg.confirmFrames ?? 2);
      if (this._global.markerHits < need) return;
      this._global.markerHits = 0;

      const css = cvToCss(
        marker.center.x,
        marker.center.y,
        this.tracker.cvWidth,
        this.tracker.cvHeight,
        w,
        h
      );
      this._logMarker(marker, css);
      // Метка — только триггер: дальше объект удерживает обычный трекер поверхности
      this.tryPlaceAt(css.x, css.y, 'marker', this._global);
    }
  }

  // ---------- Индивидуальный placement элементов ----------

  armInitial() {
    for (const entry of this.items.values()) {
      if (!entry.placement || !entry.autoShow) continue;
      this.arm(entry.id);
    }
  }

  arm(itemId) {
    const entry = this.items.get(String(itemId));
    if (!entry || !entry.placement) return false;
    if (this.scene.isAnchorReady(entry.anchorId)) return false;
    if (!this.armed.has(entry.id)) {
      this.armed.set(entry.id, this._createTriggerState());
    }
    return true;
  }

  _flushGlobalPending() {
    for (const [id, showFn] of [...this.pending.entries()]) {
      const entry = this.items.get(id);
      if (!entry || entry.placement) continue;
      this.pending.delete(id);
      try {
        showFn();
      } catch (err) {
        console.error(`[placement] ошибка отложенного показа "${id}":`, err);
      }
    }
  }

  /**
   * Вызывается FlowRuntime перед показом элемента.
   * true — показ отложен до готовности якоря (собственного или корневого).
   */
  onBeforeShow(record, ctx, showFn) {
    const entry = this.items.get(String(record.id));
    if (!entry) return false;

    if (entry.placement) {
      if (this.scene.isAnchorReady(entry.anchorId)) return false;
      this.pending.set(entry.id, showFn);
      this.arm(entry.id);
      return true;
    }

    // Общий (корневой) якорь: элемент без своего placement показываем
    // только после срабатывания общего триггера (auto/marker/tap).
    if (this.scene.isAnchorReady()) return false;
    this.pending.set(entry.id, showFn);
    return true;
  }

  onHide(record) {
    const id = String(record.id);
    this.pending.delete(id);
    const entry = this.items.get(id);
    if (!entry || !entry.placement) return;
    if (!this.scene.isAnchorReady(entry.anchorId)) {
      this.armed.delete(id);
    }
  }

  reset() {
    this.armed.clear();
    this.pending.clear();
    this._global = this._createTriggerState();
  }

  _finishItem(entry, info) {
    this.armed.delete(entry.id);
    console.log(`[placement] "${entry.id}" размещён (${info.source})`);
    const pending = this.pending.get(entry.id);
    this.pending.delete(entry.id);
    if (pending) {
      try {
        pending();
      } catch (err) {
        console.error(`[placement] ошибка отложенного показа "${entry.id}":`, err);
      }
    }
    this.emit(`placed:${entry.id}`, {
      itemId: entry.id,
      target: entry.id,
      source: info.source,
      css: info.css || null,
    });
  }

  _placeItemAnchorAt(entry, cssX, cssY, source, allowFallback) {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return false;

    const target = this._resolveSurfacePoint(cssX, cssY, w, h, allowFallback);
    if (!target) {
      if (source === 'tap') {
        this.showHint('Наведите камеру на поверхность (стол) в кадре', 2200);
      }
      return false;
    }

    if (target.cssY !== cssY) {
      console.log(
        `[${source}] точка (${cssX.toFixed(1)}, ${cssY.toFixed(1)}) выше горизонта, ` +
        `смещена на (${target.cssX.toFixed(1)}, ${target.cssY.toFixed(1)})`
      );
    }

    const ok = this.scene.placeAnchorAtCss(
      entry.anchorId,
      target.cssX,
      target.cssY,
      w,
      h
    );
    if (!ok) return false;

    this._finishItem(entry, {
      source,
      css: { x: target.cssX, y: target.cssY },
    });
    return true;
  }

  _updateItemAuto(entry, state, now) {
    const retry = entry.placement.retryMs ?? this.autoRetryMs;
    if (now - state.lastTryAt < retry) return;
    state.lastTryAt = now;
    if (!this.tracker.isCvReady() || !this.video.videoWidth) return;

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;

    const point = entry.placement.point || entry.placement.autoPoint || this.autoPoint;
    const cssX = w * clamp01(point.x ?? 0.5);
    const cssY = h * clamp01(point.y ?? 0.62);

    if (!this.scene.isAnchorReady()) {
      const ok = this.tryPlaceAt(cssX, cssY, 'auto', state);
      if (!ok) return;
      this.scene.placeAnchorAtOrigin(entry.anchorId);
      this._finishItem(entry, { source: 'auto', css: { x: cssX, y: cssY } });
    } else {
      this._placeItemAnchorAt(entry, cssX, cssY, 'auto', true);
    }
  }

  _updateItemMarker(entry, state, now, markerCache) {
    const mcfg = this._markerConfigFor(entry);
    const interval = mcfg.scanIntervalMs ?? 120;
    if (now - state.lastTryAt < interval) return;
    state.lastTryAt = now;
    if (!this.tracker.isCvReady() || !this.video.videoWidth) return;

    const marker = this._detectMarker(mcfg, markerCache);
    if (!marker) {
      state.markerHits = 0;
      return;
    }

    state.markerHits++;
    const need = Math.max(1, mcfg.confirmFrames ?? 2);
    if (state.markerHits < need) return;
    state.markerHits = 0;

    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;

    const css = cvToCss(
      marker.center.x,
      marker.center.y,
      this.tracker.cvWidth,
      this.tracker.cvHeight,
      w,
      h
    );
    this._logMarker(marker, css);

    if (!this.scene.isAnchorReady()) {
      const ok = this.tryPlaceAt(css.x, css.y, 'marker', state);
      if (!ok) return;
      this.scene.placeAnchorAtOrigin(entry.anchorId);
      this._finishItem(entry, { source: 'marker', css });
    } else {
      this._placeItemAnchorAt(entry, css.x, css.y, 'marker', true);
    }
  }

  /**
   * Каждый кадр: общий триггер (если активен) и триггеры вооружённых
   * элементов. Если вооружённых marker-элементов нет, детекция ArUco
   * не запускается.
   */
  update(now = performance.now()) {
    if (!this.cameraManager.isRunning()) return;
    const markerCache = new Map();

    if (this.globalActive) this._updateGlobal(now, markerCache);

    if (this.armed.size === 0) return;
    if (!this.tracker.isCvReady() || !this.video.videoWidth) return;
    if (!this.container.clientWidth || !this.container.clientHeight) return;

    for (const id of [...this.armed.keys()]) {
      const entry = this.items.get(id);
      if (!entry) {
        this.armed.delete(id);
        continue;
      }
      if (this.scene.isAnchorReady(entry.anchorId)) {
        this.armed.delete(id);
        continue;
      }
      const state = this.armed.get(id);
      const mode = entry.placement?.mode;
      if (mode === 'auto') {
        this._updateItemAuto(entry, state, now);
      } else if (mode === 'marker') {
        this._updateItemMarker(entry, state, now, markerCache);
      }
      // tap ждёт handleTap()
    }
  }

  /**
   * Тап по экрану (после проверки тапа по 3D-объектам).
   * Сначала размещает ожидающий элемент с placement.mode === 'tap'
   * (один тап — один элемент, по очереди), затем — общий tap-режим.
   */
  handleTap(cssX, cssY) {
    if (!this.cameraManager.isRunning()) return false;

    let tapEntry = null;
    for (const [id, state] of [...this.armed.entries()]) {
      const entry = this.items.get(id);
      if (!entry || !entry.placement) continue;
      if (this.scene.isAnchorReady(entry.anchorId)) {
        this.armed.delete(id);
        continue;
      }
      if (entry.placement.mode === 'tap') {
        tapEntry = entry;
        break;
      }
    }

    if (tapEntry) {
      if (!this.scene.isAnchorReady()) {
        const ok = this.tryPlaceAt(cssX, cssY, 'tap');
        if (ok) {
          this.scene.placeAnchorAtOrigin(tapEntry.anchorId);
          this._finishItem(tapEntry, { source: 'tap' });
        }
      } else {
        this._placeItemAnchorAt(tapEntry, cssX, cssY, 'tap', false);
      }
      return true;
    }

    if (!this.globalActive || !this.allowTapPlacement) return false;
    this.tryPlaceAt(cssX, cssY, 'tap');
    return true;
  }
}
