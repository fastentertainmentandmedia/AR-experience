// ============================================================
// [FILE: common/js/intro-modal.js]
// Логика интро-модалки.
// Показывает модалку при первом заходе ИЛИ если пользователь
// вернулся с privacy.html (флаг reopenIntro в sessionStorage).
// Для дебага: skipIntro = true в custom/js/config.js
// Текст модалки можно переопределить через config.intro.
// ============================================================

export function initIntroModal({ skip = false, intro = null, onClose } = {}) {
  const backdrop = document.getElementById('introBackdrop');
  const okBtn = document.getElementById('introOkBtn');
  const privacyLink = document.getElementById('privacyLink');

  // Тексты из конфига заказчика (если заданы)
  if (intro) {
    const titleEl = document.getElementById('introTitle');
    const textEl = document.getElementById('introText');
    const btnEl = document.getElementById('introOkBtn');
    if (intro.title && titleEl) titleEl.textContent = intro.title;
    if (intro.text && textEl) textEl.textContent = intro.text;
    if (intro.button && btnEl) btnEl.textContent = intro.button;
  }

  if (!backdrop || !okBtn) return { shown: false };

  // Флаг «вернулись с privacy.html» — приоритетнее skip.
  let reopen = false;
  try {
    reopen = sessionStorage.getItem('reopenIntro') === '1';
    if (reopen) sessionStorage.removeItem('reopenIntro');
  } catch (e) {}

  if (!reopen && skip) {
    console.log('[intro] skipIntro=true — модалка не показана');
    return { shown: false };
  }

  backdrop.hidden = false;

  okBtn.addEventListener('click', () => {
    backdrop.hidden = true;
    onClose?.();
  });

  if (privacyLink) {
    privacyLink.addEventListener('click', () => {
      try { sessionStorage.setItem('reopenIntro', '1'); } catch (e) {}
    });
  }

  return { shown: true };
}
