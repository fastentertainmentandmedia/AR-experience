// ============================================================
// [FILE: common/js/loading-screen.js]
// Экран загрузки: показывается с момента перехода на страницу
// и до интро-модалки, пока в фоне грузятся OpenCV и контент.
//
// Разметка (#loadingScreen) уже есть в index.html, поэтому экран
// виден сразу при отрисовке страницы. Здесь применяются настройки
// из APP_CONFIG.loading (картинка/текст), плавное скрытие и повторный
// показ (например, «Готовим камеру…», если OpenCV ещё не готов).
// Внешний вид и CSS-анимации — в custom/css/loading-screen.css.
// ============================================================

const DEFAULT_TEXT = 'Загрузка…';
const HIDE_FALLBACK_MS = 600;

export function initLoadingScreen({ config = null } = {}) {
  const element = document.getElementById('loadingScreen');
  if (!element) {
    return {
      element: null,
      hide: () => Promise.resolve(),
      show: () => {},
      setText: () => {},
      isVisible: () => false,
    };
  }

  const cfg = config && typeof config === 'object' ? config : {};
  const imageEl = document.getElementById('loadingImage');
  const textEl = document.getElementById('loadingText');

  // Отключённый экран загрузки: сразу убираем разметку.
  if (cfg.enabled === false) {
    element.hidden = true;
    return {
      element,
      hide: () => Promise.resolve(),
      show: () => {},
      setText: () => {},
      isVisible: () => false,
    };
  }

  function setText(value) {
    if (!textEl) return;
    const text = value === undefined || value === null ? DEFAULT_TEXT : String(value);
    textEl.textContent = text;
    textEl.hidden = text.length === 0;
  }

  // Текст из конфига заказчика (если задан).
  if (cfg.text !== undefined) setText(cfg.text);

  // Картинка (PNG/SVG) из конфига; при ошибке загрузки прячем её,
  // чтобы не показывать иконку битого изображения.
  if (imageEl) {
    const src = typeof cfg.image === 'string' ? cfg.image.trim() : '';
    if (src) {
      imageEl.alt = typeof cfg.imageAlt === 'string' ? cfg.imageAlt : '';
      imageEl.hidden = false;
      imageEl.addEventListener(
        'error',
        () => {
          imageEl.hidden = true;
        },
        { once: true }
      );
      imageEl.src = src;
    } else {
      imageEl.hidden = true;
    }
  }

  let visible = true;
  // Номер текущего hide-цикла: show() увеличивает его, чтобы
  // запоздавший finish от прошлого hide() не спрятал экран.
  let hideToken = 0;

  /**
   * Показать экран загрузки (в т.ч. повторно после скрытия).
   * Отменяет незавершённый fade-out.
   */
  function show(text) {
    if (text !== undefined) setText(text);
    hideToken++;
    element.classList.remove('is-hiding');
    element.hidden = false;
    visible = true;
  }

  /**
   * Плавно скрыть экран загрузки.
   * Повторные вызовы возвращают тот же результат; после fade-out
   * элемент получает hidden и убирается из accessibility-дерева.
   * @returns {Promise<void>}
   */
  function hide() {
    if (!visible) return Promise.resolve();
    visible = false;
    const token = ++hideToken;

    return new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        element.removeEventListener('transitionend', onTransitionEnd);
        if (token !== hideToken) {
          // Пока шёл fade-out, экран успели показать снова.
          resolve();
          return;
        }
        element.classList.remove('is-hiding');
        element.hidden = true;
        resolve();
      };
      const onTransitionEnd = (event) => {
        if (event.target === element) finish();
      };

      element.addEventListener('transitionend', onTransitionEnd);
      // requestAnimationFrame, чтобы класс точно применился после
      // первичной отрисовки, и CSS-переход сработал.
      requestAnimationFrame(() => {
        if (token === hideToken) element.classList.add('is-hiding');
      });
      // Фолбэк: если анимации отключены (prefers-reduced-motion) или
      // transitionend не пришёл — скрываем по таймеру.
      setTimeout(finish, HIDE_FALLBACK_MS);
    });
  }

  return {
    element,
    hide,
    show,
    setText,
    isVisible: () => visible,
  };
}
