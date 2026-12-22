// ============================================================
// [FILE: common/js/screen-manager.js]
// Контроллер экранов нового многоэкранного сценария:
//   start   — стартовый экран (кнопки заказчика + privacy-тост);
//   content — сценарий 1: самостоятельный HTML-контент без камеры;
//   ar      — сценарий 2: камера + трекинг (AR-рантайм).
//
// Менеджер отвечает только за видимость слоёв, privacy-тост,
// кнопку выхода из AR и сохранение экрана при переходе на privacy.html.
// Вход в AR/выход из AR и подготовка контента — через hooks из app.js.
// ============================================================

export const RETURN_SCREEN_KEY = 'ar_return_screen';
const LEGACY_REOPEN_KEY = 'reopenIntro';
const SCREEN_NAMES = new Set(['start', 'content', 'ar']);

function readStorage(getter, key) {
  try {
    return getter().getItem(key);
  } catch (err) {
    return null;
  }
}

function writeStorage(getter, key, value) {
  try {
    getter().setItem(key, value);
  } catch (err) {
    /* приватный режим / квота */
  }
}

function removeStorage(getter, key) {
  try {
    getter().removeItem(key);
  } catch (err) {
    /* noop */
  }
}

export function createScreenManager({
  screens,
  onScreenShown = null,
} = {}) {
  const startCfg = screens?.start || {};
  const contentCfg = screens?.content || {};
  const arCfg = screens?.ar || {};
  const privacyCfg = startCfg.privacy || {};

  const els = {
    ar: document.getElementById('ar-container'),
    start: document.getElementById('screen-start'),
    content: document.getElementById('screen-content'),
    startMount: document.getElementById('screen-start-mount'),
    contentMount: document.getElementById('screen-content-mount'),
    privacy: document.getElementById('privacyToast'),
    privacyText: document.getElementById('privacyToastText'),
    privacyLink: document.getElementById('privacyToastLink'),
    privacyClose: document.getElementById('privacyToastClose'),
    backBtn: document.getElementById('arBackBtn'),
    message: document.getElementById('appMessage'),
  };

  const hooks = {
    beforeEnterContent: null,
    enterAr: null,
    leaveAr: null,
    afterEnterAr: null,
  };

  let active = null;
  let arBusy = false;
  let messageTimer = null;

  // ---------- Privacy-тост ----------
  function isPrivacyDismissed() {
    if (!privacyCfg.dismissible) return false;
    const key = privacyCfg.storageKey || 'ar_privacy_toast_dismissed';
    return readStorage(() => localStorage, key) === '1';
  }

  function dismissPrivacy() {
    if (privacyCfg.dismissible) {
      const key = privacyCfg.storageKey || 'ar_privacy_toast_dismissed';
      writeStorage(() => localStorage, key, '1');
    }
    updatePrivacy();
  }

  function updatePrivacy() {
    if (!els.privacy) return;
    const visible = active === 'start'
      && privacyCfg.enabled !== false
      && !isPrivacyDismissed();
    els.privacy.hidden = !visible;
  }

  if (els.privacyText) els.privacyText.textContent = privacyCfg.text || '';
  if (els.privacyLink) {
    els.privacyLink.textContent = privacyCfg.linkText || 'политикой конфиденциальности';
    els.privacyLink.href = privacyCfg.href || './privacy.html';
  }
  if (els.privacyClose) {
    els.privacyClose.hidden = privacyCfg.dismissible === false;
    els.privacyClose.setAttribute('aria-label', privacyCfg.dismissLabel || 'Скрыть');
    els.privacyClose.textContent = '×';
    els.privacyClose.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      dismissPrivacy();
    });
  }

  // Запоминаем экран, с которого ушли на privacy.html, чтобы вернуться
  // на него же (и никогда не запускать камеру автоматически).
  document.addEventListener('click', (event) => {
    const path = typeof event.composedPath === 'function'
      ? event.composedPath()
      : [event.target];
    const link = path.find(
      (node) => node && node.tagName === 'A' && typeof node.href === 'string'
    );
    if (!link) return;
    let url;
    try {
      url = new URL(link.href, location.href);
    } catch (err) {
      return;
    }
    if (url.origin !== location.origin) return;
    if (!/\/privacy\.html$/i.test(url.pathname)) return;
    writeStorage(() => sessionStorage, RETURN_SCREEN_KEY, active || 'start');
    // Совместимость со старым механизмом reopenIntro (legacy-интро).
    writeStorage(() => sessionStorage, LEGACY_REOPEN_KEY, '1');
  });

  // ---------- Кнопка выхода из AR ----------
  if (els.backBtn) {
    els.backBtn.textContent = arCfg.backLabel || '←';
    els.backBtn.setAttribute('aria-label', 'Назад');
    els.backBtn.hidden = true;
    els.backBtn.addEventListener('click', () => {
      go(arCfg.backTarget || 'start');
    });
  }

  // ---------- Видимость слоёв ----------
  function applyActive() {
    if (els.start) els.start.hidden = active !== 'start';
    if (els.content) els.content.hidden = active !== 'content';
    if (els.ar) {
      els.ar.classList.toggle('ar-inactive', active !== 'ar');
      els.ar.setAttribute('aria-hidden', active === 'ar' ? 'false' : 'true');
    }
    if (els.backBtn) {
      els.backBtn.hidden = !(active === 'ar' && arCfg.backButton !== false);
    }
    updatePrivacy();
  }

  // ---------- Переходы ----------
  async function activate(target, meta = {}) {
    const previous = active;
    active = target;
    applyActive();
    try {
      onScreenShown?.(target, { previous, ...meta });
    } catch (err) {
      console.error('[screens] onScreenShown error:', err);
    }
  }

  async function go(name, ctx = {}) {
    const target = String(name || '').trim().toLowerCase();
    if (!SCREEN_NAMES.has(target)) {
      console.warn(`[screens] неизвестный экран "${name}"`);
      return false;
    }

    if (target === 'content' && !contentCfg.enabled) {
      console.warn('[screens] сценарий content отключён в конфиге');
      return false;
    }

    if (target === 'ar') {
      if (!arCfg.enabled) {
        console.warn('[screens] AR-сценарий отключён в конфиге');
        return false;
      }
      if (active === 'ar') return true;
      if (arBusy) return false;
      arBusy = true;
      try {
        const ok = typeof hooks.enterAr === 'function'
          ? await hooks.enterAr(ctx)
          : false;
        if (!ok) return false;
        await activate('ar', { via: 'enter-ar' });
        try {
          await hooks.afterEnterAr?.(ctx);
        } catch (err) {
          console.error('[screens] afterEnterAr error:', err);
        }
        return true;
      } finally {
        arBusy = false;
      }
    }

    if (target === active) return true;

    if (active === 'ar') {
      try {
        await hooks.leaveAr?.(ctx);
      } catch (err) {
        console.error('[screens] leaveAr error:', err);
      }
    }

    if (target === 'content' && typeof hooks.beforeEnterContent === 'function') {
      try {
        await hooks.beforeEnterContent(ctx);
      } catch (err) {
        console.error('[screens] beforeEnterContent error:', err);
      }
    }

    await activate(target, { via: ctx?.eventName || 'flow' });
    return true;
  }

  async function showInitial(name) {
    let target = SCREEN_NAMES.has(name) ? name : 'start';
    // Возврат с privacy.html никогда не запускает камеру сам:
    // если вернулись «в AR», показываем старт (камера — только по жесту).
    if (target === 'ar') target = 'start';
    if (target === 'content' && !contentCfg.enabled) target = 'start';
    if (target === 'content' && typeof hooks.beforeEnterContent === 'function') {
      try {
        await hooks.beforeEnterContent({ initial: true });
      } catch (err) {
        console.error('[screens] beforeEnterContent error:', err);
      }
    }
    await activate(target, { initial: true });
  }

  // ---------- Возврат с privacy.html ----------
  function consumeReturnScreen() {
    const value = readStorage(() => sessionStorage, RETURN_SCREEN_KEY);
    removeStorage(() => sessionStorage, RETURN_SCREEN_KEY);
    // В новом flow reopenIntro не нужен; убираем, чтобы не всплыл в legacy.
    removeStorage(() => sessionStorage, LEGACY_REOPEN_KEY);
    return value;
  }

  // ---------- Неблокирующее сообщение (ошибки камеры и т.п.) ----------
  function showMessage(text, ms = 4500) {
    if (!els.message) return;
    els.message.textContent = text;
    els.message.hidden = false;
    els.message.classList.add('show');
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      els.message.classList.remove('show');
      messageTimer = setTimeout(() => {
        els.message.hidden = true;
      }, 250);
    }, ms);
  }

  function hideMessage() {
    if (!els.message) return;
    clearTimeout(messageTimer);
    els.message.classList.remove('show');
    els.message.hidden = true;
  }

  // Возврат по history.back() может восстановить страницу из bfcache
  // (без повторного запуска app.js): в этом случае чистим служебные ключи,
  // чтобы они не «выстрелили» позже при обычной перезагрузке.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    removeStorage(() => sessionStorage, RETURN_SCREEN_KEY);
    removeStorage(() => sessionStorage, LEGACY_REOPEN_KEY);
  });

  // Начальное состояние: все слои скрыты до showInitial().
  if (els.start) els.start.hidden = true;
  if (els.content) els.content.hidden = true;
  if (els.privacy) els.privacy.hidden = true;
  if (els.ar) {
    els.ar.classList.add('ar-inactive');
    els.ar.setAttribute('aria-hidden', 'true');
  }

  return {
    hooks,
    els,
    go,
    showInitial,
    consumeReturnScreen,
    getActive: () => active,
    isArBusy: () => arBusy,
    showMessage,
    hideMessage,
    dismissPrivacy,
    isPrivacyVisible: () => !!els.privacy && !els.privacy.hidden,
    refreshPrivacy: updatePrivacy,
    getConfig: () => ({ start: startCfg, content: contentCfg, ar: arCfg, privacy: privacyCfg }),
  };
}
