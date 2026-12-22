// ============================================================
// [FILE: common/js/ar-runtime.js]
// AR-рантайм (сценарий 2): Three.js-сцена, камера, трекинг,
// placement, адаптеры контента и flow-оркестратор.
//
// Модуль загружается динамически из app.js: стартовый экран и
// сценарий 1 (HTML без камеры) не тянут Three.js, OpenCV и модели
// в критический путь. В фоне (после отрисовки старта) app.js
// вызывает initArRuntime(), чтобы к нажатию «Кнопка 2» всё уже было
// готово; камера при этом не запрашивается до жеста пользователя.
//
// API:
//   initArRuntime(options) -> Promise<Runtime>
//   runtime.startCamera()          — legacy: OpenCV (с экраном «Готовим камеру…»),
//                                    getUserMedia, запуск трекинга;
//   runtime.attachStream(stream)   — новый поток: подключить уже полученный
//                                    из requestCameraStream() поток и запустить трекинг;
//   runtime.stopCamera()           — покинуть AR: остановить цикл/камеру, сбросить трекинг;
//   runtime.openCvPromise          — мемоизированный промис OpenCV;
//   runtime.isOpenCvReady(), runtime.ensureOpenCv(), runtime.clearHint() и т.д.
// ============================================================

import * as THREE from 'three';

import { CameraManager } from './camera-manager.js';
import { ARScene } from './ar-scene.js';
import { SurfaceTracker } from './tracking/surface-tracker.js';
import { loadOpenCV } from './opencv-loader.js';
import { trackGoal } from './analytics.js';
import { FlowRuntime } from './flow/flow-runtime.js';
import { createModelAdapters } from './content/model-adapter.js';
import { createEffectAdapter } from './content/effect-adapter.js';
import { createHtmlAdapter } from './content/html-adapter.js';
import { createFilterManager, createFilterAdapter } from './content/filter-manager.js';
import { PlacementManager } from './placement/placement-manager.js';
import { DebugOverlay } from './debug-overlay.js';
import { cvToCss } from './screen-mapping.js';

function isPlacedEvent(name) {
  return name === 'placed' || name.startsWith('placed:') || name === 'content:shown';
}

export async function initArRuntime({
  appConfig: APP_CONFIG = {},
  scenario,
  loadingScreen = null,
  getScreens = null,
  screensMode = false,
  hintText = null,
  persistentHint = true,
  showPlacedHint = true,
} = {}) {
  const normalized = scenario || { items: [], flow: {}, actions: {}, legacy: {} };

  // === OpenCV стартует параллельно инициализации AR-сцены и контента ===
  // loadOpenCV() мемоизирован: shell тоже может вызвать его для предзагрузки.
  const openCvPromise = loadOpenCV().catch((err) => {
    console.warn('[ar-runtime] OpenCV не загружен:', err);
  });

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

  // === UI helpers: статус и подсказка ===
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

  // Подсказка может быть:
  //   - transient (по умолчанию, как раньше): showHint(text, ms);
  //   - persistent (новый AR-сценарий): «Наведите на метку» висит до
  //     распознавания метки/показа контента.
  let persistentHintText = null;
  let transientHintActive = false;
  let hintTimer = null;

  function showHint(text, ms = 2500) {
    if (!hintEl) return;
    hintEl.textContent = text;
    hintEl.classList.add('show');
    transientHintActive = true;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      transientHintActive = false;
      if (persistentHintText !== null) {
        hintEl.textContent = persistentHintText;
        hintEl.classList.add('show');
      } else {
        hintEl.classList.remove('show');
      }
    }, ms);
  }

  function showPersistentHint(text) {
    const value = text === undefined || text === null ? '' : String(text);
    if (!value) return;
    persistentHintText = value;
    transientHintActive = false;
    clearTimeout(hintTimer);
    if (!hintEl) return;
    hintEl.textContent = value;
    hintEl.classList.add('show');
    hintEl.classList.add('is-persistent');
  }

  function hidePersistentHint() {
    persistentHintText = null;
    if (!hintEl) return;
    hintEl.classList.remove('is-persistent');
    if (transientHintActive) return;
    hintEl.classList.remove('show');
  }

  function clearHint() {
    persistentHintText = null;
    transientHintActive = false;
    clearTimeout(hintTimer);
    if (!hintEl) return;
    hintEl.classList.remove('show', 'is-persistent');
    hintEl.textContent = '';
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
  const runtime = new FlowRuntime({
    flow: normalized.flow,
    actions: normalized.actions,
    overlay,
  });
  runtime.services.scene = scene;
  runtime.services.tracker = tracker;
  runtime.services.cameraManager = cameraManager;
  runtime.services.container = container;
  runtime.services.overlay = overlay;
  runtime.services.appConfig = APP_CONFIG;
  const screens = typeof getScreens === 'function' ? getScreens() : null;
  if (screens) runtime.services.screens = screens;
  window.__AR_FLOW__ = runtime;

  const contentServices = {
    appConfig: APP_CONFIG,
    scene,
    tracker,
    container,
    overlay,
    cameraManager,
    runtime,
    screens,
  };
  const emitFlow = (eventName, payload) => {
    const task = runtime.emit(eventName, payload);
    if (screensMode && isPlacedEvent(String(eventName))) {
      // Подсказка «Наведите на метку» убирается после того, как flow
      // обработал событие размещения (и показал контент).
      task.finally(() => {
        hidePersistentHint();
      });
    }
    return task;
  };

  // === Размещение якорей (общий placement + индивидуальный у элементов) ===
  const placementManager = new PlacementManager({
    appConfig: APP_CONFIG,
    items: normalized.items,
    scene,
    tracker,
    video,
    container,
    cameraManager,
    emit: emitFlow,
    setStatus,
    showHint,
    trackGoal,
    showPlacedHint: showPlacedHint !== false,
  });
  runtime.services.placement = placementManager;
  window.__AR_PLACEMENT__ = placementManager;

  // === Фон камеры и менеджер фильтров ===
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
  // фильтрам.
  const modelItems = normalized.items.filter(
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
  for (const item of normalized.items.filter((it) => it.type === 'effect')) {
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
  for (const item of normalized.items.filter((it) => it.type === 'filter')) {
    try {
      const adapter = await createFilterAdapter({ item, filterManager });
      runtime.registerItem(adapter);
    } catch (err) {
      console.error(`[app] фильтр "${item.id}" не подключён:`, err);
    }
  }

  // HTML-контент (пакеты custom/assets/html/<name>/, старые модули, inline-разметка)
  for (const item of normalized.items.filter((it) => it.type === 'html')) {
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

  // Видео: адаптер подключается динамически, только если в сценарии есть видео.
  const videoItems = normalized.items.filter((it) => it.type === 'video');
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

  // 3D-модели и изображения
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
  if (APP_CONFIG.positionDebug === true) {
    try {
      const { initPositionDebug } = await import('./position-debug.js');
      window.__AR_POSITION_DEBUG__ = await initPositionDebug({ runtime, screens });
    } catch (err) {
      console.error('[app] position-debug не запущен:', err);
    }
  }

  // В новом многоэкранном сценарии стартовое событие шлётся при каждом
  // входе в AR (activateAfterCamera), чтобы после выхода и повторного входа
  // контент снова показался. В legacy-режиме — один раз после регистрации
  // адаптеров (как раньше).
  if (!screensMode && runtime.hasHandler('start')) {
    emitFlow('start', { source: 'init' });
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
        short: 'Наведите на метку',
      };
    }
    return {
      status: 'Нажмите на поверхность, чтобы разместить объект',
      hint: 'Нажмите на поверхность в кадре, чтобы разместить объект',
      short: 'Нажмите на поверхность, чтобы разместить объект',
    };
  }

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

  function applyContentAction(action) {
    const id = normalized.legacy?.carouselId;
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

    placementManager.handleTap(cssX, cssY);
  });

  // === Debug-оверлей и копирование диагностики ===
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

  function startLoop() {
    if (loopStarted) return;
    loopStarted = true;
    clock.start();
    scene.renderer.setAnimationLoop(tick);
  }

  function stopLoop() {
    if (!loopStarted) return;
    loopStarted = false;
    scene.renderer.setAnimationLoop(null);
  }

  // === Запуск камеры/трекинга ===
  let cameraStarted = false;
  let starting = false;

  // Перед запуском камеры OpenCV обязан быть готов (трекеру нужен cv).
  // Если к этому моменту он не успел, показываем экран загрузки
  // «Готовим камеру…» и дожидаемся загрузки.
  async function ensureOpenCvBeforeCamera() {
    if (window.__cvReady === true) return;
    loadingScreen?.show?.('Готовим камеру…');
    await openCvPromise;
    await loadingScreen?.hide?.();
  }

  async function activateAfterCamera() {
    await setupBackgroundRenderer();
    tracker.reset();
    placementManager.reset();
    placementManager.armInitial();

    // В многоэкранном сценарии при каждом входе в AR заново запускаем
    // стартовые правила (например, показ модели, ожидающей размещения).
    if (screensMode && runtime.hasHandler('start')) {
      emitFlow('start', { source: 'enter' });
    }

    const prompt = getPlacementPrompt();
    setStatus(prompt.status, 'warn');
    if (screensMode) {
      if (persistentHint !== false) {
        const value = typeof hintText === 'string' && hintText.trim()
          ? hintText
          : prompt.short;
        showPersistentHint(value);
      }
    } else {
      showHint(prompt.hint, 3200);
    }

    startLoop();
    cameraStarted = true;
  }

  /**
   * Legacy-запуск: сам запрашивает getUserMedia (вызывать из клика/OK).
   */
  async function startCamera() {
    if (cameraStarted || starting) return false;
    starting = true;
    try {
      await ensureOpenCvBeforeCamera();
      await cameraManager.start();
      await activateAfterCamera();
      return true;
    } catch (e) {
      console.error('[app] camera start failed:', e);
      setStatus('Ошибка камеры', 'error');
      showHint(
        'Не удалось запустить камеру. Проверьте HTTPS и разрешение.',
        5000
      );
      return false;
    } finally {
      starting = false;
    }
  }

  /**
   * Новый поток: подключить уже полученный поток (requestCameraStream)
   * и запустить трекинг. Вызывать после готовности OpenCV и AR-рантайма.
   */
  async function attachStream(stream) {
    if (starting) return false;
    starting = true;
    try {
      if (!cameraStarted) {
        await cameraManager.attachStream(stream);
        await activateAfterCamera();
      } else {
        // Уже запущены — просто останавливаем лишний поток.
        try { stream?.getTracks?.().forEach((t) => t.stop()); } catch { /* noop */ }
      }
      return true;
    } catch (e) {
      console.error('[app] camera attach failed:', e);
      try { stream?.getTracks?.().forEach((t) => t.stop()); } catch { /* noop */ }
      setStatus('Ошибка камеры', 'error');
      return false;
    } finally {
      starting = false;
    }
  }

  /**
   * Покинуть AR-сценарий: остановить цикл и камеру, сбросить трекинг,
   * скрыть контент и подсказки. Повторный вход начинает сценарий заново.
   */
  async function stopCamera() {
    stopLoop();
    clearHint();
    try {
      await cameraManager.stop();
    } catch (err) {
      console.warn('[app] camera stop failed:', err);
    }
    tracker.reset();
    placementManager.reset();
    scene.removeObject();
    try {
      await runtime.reset();
    } catch (err) {
      console.warn('[app] flow reset failed:', err);
    }
    cameraStarted = false;
    starting = false;
    setStatus('', '');
  }

  /** Показать персистентную подсказку вручную (например, при возврате в AR). */
  function showEntryHint() {
    if (!screensMode || persistentHint === false) return;
    const prompt = getPlacementPrompt();
    const value = typeof hintText === 'string' && hintText.trim()
      ? hintText
      : prompt.short;
    showPersistentHint(value);
  }

  // === Публичные ссылки для отладки ===
  const legacyCarouselId = normalized.legacy?.carouselId || null;
  window.__AR_APP__ = {
    scene,
    tracker,
    cameraManager,
    debug,
    runtime,
    scenario: normalized,
    filterManager,
    placementManager,
    openCvPromise,
    isOpenCvReady: () => window.__cvReady === true,
    ensureOpenCv: ensureOpenCvBeforeCamera,
    startCamera,
    attachStream,
    stopCamera,
    showEntryHint,
    hidePersistentHint,
    clearHint,
    isActive: () => cameraStarted,
    getScreens: () => screens,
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

  return window.__AR_APP__;
}
