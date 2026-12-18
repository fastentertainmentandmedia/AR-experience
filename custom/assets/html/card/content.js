// ============================================================
// [FILE: custom/assets/html/card/content.js]
// Универсальная карточка, управляемая данными из config.js:
//
// data: {
//   title: 'Заголовок',
//   text: 'Текст',
//   close: true,                 // кнопка ×; false — скрыть
//   closeEvent: 'dismiss',       // по умолчанию dismiss
//   actions: [
//     { label: 'Sepia', event: 'select', value: 'sepia' },
//     { label: 'Закрыть', event: 'dismiss' },
//   ],
//   selects: [
//     {
//       label: 'Фильтр',
//       event: 'select',
//       value: 'sepia',
//       options: [
//         { label: 'Нет', value: 'none' },
//         { label: 'Sepia', value: 'sepia' },
//       ],
//     },
//   ],
// }
//
// Кнопки отправляют click, select/input/textarea — change.
// Событие уходит в flow как <event>:<id> с payload { value, ... }.
// ============================================================

export function createContent({ container, data = {} }) {
  const card = container.querySelector('.ar-card');
  const closeBtn = container.querySelector('.ar-card-close');
  const titleEl = container.querySelector('.ar-card-title');
  const textEl = container.querySelector('.ar-card-text');
  const selectsEl = container.querySelector('.ar-card-selects');
  const actionsEl = container.querySelector('.ar-card-actions');

  if (card && data.ariaLabel) card.setAttribute('aria-label', String(data.ariaLabel));

  const title = data.title !== undefined && data.title !== null ? String(data.title) : '';
  const text = data.text !== undefined && data.text !== null ? String(data.text) : '';

  if (titleEl) {
    titleEl.textContent = title;
    titleEl.hidden = !title;
  }
  if (textEl) {
    textEl.textContent = text;
    textEl.hidden = !text;
  }

  if (closeBtn) {
    const visible = data.close !== false;
    closeBtn.hidden = !visible;
    if (visible) {
      closeBtn.dataset.arEvent = String(data.closeEvent || 'dismiss');
      if (data.closeTarget) closeBtn.dataset.arTarget = String(data.closeTarget);
    }
  }

  if (selectsEl) {
    selectsEl.textContent = '';
    const list = Array.isArray(data.selects)
      ? data.selects
      : (data.select ? [data.select] : []);

    for (const selectCfg of list) {
      if (!selectCfg || typeof selectCfg !== 'object') continue;

      const wrap = document.createElement('label');
      wrap.className = 'ar-card-select-wrap';

      const label = document.createElement('span');
      label.className = 'ar-card-select-label';
      label.textContent = String(selectCfg.label ?? '');
      wrap.appendChild(label);

      const select = document.createElement('select');
      select.className = 'ar-card-select';
      select.dataset.arEvent = String(selectCfg.event || 'select');
      if (selectCfg.target) select.dataset.arTarget = String(selectCfg.target);
      if (selectCfg.on) select.dataset.arOn = String(selectCfg.on);

      const options = Array.isArray(selectCfg.options) ? selectCfg.options : [];
      for (const optionCfg of options) {
        const option = document.createElement('option');
        if (typeof optionCfg === 'string') {
          option.value = optionCfg;
          option.textContent = optionCfg;
        } else {
          option.value = String(optionCfg?.value ?? '');
          option.textContent = String(optionCfg?.label ?? optionCfg?.value ?? '');
        }
        select.appendChild(option);
      }

      if (selectCfg.value !== undefined && selectCfg.value !== null) {
        select.value = String(selectCfg.value);
      }

      wrap.appendChild(select);
      selectsEl.appendChild(wrap);
    }
  }

  if (actionsEl) {
    actionsEl.textContent = '';
    const actions = Array.isArray(data.actions) ? data.actions : [];
    for (const action of actions) {
      if (!action || typeof action !== 'object' || action.hidden === true) continue;

      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = String(action.label ?? action.value ?? '');
      button.dataset.arEvent = String(action.event || 'select');
      if (action.target) button.dataset.arTarget = String(action.target);
      if (action.value !== undefined && action.value !== null) {
        button.dataset.arValue = String(action.value);
      }
      if (action.on) button.dataset.arOn = String(action.on);
      actionsEl.appendChild(button);
    }
  }

  return {};
}
