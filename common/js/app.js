// ============================================================
// [FILE: common/js/app.js]
// Точка входа объединённого WebAR-приложения.
//
// Архитектура (как в AR-PROMO):
//   common/  — общая логика: камера, рендер, трекинг поверхности,
//              фильтры, фото, аналитика, интро-модалка.
//   custom/  — кастомизация под заказчика: config.js, тема,
//              HTML-контент, фильтры/анимации/оверлеи/модели.
//
// Поток: камера -> (тап) размещение объекта на поверхности ->
// LK+гомография удерживают якорь -> HTML-оверлей следует за якорем.
// ============================================================

import * as THREE from 'three';

import { APP_CONFIG } from '../../custom/js/config.js';
import { CameraManager } from './camera-manager.js';
import { ARScene } from './ar-scene.js';
import { SurfaceTracker } from './tracking/surface-tracker.js';
import { initCameraControls } from './camera-controls.js';
import { initIntroModal } from './intro-modal.js';
import { setCounterId, setClient, getClient, trackGoal } from './analytics.js';
import { normalizeScenarioConfig } from './flow/normalize-config.js';
import { FlowRuntime } from './flow/flow-runtime.js';
import { createModelAdapters } from './content/model-adapter.js';
import { createEffectAdapter } from './content/effect-adapter.js';
import { createHtmlAdapter } from './content/html-adapter.js';
import { createVideoAdapter } from './content/video-adapter.js';
import { createFilterManager, createFilterAdapter } from './content/filter-manager.js';
import { DebugOverlay } from './debug-overlay.js';
import { initPositionDebug } from './position-debug.js';
import { cvToCss } from './screen-mapping.js';

async function loadAppConfig() {
  try {
    const res = await fetch('./config.json', { cache: 'no-store' });
    return await res.json();
  } catch (e) {
    console.warn('[app] config.json не загружен', e);
    return {};
  }
}

function syncGoatCounterEndpoint(appCfg) {
  if (!appCfg.goatcounterUrl) return;

  const tag = document.querySelector('script[data-goatcounter]');
  const tagEndpoint = tag?.dataset.goatcounter;

  if (!tagEndpoint) {
    console.warn('[app] на теге count.js нет data-goatcounter — использую config.json');
    window.goatcounter = window.goatcounter || {};
    window.goatcounter.endpoint = appCfg.goatcounterUrl;
    return;
  }

  if (tagEndpoint !== appCfg.goatcounterUrl) {
    console.warn(
      '[app] endpoint GoatCounter рассинхронизирован:\n' +
      '  data-goatcounter: ' + tagEndpoint + '\n' +
      '  config.json:      ' + appCfg.goatcounterUrl
    );
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  // === Счётчики аналитики из config.json ===
  const appCfg = await loadAppConfig();
  if (appCfg.yandexMetrikaId) setCounterId(appCfg.yandexMetrikaId);
  syncGoatCounterEndpoint(appCfg);
  const client = getClient();
  if (client !== 'direct') setClient(client);

  if (APP_CONFIG.name) document.title = APP_CONFIG.name;

  // === DOM ===
  const container = document.getElementById('ar-container');
  const video = document.getElementById('ar-video');
  const glcanvas = document.getElementById('glcanvas');
  const cvcanvas = document.getElementById('cvcanvas');
  const debugcanvas = document.getElementById('debugcanvas');
  const overlay = document.getElementById('ar-overlay');
  const shutterBtn = document.getElementById('shutterBtn');
  const cameraSwitchBtn = document.getElementById('cameraSwitchBtn');
  const snapshotCanvas = document.getElementById('snapshotCanvas');
  const statusEl = document.getElementById('status');
  const hintEl = document.getElementById('hint');
  const toolsEl = document.getElementById('tools');
  const btnDebug = document.getElementById('btnDebug');
  const btnCopyDebug = document.getElementById('btnCopyDebug');

  // === Настройки триггера размещения ===
  const placementCfg = APP_CONFIG.placement || {};
  const placementMode = placementCfg.mode || 'tap';
  // В режиме tap размещение тапом работает всегда; allowTap влияет только
  // на auto/marker (по умолчанию там выключено).
  const allowTapPlacement =
    placementMode === 'tap' || placementCfg.allowTap === true;
  const markerCfg = placementCfg.marker || {};
  const autoPoint = placementCfg.autoPoint || { x: 0.5, y: 0.62 };
  const autoRetryMs = placementCfg.retryMs ?? 500;

  // === UI helpers ===
  let lastStatusText = '';
  let lastStatusClass = '';
  function setStatus(text, cls = '') {
    if (!statusEl) return;
    if (text === lastStatusText && cls === lastStatusClass) return;
    lastStatusText = text;
    lastStatusClass = cls;
    statusEl.textContent = text;
    statusEl.className = cls;
  }
  function showHint(text, ms = 2500) {
    if (!hintEl) return;
    hintEl.textContent = text;
    hintEl.classList.add('show');
    clearTimeout(showHint._t);
    showHint._t = setTimeout(() => hintEl.classList.remove('show'), ms);
  }

  // === Сцена (Three.js) ===
  const scene = new ARScene({
    canvas: glcanvas,
    container,
    shadow: APP_CONFIG.shadow || {},
  });

  // === Камера ===
  const cameraManager = new CameraManager(video, cvcanvas, {
    facingMode: APP_CONFIG.camera?.facingMode ?? 'environment',
    targetWidth: APP_CONFIG.camera?.cvWidth ?? 640,
    targetHeight: APP_CONFIG.camera?.cvHeight ?? 480,
  });

  // === Трекинг поверхности (Edge: LK + гомография + ORB relocalize) ===
  const tracker = new SurfaceTracker({
    video,
    cvCanvas: cvcanvas,
    callbacks: {
      onTracked: ({ affine, baseScale, relaxed }) => {
        scene.updatePerspective(affine, baseScale);
        if (relaxed) {
          setStatus('Отслеживание нестабильно', 'warn');
        } else {
          setStatus('Отслеживание активно', 'ok');
        }
      },
      onTrackingLost: () => {
        setStatus('Потеряно отслеживание', 'error');
        showHint(
          'Отслеживание потеряно. Верните камеру на поверхность — попробую найти объект.',
          3200
        );
      },
      onRelocalized: () => {
        setStatus('Отслеживание восстановлено', 'ok');
        showHint('Объект снова найден!', 2000);
      },
    },
  });

  // === Сценарий: элементы контента и правила взаимодействия ===
  // Конфиг заказчика нормализуется: старые секции (models/filter/overlay/
  // carousel/tap) превращаются в те же элементы и flow-правила.
  const scenario = normalizeScenarioConfig(APP_CONFIG);
  const runtime = new FlowRuntime({
    flow: scenario.flow,
    actions: scenario.actions,
    overlay,
  });
  runtime.services.scene = scene;
  runtime.services.tracker = tracker;
  runtime.services.cameraManager = cameraManager;
  runtime.services.container = container;
  runtime.services.overlay = overlay;
  runtime.services.appConfig = APP_CONFIG;
  window.__AR_FLOW__ = runtime;

  const contentServices = {
    appConfig: APP_CONFIG,
    scene,
    tracker,
    container,
    overlay,
    cameraManager,
    runtime,
  };
  const emitFlow = (eventName, payload) => runtime.emit(eventName, payload);

  // === Фон камеры и менеджер фильтров ===
  // Базовый пасс рисует видео камеры; фильтры — отдельные элементы content
  // типа 'filter', которые включает flow.
  const videoTexture = new THREE.VideoTexture(video);
  videoTexture.minFilter = THREE.LinearFilter;
  videoTexture.magFilter = THREE.LinearFilter;
  videoTexture.generateMipmaps = false;

  const filterManager = createFilterManager({
    scene: scene.scene,
    video,
    videoTexture,
    container,
  });
  Object.defineProperty(window, '__AR_CAMERA_FILTER__', {
    configurable: true,
    get: () => filterManager.getActive(),
  });

  function setupBackgroundRenderer() {
    filterManager.refreshAspects();
  }

  // === Адаптеры контента ===
  let models = [];
  let primaryOverlayEffect = null;

  // Шейдер-эффекты на поверхности
  for (const item of scenario.items.filter((it) => it.type === 'effect')) {
    try {
      const adapter = await createEffectAdapter({ item, scene });
      runtime.registerItem(adapter);
      if (!primaryOverlayEffect) primaryOverlayEffect = adapter.effect;
    } catch (err) {
      console.error(`[app] эффект "${item.id}" не подключён:`, err);
    }
  }
  Object.defineProperty(window, '__AR_OVERLAY_EFFECT__', {
    configurable: true,
    get: () => primaryOverlayEffect,
  });

  // Фильтры камеры
  for (const item of scenario.items.filter((it) => it.type === 'filter')) {
    try {
      const adapter = await createFilterAdapter({ item, filterManager });
      runtime.registerItem(adapter);
    } catch (err) {
      console.error(`[app] фильтр "${item.id}" не подключён:`, err);
    }
  }

  // HTML-контент (пакеты custom/assets/html/<name>/, старые модули, inline-разметка)
  for (const item of scenario.items.filter((it) => it.type === 'html')) {
    try {
      const adapter = await createHtmlAdapter({
        item,
        overlay,
        container,
        scene,
        services: contentServices,
        emit: emitFlow,
        trackGoal,
      });
      runtime.registerItem(adapter);
    } catch (err) {
      console.error(`[app] HTML-элемент "${item.id}" не подключён:`, err);
    }
  }

  // Видео
  for (const item of scenario.items.filter((it) => it.type === 'video')) {
    try {
      const adapter = await createVideoAdapter({
        item,
        overlay,
        container,
        scene,
        emit: emitFlow,
        hasTapHandler: (id) => runtime.hasHandler(`tap:${id}`),
      });
      runtime.registerItem(adapter);
    } catch (err) {
      console.error(`[app] видео "${item.id}" не подключено:`, err);
    }
  }

  // 3D-модели и изображения
  try {
    const modelItems = scenario.items.filter(
      (it) => it.type === 'model' || it.type === 'image'
    );
    const modelAdapters = await createModelAdapters({
      items: modelItems,
      scene,
      emit: emitFlow,
    });
    for (const adapter of modelAdapters) {
      runtime.registerItem(adapter);
      models.push(adapter.instance);
    }
  } catch (err) {
    console.error('[app] модели не загружены:', err);
  }
  window.__AR_MODELS__ = models;

  // === Панель position-debug (APP_CONFIG.positionDebug) ===
  if (APP_CONFIG.positionDebug === true) {
    try {
      window.__AR_POSITION_DEBUG__ = await initPositionDebug({ runtime });
    } catch (err) {
      console.error('[app] position-debug не запущен:', err);
    }
  }

  // Событие start: контент, который живёт вне размещения (например,
  // старый фильтр камеры), показывается сразу после регистрации адаптеров.
  if (runtime.hasHandler('start')) emitFlow('start', { source: 'init' });

  // === Тень/контент при сбросе размещения ===
  function resetPlacementVisuals() {
    scene.removeObject();
    runtime.reset();
    resetPlacementTrigger();
  }

  function getPlacementPrompt() {
    if (placementMode === 'auto') {
      return {
        status: 'Наведите камеру на поверхность…',
        hint: 'Наведите камеру на текстурированную поверхность — объект появится автоматически',
        short: 'Наведите камеру на поверхность',
      };
    }
    if (placementMode === 'marker') {
      return {
        status: 'Наведите камеру на метку',
        hint: 'Наведите камеру на ArUco-метку — объект появится автоматически',
        short: 'Наведите камеру на метку',
      };
    }
    return {
      status: 'Нажмите на поверхность, чтобы разместить объект',
      hint: 'Нажмите на поверхность в кадре, чтобы разместить объект',
      short: 'Нажмите на поверхность, чтобы разместить объект',
    };
  }

  // === Обработка переключения камеры ===
  async function handleCameraSwitched() {
    tracker.reset();
    resetPlacementVisuals();
    if (runtime.hasHandler('start')) emitFlow('start', { source: 'camera-switch' });
    filterManager.refreshAspects();
    const prompt = getPlacementPrompt();
    setStatus(prompt.status, 'warn');
    showHint(`Камера переключена. ${prompt.short}`, 2600);
    trackGoal('camera_switched');
  }

  const cameraControls = initCameraControls({
    cameraManager,
    renderer: scene.renderer,
    scene: scene.scene,
    camera: scene.camera,
    container,
    overlay,
    button: shutterBtn,
    switchButton: cameraSwitchBtn,
    snapshotCanvas,
    onCameraSwitched: handleCameraSwitched,
    onSnapshot: () => {
      trackGoal('photo_taken');
      showHint('Снимок готов: поделитесь или сохраните фото', 2200);
    },
    onHint: showHint,
    onError: (err) => {
      console.error('[app] camera controls error:', err);
      setStatus('Ошибка камеры', 'error');
    },
  });

  // === Размещение: тап / авто / метка ===
  // Состояние авто-размещения и поиска метки
  let lastTriggerAt = 0;
  let lastAutoFailReason = '';
  let lastMarkerFailHintAt = 0;
  let markerHits = 0;

  function resetPlacementTrigger() {
    lastTriggerAt = 0;
    lastAutoFailReason = '';
    lastMarkerFailHintAt = 0;
    markerHits = 0;
  }

  /**
   * Найти id элемента сценария по инстансу 3D-модели.
   */
  function getItemIdByInstance(instance) {
    if (!instance) return null;
    if (instance.id !== undefined && instance.id !== null) return String(instance.id);
    for (const record of runtime.items.values()) {
      if (record.adapter?.instance === instance) return record.id;
    }
    return instance.config?.id !== undefined && instance.config?.id !== null
      ? String(instance.config.id)
      : null;
  }

  /**
   * Совместимость со старым отладочным API: имитирует тап по 3D-объекту.
   * Теперь это просто событие tap:<id> для сценария.
   */
  function applyObjectTap(inst) {
    const id = getItemIdByInstance(inst);
    if (!id) {
      console.warn('[tap] не удалось определить id объекта');
      return false;
    }
    trackGoal('object_tap', { id });
    emitFlow(`tap:${id}`, { itemId: id, target: id, instance: inst });
    return true;
  }

  /**
   * Совместимость со старым отладочным API: управление HTML-каруселью
   * из старого формата конфига (next/prev/goTo/show/hide/toggle).
   */
  function applyContentAction(action) {
    const id = scenario.legacy?.carouselId;
    if (!id) {
      console.warn('[app] applyContentAction: HTML-карусель не подключена');
      return false;
    }
    if (typeof action === 'number' && Number.isFinite(action)) {
      runtime.executeActions([{ show: id }, { slide: [id, action] }]);
      return true;
    }
    switch (action) {
      case 'next':
      case 'prev':
        runtime.executeActions([{ show: id }, { command: [id, action] }]);
        return true;
      case 'show':
      case 'hide':
      case 'toggle':
        runtime.executeActions([{ [action]: id }]);
        return true;
      default:
        console.warn('[tap] неизвестное действие content:', action);
        return false;
    }
  }

  /**
   * Найти точку на плоскости поверхности.
   * Для auto/marker, если точка выше горизонта, пробуем сместиться ниже
   * по экрану: метка/авто-точка могут оказаться в верхней половине кадра,
   * а плоскость стола в сцене расположена ниже линии горизонта.
   */
  function resolveSurfacePoint(cssX, cssY, w, h, allowFallback) {
    let hit = scene.screenPointOnSurface(cssX, cssY, w, h);
    if (hit) return { cssX, cssY, hit };

    if (!allowFallback) return null;

    for (const step of [0.06, 0.12, 0.2]) {
      const y = Math.min(h - 1, cssY + h * step);
      hit = scene.screenPointOnSurface(cssX, y, w, h);
      if (hit) return { cssX, cssY: y, hit };
    }
    return null;
  }

  function tryPlaceAt(cssX, cssY, source = 'tap') {
    if (!cameraManager.isRunning()) return false;

    if (!tracker.isCvReady()) {
      if (source !== 'auto') showHint('Модуль трекинга ещё загружается…', 2000);
      return false;
    }

    const w = container.clientWidth;
    const h = container.clientHeight;

    // Точка должна проецироваться на плоскость поверхности
    const target = resolveSurfacePoint(cssX, cssY, w, h, source !== 'tap');
    if (!target) {
      if (source === 'tap') {
        showHint('Наведите камеру на поверхность (стол) в кадре', 2200);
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

    const res = tracker.placeAtCss(cssX, cssY, w, h);

    if (!res.ok) {
      if (source === 'auto') {
        // Авто-режим: без спама подсказками, только статус при смене причины
        if (res.reason !== lastAutoFailReason) {
          lastAutoFailReason = res.reason;
          if (res.reason === 'few-points') {
            setStatus('Ищу текстурированную поверхность…', 'warn');
          }
        }
        return false;
      }

      switch (res.reason) {
        case 'few-points':
          setStatus('Недостаточно характерных точек', 'warn');
          if (source === 'marker') {
            const now = performance.now();
            if (now - lastMarkerFailHintAt > 1500) {
              lastMarkerFailHintAt = now;
              showHint(
                'Метка найдена, но вокруг мало текстуры. Наведите камеру на более текстурированную поверхность',
                2800
              );
            }
          } else {
            showHint(
              'Наведите камеру на более текстурированную поверхность (стол с узором, крошки, предметы)',
              2800
            );
          }
          break;
        case 'cv-loading':
          showHint('Модуль трекинга ещё загружается…', 2000);
          break;
        case 'no-frame':
        case 'no-video':
          showHint('Кадр камеры ещё не готов', 1800);
          break;
        case 'outside':
          break;
        default:
          showHint('Не удалось разместить объект', 2000);
      }
      return false;
    }

    // Успешно: ставим якорь и сообщаем сценарию событие placed.
    // Что именно показать/запустить — решают правила flow.
    lastAutoFailReason = '';
    scene.placeAtCss(cssX, cssY, w, h);
    emitFlow('placed', {
      source,
      anchor: { x: res.anchor.x, y: res.anchor.y },
      css: { x: cssX, y: cssY },
      points: res.points,
    });

    setStatus('Отслеживание активно', 'ok');
    const prefix = source === 'marker' ? 'Метка найдена. ' : '';
    showHint(
      `${prefix}Объект размещён. Точек: ${res.points}. Медленно двигайте камерой.`,
      3000
    );
    trackGoal(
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

  // === Авто-размещение (placement.mode === 'auto') ===
  function updateAutoPlacement(now) {
    if (!cameraManager.isRunning() || tracker.placed) return;
    if (now - lastTriggerAt < autoRetryMs) return;
    lastTriggerAt = now;
    if (!tracker.isCvReady() || !video.videoWidth) return;

    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;

    const ax = clamp01(autoPoint.x ?? 0.5);
    const ay = clamp01(autoPoint.y ?? 0.62);
    tryPlaceAt(w * ax, h * ay, 'auto');
  }

  function clamp01(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0.5;
    return Math.max(0, Math.min(1, n));
  }

  // === Поиск ArUco-метки (placement.mode === 'marker') ===
  function updateMarkerPlacement(now) {
    if (!cameraManager.isRunning() || tracker.placed) {
      markerHits = 0;
      return;
    }
    const interval = markerCfg.scanIntervalMs ?? 120;
    if (now - lastTriggerAt < interval) return;
    lastTriggerAt = now;
    if (!tracker.isCvReady() || !video.videoWidth) return;

    let marker = null;
    try {
      marker = tracker.detectMarker(markerCfg);
    } catch (e) {
      console.warn('[marker] ошибка детекции:', e);
    }
    if (!marker) {
      markerHits = 0;
      return;
    }

    markerHits++;
    const need = Math.max(1, markerCfg.confirmFrames ?? 2);
    if (markerHits < need) return;
    markerHits = 0;

    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;

    const css = cvToCss(
      marker.center.x,
      marker.center.y,
      tracker.cvWidth,
      tracker.cvHeight,
      w,
      h
    );
    console.log(
      `[marker] найден id=${marker.id} size=${marker.size.toFixed(1)} ` +
      `center=(${marker.center.x.toFixed(1)}, ${marker.center.y.toFixed(1)}) -> css=(${css.x.toFixed(1)}, ${css.y.toFixed(1)})`
    );
    // Метка — только триггер: дальше объект удерживает обычный трекер поверхности
    tryPlaceAt(css.x, css.y, 'marker');
  }

  glcanvas.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const rect = container.getBoundingClientRect();
    const cssX = e.clientX - rect.left;
    const cssY = e.clientY - rect.top;
    const w = container.clientWidth;
    const h = container.clientHeight;

    // 1. Тап по виртуальному 3D-объекту — событие tap:<id> для сценария.
    //    Объект интерактивен, если для него есть правило tap:<id> (или wildcard).
    if (tracker.placed) {
      const picked = scene.pickObject(
        cssX,
        cssY,
        w,
        h,
        models,
        (inst) => {
          const id = getItemIdByInstance(inst);
          return !!id && runtime.hasHandler(`tap:${id}`);
        }
      );
      if (picked) {
        const id = getItemIdByInstance(picked.instance);
        if (id) {
          trackGoal('object_tap', { id });
          emitFlow(`tap:${id}`, {
            itemId: id,
            target: id,
            instance: picked.instance,
          });
        }
        return;
      }
    }

    // 2. Иначе — размещение на поверхности (если разрешено в этом режиме)
    if (!allowTapPlacement) return;
    tryPlaceAt(cssX, cssY, 'tap');
  });

  // === Debug-оверлей и копирование диагностики (из Edge) ===
  const debug = new DebugOverlay(debugcanvas);
  debug.resize();
  window.addEventListener('resize', () => {
    if (debug.visible) debug.resize();
  });

  if (toolsEl) {
    toolsEl.hidden = APP_CONFIG.debugTools === false;
  }

  btnDebug?.addEventListener('click', () => {
    debug.resize();
    const visible = debug.toggle();
    btnDebug.classList.toggle('active', visible);
  });

  btnCopyDebug?.addEventListener('click', async () => {
    debug.resize();
    const items = runtime.getSummary();
    const extra = [
      '--- App ---',
      `Filter active: ${filterManager.getActivePreset()}`,
      `Filters: ${
        items.filter((it) => it.type === 'filter').map((it) => `${it.id}(${it.visible ? 'on' : 'off'})`).join('; ') || 'none'
      }`,
      `Overlay effects: ${
        items.filter((it) => it.type === 'effect').map((it) => `${it.id}(${it.visible ? 'on' : 'off'})`).join('; ') || 'none'
      }`,
      `Content items: ${
        items.map((it) => `${it.id}:${it.type}(${it.visible ? 'on' : 'off'})`).join('; ') || 'none'
      }`,
      `Models: ${
        models.map(m => `${m.type}:${m.config.path} visible=${m.object.visible}`).join('; ') ||
        'none'
      }`,
      `Last flow events: ${
        runtime.eventLog.slice(-5).map((e) => `${e.event}${e.handled ? '' : ' (unhandled)'}`).join('; ') || 'none'
      }`,
      `Camera: ${JSON.stringify(cameraControls.getCameraState())}`,
    ].join('\n');
    const ok = await debug.copyToClipboard(extra);
    showHint(
      ok ? 'Диагностика скопирована в буфер' : 'Не удалось скопировать (нужен HTTPS или localhost)',
      2200
    );
  });

  // === Главный цикл рендера ===
  const clock = new THREE.Clock();
  let loopStarted = false;
  let fpsFrames = 0;
  let fpsTimer = 0;
  let fps = 0;

  function tick() {
    const delta = Math.min(clock.getDelta(), 0.1);

    fpsFrames++;
    fpsTimer += delta;
    if (fpsTimer >= 0.5) {
      fps = fpsFrames / fpsTimer;
      fpsFrames = 0;
      fpsTimer = 0;
    }

    // 0. Триггеры размещения без тапа (auto / marker)
    const now = performance.now();
    if (placementMode === 'auto') {
      updateAutoPlacement(now);
    } else if (placementMode === 'marker') {
      updateMarkerPlacement(now);
    }

    // 1. Трекинг поверхности
    tracker.processFrame();

    // 2. Якорь на плоскости по текущей CV-точке
    const anchor = tracker.getAnchor();
    if (tracker.placed && anchor) {
      scene.updateAnchorFromCv(anchor.x, anchor.y, tracker.cvWidth, tracker.cvHeight);
    }

    // 3. Фильтры, эффекты, анимации и DOM-контент
    filterManager.update(delta);
    runtime.update(delta);

    scene.updateTransform();
    scene.render();

    // 4. Диагностика
    const stats = { ...tracker.getDebugState(), fps };
    debug.update(stats);
    if (debug.visible) {
      const w = container.clientWidth;
      const h = container.clientHeight;
      const st = stats;
      debug.draw({
        stats,
        prevPoints: st.prevPoints,
        nextPoints: st.nextPoints,
        anchor: st.anchor,
        prevAnchor: st.prevAnchor,
        searchRadius: st.searchRadius,
        mapPoint: (cvX, cvY) => cvToCss(cvX, cvY, st.cvW, st.cvH, w, h),
      });
    }
  }

  // === Запуск камеры и цикла ===
  let startFlowCalled = false;
  let starting = false;

  async function startCameraFlow() {
    if (startFlowCalled || starting) return;
    starting = true;
    try {
      await cameraManager.start();
      await setupBackgroundRenderer();

      tracker.reset();
      resetPlacementTrigger();

      if (shutterBtn) shutterBtn.hidden = false;
      if (cameraSwitchBtn) cameraSwitchBtn.hidden = false;

      const prompt = getPlacementPrompt();
      setStatus(prompt.status, 'warn');
      showHint(prompt.hint, 3200);

      if (!loopStarted) {
        loopStarted = true;
        clock.start();
        scene.renderer.setAnimationLoop(tick);
      }
      startFlowCalled = true;
    } catch (e) {
      console.error('[app] camera start failed:', e);
      setStatus('Ошибка камеры', 'error');
      showHint(
        'Не удалось запустить камеру. Проверьте HTTPS и разрешение.',
        5000
      );
    } finally {
      starting = false;
    }
  }

  // === Интро-модалка с privacy.html ===
  const introCfg = { ...(APP_CONFIG.intro || {}) };
  if (placementMode === 'auto' && introCfg.autoText) {
    introCfg.text = introCfg.autoText;
  } else if (placementMode === 'marker' && introCfg.markerText) {
    introCfg.text = introCfg.markerText;
  }

  const introResult = initIntroModal({
    skip: APP_CONFIG.skipIntro === true,
    intro: introCfg,
    onClose: () => {
      trackGoal('intro_close');
      startCameraFlow();
    },
  });

  if (!introResult.shown) {
    startCameraFlow();
  }

  // === Публичные ссылки для отладки ===
  const legacyCarouselId = scenario.legacy?.carouselId || null;
  window.__AR_APP__ = {
    scene,
    tracker,
    cameraManager,
    cameraControls,
    debug,
    runtime,
    scenario,
    filterManager,
    tryPlaceAt,
    applyObjectTap,
    applyContentAction,
    updateAutoPlacement,
    updateMarkerPlacement,
    resetPlacementTrigger,
    get cameraFilter() { return filterManager.getActive(); },
    get overlayEffect() { return primaryOverlayEffect; },
    get models() { return models; },
    get contentApi() {
      return legacyCarouselId
        ? runtime.getItem(legacyCarouselId)?.adapter?.api || null
        : null;
    },
    get placementMode() { return placementMode; },
    get contentShown() {
      return legacyCarouselId ? runtime.isVisible(legacyCarouselId) : false;
    },
  };
});
