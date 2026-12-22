// ============================================================
// [FILE: custom/assets/html/promo/content.js]
// Универсальная промо-карточка. Один и тот же элемент content
// можно показывать и в сценарии 1 (page-режим, без камеры), и в
// AR-сценарии (attach: 'screen', поверх камеры).
//
// data: {
//   badge: 'Новинка',
//   title: 'Заголовок',
//   text: 'Текст карточки',
//   items: ['Пункт 1', 'Пункт 2'],        // необязательный список
//   close: true,                           // кнопка ×
//   closeEvent: 'dismiss',                 // по умолчанию dismiss
//   closeTarget: 'promo',                  // data-ar-target кнопки ×
//   actions: [
//     { label: 'Открыть в AR', event: 'open', target: 'ar' },
//     { label: 'Закрыть', event: 'dismiss', target: 'promo' },
//   ],
// }
// ============================================================

export function createContent({ container, data = {}, asset }) {
  const card = container.querySelector('.promo');
  const closeBtn = container.querySelector('.promo__close');
  const badgeEl = container.querySelector('.promo__badge');
  const titleEl = container.querySelector('.promo__title');
  const textEl = container.querySelector('.promo__text');
  const listEl = container.querySelector('.promo__list');
  const actionsEl = container.querySelector('.promo__actions');

  if (badgeEl) {
    const badge = data.badge !== undefined && data.badge !== null ? String(data.badge) : '';
    badgeEl.textContent = badge;
    badgeEl.hidden = !badge.trim();
  }

  if (titleEl) {
    titleEl.textContent = data.title !== undefined && data.title !== null
      ? String(data.title)
      : '';
    titleEl.hidden = !titleEl.textContent.trim();
  }

  if (textEl) {
    textEl.textContent = data.text !== undefined && data.text !== null ? String(data.text) : '';
    textEl.hidden = !textEl.textContent.trim();
  }

  if (listEl) {
    listEl.textContent = '';
    const items = Array.isArray(data.items) ? data.items : [];
    for (const item of items) {
      if (item === undefined || item === null || item === '') continue;
      const li = document.createElement('li');
      if (typeof item === 'string' || typeof item === 'number') {
        li.textContent = String(item);
      } else if (typeof item === 'object') {
        li.textContent = String(item.text ?? item.label ?? '');
      }
      if (li.textContent.trim()) listEl.appendChild(li);
    }
    listEl.hidden = listEl.childElementCount === 0;
  }

  if (card && data.image) {
    const raw = String(data.image).trim();
    if (raw) {
      const img = document.createElement('img');
      img.className = 'promo__image';
      img.alt = String(data.imageAlt || '');
      img.loading = 'lazy';
      img.src = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|\.)/i.test(raw)
        ? raw
        : (typeof asset === 'function' ? asset(raw) : raw);
      const titleNode = card.querySelector('.promo__title');
      card.insertBefore(img, titleNode || null);
    }
  }

  if (closeBtn) {
    const visible = data.close === true || data.close === undefined && data.closeBtn === true;
    closeBtn.hidden = !visible;
    if (visible) {
      closeBtn.dataset.arEvent = String(data.closeEvent || 'dismiss');
      if (data.closeTarget) closeBtn.dataset.arTarget = String(data.closeTarget);
    }
  }

  if (actionsEl) {
    actionsEl.textContent = '';
    const actions = Array.isArray(data.actions) ? data.actions : [];
    for (const action of actions) {
      if (!action || typeof action !== 'object' || action.hidden === true) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'promo__btn';
      if (action.variant) {
        button.classList.add(`promo__btn--${String(action.variant)}`);
      }
      button.textContent = String(action.label ?? action.value ?? '');
      button.dataset.arEvent = String(action.event || 'open');
      if (action.target !== undefined && action.target !== null) {
        button.dataset.arTarget = String(action.target);
      }
      if (action.value !== undefined && action.value !== null) {
        button.dataset.arValue = String(action.value);
      }
      actionsEl.appendChild(button);
    }
    actionsEl.hidden = actionsEl.childElementCount === 0;
  }

  return {};
}
