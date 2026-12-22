// ============================================================
// [FILE: common/js/app.js]
// Точка входа объединённого WebAR-приложения.
//
// Архитектура (как в AR-PROMO):
//   common/  — общая логика: камера, рендер, трекинг поверхности,
//              фильтры, аналитика, интро-модалка.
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
import { loadOpenCV } from './opencv-loader.js';
import { initIntroModal } from './intro-modal.js';
import { initLoadingScreen } from './loading-screen.js';
import { setCounterId, setClient, getClient, trackGoal } from './analytics.js';
import { normalizeScenarioConfig } from './flow/normalize-config.js';
import { FlowRuntime } from './flow/flow-runtime.js';
import { createModelAdapters } from './content/model-adapter.js';
import { createEffectAdapter } from './content/effect-adapter.js';
import { createHtmlAdapter } from './content/html-adapter.js';
import { createFilterManager, createFilterAdapter } from './content/filter-manager.js';
import { PlacementManager } from './placement/placement-manager.js';
import { DebugOverlay } from './debug-overlay.js';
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
  window.__arBootStarted = true;

  // === Экран загрузки: показывается до интро-модалки ===
  const loadingScreen = initLoadingScreen({ config: APP_CONFIG.loading });

  // === Счётчики аналитики из config.json (не блокируют загрузку) ===
  loadAppConfig().then((appCfg) => {
    if (appCfg.yandexMetrikaId) setCounterId(appCfg.yandexMetrikaId);
    syncGoatCounterEndpoint(appCfg);
    const client = getClient();
    if (client !== 'direct') setClient(client);
  });

  // === OpenCV уже стартовал в <head> (параллельно Three.js) ===
  // loadOpenCV() мемоизирован: здесь просто ждём тот же Promise.
  const openCvPromise = loadOpenCV().catch((err) => {
    console.warn('[app] OpenCV не загружен:', err);
  });

  if (APP_CONFIG.name) document.title = APP_CONFIG.name;

  // === DOM ===
  const container = document.getElementById('ar-container');
  const video = document.getElementById('ar-video');
  const glcanvas = document.getElementById('glcanvas');
  const cvcanvas = document.getElementById('cvcanvas');
  const debugcanvas = document.getElementById('debugcanvas');
  const overlay = document.getElementById('ar-overlay');
  const statusEl = document.getElementById('status');
  const hintEl = document.getElementById('hint');
  const toolsEl = document.getElementById('tools');
  const btnDebug = document.getElementById('btnDebug');
  const btnCopyDebug = document.getElementById('btnCopyDebug');

  // === Настройки триггера размещения ===
  const placementCfg = APP_CONFIG.placement || {};
  const placementMode = placementCfg.mode || 'tap';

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

  // === Камера (всегда основная/задняя, без выбора и переключения) ===
  const cameraManager = new CameraManager(video, cvcanvas, {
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

  // === Размещение якорей (общий placement + индивидуальный у элементов) ===
  const placementManager = new PlacementManager({
    appConfig: APP_CONFIG,
    items: scenario.items,
    scene,
    tracker,
    video,
    container,
    cameraManager,
    emit: emitFlow,
    setStatus,
    showHint,
    trackGoal,
  });
  runtime.services.placement = placementManager;
  window.__AR_PLACEMENT__ = placementManager;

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

  // 3D-модели/изображения стартуют сразу, параллельно эффектам, HTML и
  // фильтрам: тяжёлые .glb качаются одновременно, а регистрация ниже идёт
  // в прежнем порядке (effect -> filter -> html -> video -> model).
  // Промис сразу оборачиваем в settled-результат, чтобы ошибка не стала
  // unhandled rejection до момента await.
  const modelItems = scenario.items.filter(
    (it) => it.type === 'model' || it.type === 'image'
  );
  const modelAdaptersPromise = createModelAdapters({
    items: modelItems,
    scene,
    emit: emitFlow,
  }).then(
    (adapters) => ({ adapters }),
    (err) => ({ err })
  );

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

  // Видео: адаптер подключается динамически, только если в сценарии есть
  // видео (не тянем ~27 КБ модулей шейдера/анимации на старте без нужды).
  // Загрузка первых кадров — в фоне (best-effort), интро не блокирует.
  const videoItems = scenario.items.filter((it) => it.type === 'video');
  if (videoItems.length > 0) {
    let createVideoAdapter = null;
    try {
      ({ createVideoAdapter } = await import('./content/video-adapter.js'));
    } catch (err) {
      console.error('[app] видео-адаптер не загружен:', err);
    }
    if (createVideoAdapter) {
      for (const item of videoItems) {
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

          // Явный preload: 'none'/'metadata' уважаем; по умолчанию (или 'auto')
          // догружаем первые кадры в фоне, чтобы show() не ждал сеть.
          const videoEl = adapter.video;
          if (
            videoEl?.src &&
            item.config?.preload !== 'none' &&
            item.config?.preload !== 'metadata'
          ) {
            videoEl.preload = 'auto';
            if (videoEl.readyState === 0) {
              try {
                videoEl.load();
              } catch {
                /* noop */
              }
            }
          }
        } catch (err) {
          console.error(`[app] видео "${item.id}" не подключено:`, err);
        }
      }
    }
  }

  // 3D-модели и изображения (загрузка стартовала параллельно с остальным)
  const modelResult = await modelAdaptersPromise;
  if (modelResult.err) {
    console.error('[app] модели не загружены:', modelResult.err);
  } else {
    for (const adapter of modelResult.adapters || []) {
      runtime.registerItem(adapter);
      models.push(adapter.instance);
    }
  }
  window.__AR_MODELS__ = models;

  // === Панель position-debug (APP_CONFIG.positionDebug) ===
  // Модуль грузится динамически: при выключенном флаге не попадает
  // в стартовый граф (~28 КБ).
  if (APP_CONFIG.positionDebug === true) {
    try {
      const { initPositionDebug } = await import('./position-debug.js');
      window.__AR_POSITION_DEBUG__ = await initPositionDebug({ runtime });
    } catch (err) {
      console.error('[app] position-debug не запущен:', err);
    }
  }

  // Событие start: контент, который живёт вне размещения (например,
  // старый фильтр камеры), показывается сразу после регистрации адаптеров.
  if (runtime.hasHandler('start')) emitFlow('start', { source: 'init' });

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

    // 2. Иначе — размещение на поверхности: ожидающий элемент с
    //    placement.mode === 'tap' или общий tap-режим из конфига.
    placementManager.handleTap(cssX, cssY);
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
      `Camera: ${JSON.stringify(cameraManager.getCameraState())}`,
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

    // 0. Триггеры размещения без тапа (общий auto/marker и placement элементов)
    const now = performance.now();
    placementManager.update(now);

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

  // Перед запуском камеры OpenCV обязан быть готов (трекеру нужен cv).
  // Если к интро он не успел (гибридное ожидание ниже), показываем экран
  // загрузки «Готовим камеру…» и дожидаемся загрузки.
  async function ensureOpenCvBeforeCamera() {
    if (window.__cvReady === true) return;
    loadingScreen.show('Готовим камеру…');
    await openCvPromise;
    await loadingScreen.hide();
  }

  async function startCameraFlow() {
    if (startFlowCalled || starting) return;
    starting = true;
    try {
      await ensureOpenCvBeforeCamera();

      // Сначала получаем разрешение и включаем основную камеру.
      await cameraManager.start();

      await setupBackgroundRenderer();

      tracker.reset();
      placementManager.armInitial();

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

  // === Ожидание ресурсов и скрытие экрана загрузки ===
  // OpenCV стартовал в <head> параллельно Three.js, config.json — фоновый.
  // Адаптеры контента (модели, HTML, шейдеры) уже загружены выше, видео
  // догружается в фоне. Перед интро ждём OpenCV не дольше
  // INTRO_OPENCV_WAIT_MS: если не успел — показываем интро, а перед
  // запуском камеры всё равно дожидаемся его (ensureOpenCvBeforeCamera).
  const INTRO_OPENCV_WAIT_MS = 2000;
  await Promise.race([
    openCvPromise,
    new Promise((resolve) => setTimeout(resolve, INTRO_OPENCV_WAIT_MS)),
  ]);

  // === Интро-модалка с privacy.html (после экрана загрузки) ===
  // Запускаем fade-out и показываем интро одновременно: экран загрузки
  // лежит поверх (z-index 200) и в .is-hiding не перехватывает клики.
  const hidePromise = loadingScreen.hide();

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

  await hidePromise;

  // === Публичные ссылки для отладки ===
  const legacyCarouselId = scenario.legacy?.carouselId || null;
  window.__AR_APP__ = {
    scene,
    tracker,
    cameraManager,
    debug,
    runtime,
    scenario,
    filterManager,
    placementManager,
    tryPlaceAt: (cssX, cssY, source = 'tap') =>
      placementManager.tryPlaceAt(cssX, cssY, source),
    applyObjectTap,
    applyContentAction,
    updateAutoPlacement: (now = performance.now()) => placementManager.update(now),
    updateMarkerPlacement: (now = performance.now()) => placementManager.update(now),
    resetPlacementTrigger: () => placementManager.reset(),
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
