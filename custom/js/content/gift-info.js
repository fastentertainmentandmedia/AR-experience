// ============================================================
// [FILE: custom/js/content/gift-info.js]
// Пример HTML-шаблона для элемента content типа 'html'.
//
// Контракт: экспортирует createContent(ctx) и возвращает объект с
// опциональными хуками show/hide/update/command/dispose.
// Интерактивные элементы размечены data-ar-event / data-ar-target /
// data-ar-value — FlowRuntime сам превращает клики в события сценария:
//   data-ar-event="dismiss" data-ar-target="giftInfo" -> dismiss:giftInfo
//   data-ar-event="select"  data-ar-target="giftInfo" data-ar-value="sepia"
//                                                     -> select:giftInfo { value: 'sepia' }
// ============================================================

export function createContent({ container }) {
  container.innerHTML = `
    <div class="gift-info" role="dialog" aria-label="Информация о подарке">
      <button
        class="gift-info-close"
        type="button"
        aria-label="Закрыть"
        data-ar-event="dismiss"
        data-ar-target="giftInfo"
      >×</button>
      <strong>Подарок готов!</strong>
      <span>Нажмите на подарок ещё раз — он подпрыгнет.</span>
      <div class="gift-info-actions">
        <button type="button" data-ar-event="select" data-ar-target="giftInfo" data-ar-value="none">Без фильтра</button>
        <button type="button" data-ar-event="select" data-ar-target="giftInfo" data-ar-value="sepia">Sepia</button>
        <button type="button" data-ar-event="select" data-ar-target="giftInfo" data-ar-value="mono">Ч/Б</button>
        <button type="button" data-ar-event="select" data-ar-target="giftInfo" data-ar-value="neonAsia">Neon</button>
      </div>
    </div>
  `;

  return {};
}
