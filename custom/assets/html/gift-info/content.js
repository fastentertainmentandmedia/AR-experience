// ============================================================
// [FILE: custom/assets/html/gift-info/content.js]
// Логика пакета gift-info.
//
// Контракт: createContent(ctx) возвращает опциональные хуки
// show/hide/update/command/dispose.
// Данные из config.js приходят в ctx.data:
//   {
//     title: 'Подарок готов!',
//     text: '...',
//     actions: [
//       { label: 'Sepia', event: 'select', value: 'sepia' },
//       { label: 'Закрыть', event: 'dismiss' },
//     ],
//   }
// Кнопки создаются с data-ar-event — FlowRuntime сам отправит
// событие в сценарий (select:<id>, dismiss:<id> и т.д.).
// ============================================================

const DEFAULT_TITLE = 'Подарок готов!';
const DEFAULT_TEXT = 'Нажмите на подарок ещё раз — он подпрыгнет.';
const DEFAULT_ACTIONS = [
  { label: 'Без фильтра', event: 'select', value: 'none' },
  { label: 'Sepia', event: 'select', value: 'sepia' },
  { label: 'Ч/Б', event: 'select', value: 'mono' },
  { label: 'Neon', event: 'select', value: 'neonAsia' },
];

export function createContent({ container, data = {} }) {
  const titleEl = container.querySelector('.gift-info-title');
  const textEl = container.querySelector('.gift-info-text');
  const actionsEl = container.querySelector('.gift-info-actions');

  if (titleEl) titleEl.textContent = data.title ?? DEFAULT_TITLE;
  if (textEl) textEl.textContent = data.text ?? DEFAULT_TEXT;

  const actions = Array.isArray(data.actions) ? data.actions : DEFAULT_ACTIONS;
  if (actionsEl) {
    actionsEl.textContent = '';
    for (const action of actions) {
      if (!action || typeof action !== 'object') continue;
      if (action.hidden === true) continue;

      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = String(action.label ?? action.value ?? '');
      button.dataset.arEvent = String(action.event || 'select');
      if (action.target) button.dataset.arTarget = String(action.target);
      if (action.value !== undefined && action.value !== null) {
        button.dataset.arValue = String(action.value);
      }
      actionsEl.appendChild(button);
    }
  }

  return {};
}
