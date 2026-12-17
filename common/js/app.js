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
import { loadModels } from './model-factory.js';
import { createCameraFilter } from './camera-filters.js';
import { createOverlayEffect } from './overlay-effects.js';
import { DebugOverlay } from './debug-overlay.js';
import { cvToCss } from './screen-mapping.js';

const LERP_FACTOR = 0.18;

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
  const contentAutoShow = APP_CONFIG.contentAutoShow !== false;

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

  // === Модели / изображения заказчика (фабрика) ===
  let models = [];
  try {
    models = await loadModels(APP_CONFIG);
  } catch (e) {
    console.error('[app] модели не загружены:', e);
  }
  const modelsById = new Map();
  for (const inst of models) {
    scene.anchorRoot.add(inst.object);
    inst.setVisible(true); // видимостью управляет anchorRoot
    if (inst.id) modelsById.set(String(inst.id), inst);
  }
  window.__AR_MODELS__ = models;

  function setModelsActive(active) {
    for (const inst of models) {
      if (active) {
        if (inst.mixer) inst.mixer.setTime(0);
        inst.animation?.activate();
        // initial visibility из конфига (visible: false — показать по тапу)
        inst.object.visible = inst.baseVisible !== false;
      } else {
        inst.animation?.deactivate();
        if (inst.mixer) inst.mixer.setTime(0);
      }
    }
  }

  // === Шейдер-оверлей на поверхности (фабрика, как в AR-PROMO) ===
  const overlayCfg = APP_CONFIG.overlay || {};
  const HAS_OVERLAY =
    !!overlayCfg.effect && overlayCfg.effect !== 'none';
  let overlayEffect = null;

  if (HAS_OVERLAY) {
    try {
      const effectName = overlayCfg.effect;
      let effectModule = null;
      try {
        effectModule = await import(`../../custom/assets/overlays/${effectName}.js`);
      } catch (err) {
        console.warn(
          `[app] эффект "${effectName}" не найден в custom/assets/overlays/, ` +
          `использую fallback (ничего не рисуется)`, err
        );
      }

      overlayEffect = createOverlayEffect({
        parent: scene.anchorRoot,
        effectModule,
        startVisible: false,
        planeSize: overlayCfg.size ?? null,
        horizontal: true,
      });

      if (overlayCfg.color) {
        overlayEffect.material.uniforms.uColor.value.set(overlayCfg.color);
      }

      const off = overlayCfg.offset || {};
      overlayEffect.mesh.position.set(
        off.x ?? 0,
        off.y ?? 0.02,
        off.z ?? 0
      );
      // Дополнительный поворот плоскости вокруг нормали поверхности
      overlayEffect.mesh.rotation.set(-Math.PI / 2, 0, overlayCfg.rotation ?? 0);

      window.__AR_OVERLAY_EFFECT__ = overlayEffect;
    } catch (e) {
      console.error('[app] шейдер-оверлей не подключён:', e);
      overlayEffect = null;
    }
  }

  // === HTML-контент заказчика (AR-PROMO content module) ===
  const HAS_CONTENT = APP_CONFIG.carousel !== false;
  let contentApi = null;

  if (HAS_CONTENT) {
    try {
      const { initContent } = await import('../../custom/js/content-carousel.js');
      contentApi = initContent({
        overlay,
        config: APP_CONFIG,
        trackGoal,
      });
    } catch (e) {
      console.error('[app] HTML-контент не подключён:', e);
    }
  }
  if (!HAS_CONTENT || !contentApi) {
    overlay.hidden = true;
  }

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

  // === Фильтр камеры / фон (AR-PROMO фабрика) ===
  let cameraFilter = null;
  let videoTexture = null;
  const preset = APP_CONFIG.filter?.preset ?? 'none';
  const HAS_FILTER = !!preset && preset !== 'none';

  async function setupBackgroundRenderer() {
    if (cameraFilter) return;

    videoTexture = new THREE.VideoTexture(video);
    videoTexture.minFilter = THREE.LinearFilter;
    videoTexture.magFilter = THREE.LinearFilter;
    videoTexture.generateMipmaps = false;

    let filterModule = null;
    if (HAS_FILTER) {
      try {
        filterModule = await import(`../../custom/assets/filters/${preset}.js`);
      } catch (err) {
        console.warn(
          `[app] фильтр "${preset}" не найден в custom/assets/filters/, ` +
          `использую fallback (чистое видео с coverUV)`, err
        );
      }
    }

    cameraFilter = createCameraFilter({
      scene: scene.scene,
      videoTexture,
      video,
      container,
      preset,
      filterModule,
      presetIdle: 'none',
    });

    if (HAS_FILTER && filterModule) {
      cameraFilter.activate();
    }

    window.__AR_CAMERA_FILTER__ = cameraFilter;
  }

  let contentShown = false;

  // === Тень/оверлей/контент при сбросе размещения ===
  function resetPlacementVisuals() {
    scene.removeObject();
    setModelsActive(false);
    overlayEffect?.deactivate();
    resetPlacementTrigger();
    if (contentApi) {
      contentShown = false;
      overlay.hidden = true;
      smoothX = null;
      smoothY = null;
    }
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
    cameraFilter?.refreshAspects();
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
  let smoothX = null;
  let smoothY = null;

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

  // === HTML-оверлей: действия по тапу на 3D-объект ===
  function applyContentAction(action) {
    if (!HAS_CONTENT || !contentApi) return false;
    if (typeof action === 'number' && Number.isFinite(action)) {
      contentApi.goTo(action);
      contentShown = true;
      return true;
    }
    switch (action) {
      case 'next':
        contentApi.next();
        contentShown = true;
        return true;
      case 'prev':
        contentApi.prev();
        contentShown = true;
        return true;
      case 'show':
        contentShown = true;
        if (APP_CONFIG.carouselFollow === false) {
          contentApi.setFixedPosition(
            container.clientWidth / 2,
            container.clientHeight / 2
          );
        }
        return true;
      case 'hide':
        contentShown = false;
        overlay.hidden = true;
        return true;
      case 'toggle':
        contentShown = !contentShown;
        if (contentShown) {
          if (APP_CONFIG.carouselFollow === false) {
            contentApi.setFixedPosition(
              container.clientWidth / 2,
              container.clientHeight / 2
            );
          }
        } else {
          overlay.hidden = true;
        }
        return true;
      default:
        console.warn('[tap] неизвестное действие content:', action);
        return false;
    }
  }

  function setModelVisibleById(id, mode) {
    const target = modelsById.get(String(id));
    if (!target) {
      console.warn('[tap] объект с id не найден:', id);
      return false;
    }
    if (mode === 'show') target.setVisible(true);
    else if (mode === 'hide') target.setVisible(false);
    else target.setVisible(!target.object.visible);
    return true;
  }

  /**
   * Выполнить действие tap из конфига модели.
   * Возвращает true, если хотя бы одно действие выполнено.
   */
  function applyObjectTap(inst) {
    const action = inst?.config?.tap;
    if (action === false) return false;

    let did = false;

    if (action === undefined || action === null || action === true) {
      // По умолчанию тап перезапускает анимацию объекта
      did = inst.triggerAnimation('') || did;
    } else if (typeof action === 'object') {
      if ('animation' in action && action.animation !== false && action.animation !== null) {
        const clipName = typeof action.animation === 'string' ? action.animation : '';
        did = (inst.triggerAnimation(clipName) || did);
      }
      for (const id of action.show || []) {
        did = setModelVisibleById(id, 'show') || did;
      }
      for (const id of action.hide || []) {
        did = setModelVisibleById(id, 'hide') || did;
      }
      for (const id of action.toggle || []) {
        did = setModelVisibleById(id, 'toggle') || did;
      }
      if ('content' in action) {
        did = applyContentAction(action.content) || did;
      }
    } else if (typeof action === 'string') {
      did = inst.triggerAnimation(action) || did;
    }

    if (did) {
      trackGoal('object_tap', { id: inst.id ?? '' });
      console.log('[tap] объект:', inst.id ?? inst.config?.path ?? '—', 'action:', action);
    }
    return did;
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

    // Успешно: ставим якорь и активируем контент
    lastAutoFailReason = '';
    scene.placeAtCss(cssX, cssY, w, h);
    setModelsActive(true);
    overlayEffect?.activate();

    if (HAS_CONTENT && contentApi) {
      contentShown = contentAutoShow;
      overlay.hidden = !contentShown;
      smoothX = null;
      smoothY = null;
      if (contentShown && APP_CONFIG.carouselFollow === false) {
        contentApi.setFixedPosition(w / 2, h / 2);
      }
    }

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

    // 1. Тап по виртуальному 3D-объекту — действие из config.tap
    if (tracker.placed) {
      const picked = scene.pickObject(cssX, cssY, w, h, models);
      if (picked) {
        applyObjectTap(picked.instance);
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
    const extra = [
      '--- App ---',
      `Filter config: ${preset}`,
      `Filter active: ${cameraFilter?.getPreset?.() ?? 'none'}`,
      `Overlay: ${HAS_OVERLAY ? overlayCfg.effect : 'none'}`,
      `Models: ${
        models.map(m => `${m.type}:${m.config.path} visible=${m.object.visible}`).join('; ') ||
        'none'
      }`,
      `Camera: ${JSON.stringify(cameraControls.getCameraState())}`,
    ].join('\n');
    const ok = await debug.copyToClipboard(extra);
    showHint(
      ok ? 'Диагностика скопирована в буфер' : 'Не удалось скопировать (нужен HTTPS или localhost)',
      2200
    );
  });

  // === HTML-оверлей следует за якорем ===
  function updateContentPosition() {
    if (!HAS_CONTENT || !contentApi) return;

    if (!tracker.placed || !contentShown) {
      overlay.hidden = true;
      smoothX = null;
      smoothY = null;
      return;
    }

    overlay.hidden = false;

    if (APP_CONFIG.carouselFollow === false) {
      contentApi.reposition?.();
      return;
    }

    const pos = scene.getAnchorScreenPosition(APP_CONFIG.contentAnchorHeight ?? 0.8);
    if (!pos) return;

    const off = APP_CONFIG.contentOffset || { x: 0, y: 0 };
    const targetX = pos.x + (off.x ?? 0);
    const targetY = pos.y + (off.y ?? 0);

    if (smoothX === null) {
      smoothX = targetX;
      smoothY = targetY;
    } else {
      smoothX += (targetX - smoothX) * LERP_FACTOR;
      smoothY += (targetY - smoothY) * LERP_FACTOR;
    }

    contentApi.setScreenPosition(smoothX, smoothY);
  }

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

    // 3. Эффекты/анимации
    cameraFilter?.update(delta);
    overlayEffect?.update(delta);

    for (const inst of models) {
      if (!inst.object.visible) continue;
      if (inst.mixer) inst.mixer.update(delta);
      if (inst.animation) inst.animation.update(delta);
    }

    scene.updateTransform();
    scene.render();

    // 4. HTML-оверлей
    updateContentPosition();

    // 5. Диагностика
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
  window.__AR_APP__ = {
    scene,
    tracker,
    cameraManager,
    cameraControls,
    debug,
    tryPlaceAt,
    applyObjectTap,
    applyContentAction,
    updateAutoPlacement,
    updateMarkerPlacement,
    resetPlacementTrigger,
    get cameraFilter() { return cameraFilter; },
    get overlayEffect() { return overlayEffect; },
    get models() { return models; },
    get contentApi() { return contentApi; },
    get placementMode() { return placementMode; },
    get contentShown() { return contentShown; },
  };
});
