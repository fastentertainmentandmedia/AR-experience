// ============================================================
// [FILE: common/js/app.js]
// Лёгкая точка входа (shell). Отвечает за:
//   - экран загрузки и аналитику;
//   - новый многоэкранный поток start → content (сценарий 1) / ar (сценарий 2);
//   - фоновую предзагрузку AR-рантайма, OpenCV и HTML-пакетов после
//     отрисовки стартового экрана (с уважением Save-Data / медленной сети);
//   - legacy-поток (интро-модалка → камера), если секция screens не задана.
//
// Тяжёлые модули (Three.js, ARScene, SurfaceTracker, OpenCV) сюда НЕ
// импортируются статически: ar-runtime.js подключается динамически,
// поэтому стартовый экран и сценарий 1 не ждут Three.js/OpenCV.
// ============================================================

import { APP_CONFIG } from '../../custom/js/config.js';
import { initLoadingScreen } from './loading-screen.js';
import { initIntroModal } from './intro-modal.js';
import { setCounterId, setClient, getClient, trackGoal } from './analytics.js';
import { normalizeScenarioConfig, normalizeScreensConfig } from './flow/normalize-config.js';
import { FlowRuntime } from './flow/flow-runtime.js';
import { createHtmlAdapter } from './content/html-adapter.js';
import { loadHtmlTemplate, preloadHtmlTemplates } from './content/html-loader.js';
import { createScreenManager } from './screen-manager.js';
import { createContentRuntime } from './content-screen-runtime.js';
import { requestCameraStream } from './camera-manager.js';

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

function cameraErrorMessage(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Доступ к камере не предоставлен. Разрешите камеру в настройках браузера и попробуйте снова.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'Камера не найдена на этом устройстве.';
  }
  if (name === 'NotReadableError') {
    return 'Камера уже используется другим приложением.';
  }
  return 'Не удалось запустить камеру. Проверьте HTTPS и разрешение.';
}

// Нормализация выполняется сразу при загрузке модуля (до DOMContentLoaded),
// а стартовый HTML-пакет ставится на загрузку параллельно — так стартовый
// экран появляется максимально быстро.
const SCENARIO = normalizeScenarioConfig(APP_CONFIG);
const SCREENS = normalizeScreensConfig(APP_CONFIG, SCENARIO);
if (SCREENS.enabled && SCREENS.start?.template) {
  loadHtmlTemplate(SCREENS.start.template).catch(() => {
    /* ошибка будет обработана при монтировании */
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  window.__arBootStarted = true;

  // === Экран загрузки: показывается до стартового экрана / интро-модалки ===
  const loadingScreen = initLoadingScreen({ config: APP_CONFIG.loading });

  // === Счётчики аналитики из config.json (не блокируют загрузку) ===
  loadAppConfig().then((appCfg) => {
    if (appCfg.yandexMetrikaId) setCounterId(appCfg.yandexMetrikaId);
    syncGoatCounterEndpoint(appCfg);
    const client = getClient();
    if (client !== 'direct') setClient(client);
  });

  if (APP_CONFIG.name) document.title = APP_CONFIG.name;

  try {
    if (SCREENS.enabled) {
      await bootScreensFlow({ scenario: SCENARIO, screens: SCREENS, loadingScreen });
    } else {
      await bootLegacyFlow({ scenario: SCENARIO, loadingScreen });
    }
  } catch (err) {
    console.error('[app] boot failed:', err);
    const textEl = document.getElementById('loadingText');
    if (textEl) {
      textEl.textContent = 'Не удалось загрузить приложение. Проверьте соединение и обновите страницу.';
    }
    loadingScreen.show?.();
  }
});

// ============================================================
// Новый многоэкранный сценарий
// ============================================================

async function bootScreensFlow({ scenario, screens, loadingScreen }) {
  const manager = createScreenManager({
    screens,
    onScreenShown: (screen, meta = {}) => {
      if (screen === 'content') {
        // Показываем элементы сценария 1 (flow.enter из screens.content.flow).
        contentRuntime?.enter();
        trackGoal('screen_content');
      } else if (screen === 'ar') {
        trackGoal('screen_ar');
      } else if (screen === 'start' && !meta.initial) {
        trackGoal('screen_start');
      }
    },
  });

  // ---------- OpenCV ----------
  let cvLoaderPromise = null;
  function ensureOpenCv() {
    if (!cvLoaderPromise) {
      cvLoaderPromise = import('./opencv-loader.js')
        .then((mod) => mod.loadOpenCV())
        .catch((err) => {
          console.warn('[app] OpenCV не загружен:', err);
        });
    }
    return cvLoaderPromise;
  }

  // ---------- AR-рантайм (динамический импорт) ----------
  let arRuntime = null;
  let arRuntimePromise = null;
  function ensureArRuntime() {
    if (arRuntime) return Promise.resolve(arRuntime);
    if (!arRuntimePromise) {
      arRuntimePromise = import('./ar-runtime.js')
        .then(({ initArRuntime }) =>
          initArRuntime({
            appConfig: APP_CONFIG,
            scenario: { ...screens.ar, legacy: scenario.legacy },
            loadingScreen,
            getScreens: () => manager,
            screensMode: true,
            hintText: screens.ar.hint,
            persistentHint: screens.ar.persistentHint !== false,
            showPlacedHint: screens.ar.showPlacedHint,
          })
        )
        .then((rt) => {
          arRuntime = rt;
          return rt;
        })
        .catch((err) => {
          console.error('[app] AR-рантайм не инициализирован:', err);
          arRuntimePromise = null;
          throw err;
        });
    }
    return arRuntimePromise;
  }

  // ---------- Сценарий 1 (content, без камеры) ----------
  let contentRuntime = null;
  let contentRuntimePromise = null;
  function ensureContentRuntime() {
    if (!screens.content.enabled) return Promise.resolve(null);
    if (contentRuntime) return Promise.resolve(contentRuntime);
    if (!contentRuntimePromise) {
      contentRuntimePromise = createContentRuntime({
        appConfig: APP_CONFIG,
        contentConfig: screens.content,
        screens: manager,
        container: manager.els.content,
        mountEl: manager.els.contentMount,
      })
        .then((rt) => {
          contentRuntime = rt;
          return rt;
        })
        .catch((err) => {
          console.error('[app] сценарий content не инициализирован:', err);
          contentRuntimePromise = null;
          throw err;
        });
    }
    return contentRuntimePromise;
  }

  manager.hooks.beforeEnterContent = async () => {
    await ensureContentRuntime();
  };

  // ---------- Стартовый экран ----------
  let startRuntime = null;
  let startAdapter = null;
  if (screens.start.template) {
    startRuntime = new FlowRuntime({
      flow: screens.start.flow,
      actions: screens.start.actions,
      overlay: null,
      eventRoot: manager.els.start,
      services: {
        appConfig: APP_CONFIG,
        screens: manager,
      },
    });
    window.__AR_START_FLOW__ = startRuntime;

    const startItem = {
      id: 'start-screen',
      type: 'html',
      config: {
        template: screens.start.template,
        data: screens.start.data,
        isolate: true,
      },
      placement: null,
    };

    try {
      startAdapter = await createHtmlAdapter({
        item: startItem,
        overlay: null,
        pageContainer: manager.els.startMount,
        container: manager.els.start,
        scene: null,
        host: 'page',
        services: {
          appConfig: APP_CONFIG,
          screens: manager,
          start: true,
        },
        emit: (eventName, payload) => startRuntime.emit(eventName, payload),
        trackGoal,
      });
      startRuntime.registerItem(startAdapter);
      await startRuntime.executeActions([{ show: 'start-screen' }]);
    } catch (err) {
      console.error('[app] стартовый экран не смонтирован:', err);
    }
  }

  // ---------- Вход в AR (сценарий 2) ----------
  manager.hooks.enterAr = async () => {
    // 1. Нативный запрос камеры — прямо из жеста пользователя.
    //    Экран загрузки с логотипом показываем только если AR-рантайм
    //    или OpenCV ещё не готовы (он окажется под нативным промптом).
    const readyNow = !!arRuntime && window.__cvReady === true;
    if (!readyNow) loadingScreen.show('Готовим камеру…');

    let stream;
    try {
      stream = await requestCameraStream();
    } catch (err) {
      if (!readyNow) await loadingScreen.hide();
      console.warn('[app] камера недоступна:', err);
      manager.showMessage(cameraErrorMessage(err), 5000);
      trackGoal('camera_error', { reason: err?.name || 'unknown' });
      return false;
    }

    // 2. Камера/трекер стартуют только после OpenCV и AR-рантайма.
    let rt;
    try {
      [rt] = await Promise.all([ensureArRuntime(), ensureOpenCv()]);
    } catch (err) {
      try { stream.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
      if (!readyNow) await loadingScreen.hide();
      manager.showMessage('Не удалось подготовить AR-сцену. Проверьте соединение и обновите страницу.', 5000);
      return false;
    }

    const attached = await rt.attachStream(stream);
    if (!attached) {
      if (!readyNow) await loadingScreen.hide();
      manager.showMessage('Не удалось запустить камеру. Попробуйте ещё раз.', 5000);
      return false;
    }

    // 3. Камера и трекинг готовы: показываем экран камеры и подсказку.
    //    Экран загрузки (если был) плавно уходит одновременно с показом AR.
    loadingScreen.hide();
    trackGoal('ar_camera_ready');
    return true;
  };

  // ---------- Выход из AR ----------
  manager.hooks.leaveAr = async () => {
    if (arRuntime) {
      try {
        await arRuntime.stopCamera();
      } catch (err) {
        console.warn('[app] stopCamera failed:', err);
      }
    }
    manager.hideMessage();
  };

  // ---------- Фоновая предзагрузка (Save-Data / медленная сеть) ----------
  function shouldPreload() {
    const cfg = screens.preload || {};
    if (cfg.enabled === false) return false;
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return true;
    if (cfg.respectSaveData !== false && conn.saveData) return false;
    if (
      cfg.respectSlowNetwork !== false
      && ['slow-2g', '2g'].includes(String(conn.effectiveType || '').toLowerCase())
    ) {
      return false;
    }
    return true;
  }

  function schedulePreload() {
    if (!shouldPreload()) return;
    const start = () => {
      // Тяжёлые ресурсы AR (OpenCV, Three.js, модели) — только если
      // AR-сценарий включён. Всё это грузится в фоне, камера не трогается.
      if (screens.ar.enabled) {
        ensureOpenCv();
        ensureArRuntime().catch(() => {});
      }
      // Сценарий 1 и общие HTML-пакеты: лёгкие, готовим сразу.
      if (screens.content.enabled) ensureContentRuntime().catch(() => {});
      const templates = [];
      for (const item of screens.content.items || []) {
        if (item.config?.template) templates.push(item.config.template);
      }
      if (templates.length > 0) preloadHtmlTemplates(templates);
    };

    const cfg = screens.preload || {};
    const delay = Number(cfg.delayMs);
    if (Number.isFinite(delay) && delay > 1500) {
      setTimeout(start, delay);
    } else if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(start, { timeout: 1500 });
    } else {
      setTimeout(start, 120);
    }
  }

  // ---------- Восстановление экрана после privacy.html ----------
  const returnScreen = manager.consumeReturnScreen();
  await manager.showInitial(returnScreen || 'start');

  // Прячем экран загрузки, как только стартовый экран готов.
  const hidePromise = loadingScreen.hide();
  // Предзагрузка — после первой отрисовки стартового экрана.
  requestAnimationFrame(() => {
    setTimeout(schedulePreload, 0);
  });

  window.__AR_SHELL__ = {
    mode: 'screens',
    manager,
    scenario,
    screens,
    startRuntime,
    startAdapter,
    ensureArRuntime,
    ensureContentRuntime,
    ensureOpenCv,
    getArRuntime: () => arRuntime,
    getContentRuntime: () => contentRuntime,
  };

  await hidePromise;
}

// ============================================================
// Legacy-поток: интро-модалка → камера (если screens не заданы)
// ============================================================

async function bootLegacyFlow({ scenario, loadingScreen }) {
  const { initArRuntime } = await import('./ar-runtime.js');
  const runtime = await initArRuntime({
    appConfig: APP_CONFIG,
    scenario,
    loadingScreen,
    screensMode: false,
    showPlacedHint: true,
  });

  // Перед интро ждём OpenCV не дольше 2 с; если не успел — покажем
  // интро, а перед запуском камеры всё равно дождёмся (ensureOpenCvBeforeCamera).
  await Promise.race([
    runtime.openCvPromise,
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);

  const placementMode = APP_CONFIG.placement?.mode || 'tap';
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
      runtime.startCamera();
    },
  });

  if (!introResult.shown) {
    runtime.startCamera();
  }

  await hidePromise;

  window.__AR_SHELL__ = {
    mode: 'legacy',
    runtime,
  };
}
