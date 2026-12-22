// ============================================================
// [FILE: custom/assets/html/start/content.js]
// Логика стартового экрана.
//
// Данные из APP_CONFIG.screens.start.data:
//   title, subtitle, note, logo, logoAlt,
//   buttons: [{ id, label, event, target, variant, hidden, ... }]
//
// Кнопки рендерятся с data-ar-event / data-ar-target, поэтому клики
// уходят в flow стартового экрана (screens.start.flow):
//   { event: 'open', target: 'content' } -> open:content -> screen: content
//   { event: 'open', target: 'ar' }      -> open:ar      -> screen: ar
// Можно задать свой flow, например { event: 'start', target: 'ar' }.
//
// «Кнопка 2» (переход в AR) скрывается, если:
//   - screens.ar.enabled === false;
//   - screens.start.showArButton === false;
//   - screens.ar.hideButtonOnStart === true;
//   - data.hideArButton === true.
// ============================================================

const DEFAULT_BUTTONS = [
  { id: 'content', label: 'Кнопка 1', event: 'open', target: 'content' },
  { id: 'ar', label: 'Кнопка 2', event: 'open', target: 'ar' },
];

function isArButton(btn) {
  const target = String(btn?.target ?? '').toLowerCase();
  const id = String(btn?.id ?? '').toLowerCase();
  const role = String(btn?.role ?? '').toLowerCase();
  return target === 'ar' || id === 'ar' || role === 'ar';
}

function isContentButton(btn) {
  const target = String(btn?.target ?? '').toLowerCase();
  const id = String(btn?.id ?? '').toLowerCase();
  const role = String(btn?.role ?? '').toLowerCase();
  return target === 'content' || id === 'content' || role === 'content';
}

function resolveLogoSrc(value, asset) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|\.)/i.test(raw)) return raw;
  return typeof asset === 'function' ? asset(raw) : raw;
}

export function createContent({ container, data = {}, config = {}, asset }) {
  const titleEl = container.querySelector('.start-screen__title');
  const subtitleEl = container.querySelector('.start-screen__subtitle');
  const noteEl = container.querySelector('.start-screen__note');
  const buttonsEl = container.querySelector('.start-screen__buttons');
  const logoEl = container.querySelector('.start-screen__logo');

  const screensCfg = config?.screens && typeof config.screens === 'object' ? config.screens : {};
  const hideAr = data.hideArButton === true
    || data.arEnabled === false
    || screensCfg.ar?.enabled === false
    || screensCfg.ar?.hideButtonOnStart === true
    || screensCfg.start?.showArButton === false;
  const hideContent = data.hideContentButton === true
    || screensCfg.content?.enabled === false
    || screensCfg.start?.showContentButton === false;

  if (titleEl) {
    titleEl.textContent = String(
      data.title !== undefined ? data.title : (config?.name || 'WebAR')
    );
  }
  if (subtitleEl) {
    const subtitle = data.subtitle !== undefined
      ? data.subtitle
      : 'Выберите, что хотите открыть';
    subtitleEl.textContent = String(subtitle);
    subtitleEl.hidden = !String(subtitle).trim();
  }

  if (logoEl) {
    const src = resolveLogoSrc(data.logo, asset);
    if (src) {
      logoEl.alt = String(data.logoAlt || '');
      logoEl.src = src;
      logoEl.hidden = false;
      logoEl.addEventListener('error', () => { logoEl.hidden = true; }, { once: true });
    } else {
      logoEl.hidden = true;
    }
  }

  if (noteEl) {
    const note = data.note !== undefined ? String(data.note) : '';
    noteEl.textContent = note;
    noteEl.hidden = !note.trim();
  }

  if (buttonsEl) {
    buttonsEl.textContent = '';
    const buttons = Array.isArray(data.buttons) ? data.buttons : DEFAULT_BUTTONS;
    for (const btn of buttons) {
      if (!btn || typeof btn !== 'object') continue;
      if (btn.hidden === true) continue;
      if (hideAr && isArButton(btn)) continue;
      if (hideContent && isContentButton(btn)) continue;

      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'start-screen__btn';
      if (btn.variant) el.classList.add(`start-screen__btn--${String(btn.variant)}`);
      if (btn.id !== undefined && btn.id !== null) el.dataset.buttonId = String(btn.id);
      el.textContent = String(btn.label ?? btn.text ?? '');
      el.dataset.arEvent = String(btn.event || 'open');
      if (btn.target !== undefined && btn.target !== null) {
        el.dataset.arTarget = String(btn.target);
      }
      if (btn.value !== undefined && btn.value !== null) {
        el.dataset.arValue = String(btn.value);
      }
      buttonsEl.appendChild(el);
    }
    if (buttonsEl.childElementCount === 0) {
      buttonsEl.hidden = true;
    }
  }

  return {};
}
