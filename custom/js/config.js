// ============================================================
// [FILE: custom/js/config.js]
// Конфиг заказчика. Меняется при копировании под нового клиента.
// Вся общая логика лежит в common/, здесь — только кастомизация.
//
// Сценарий описывается декларативно:
//   content — реестр элементов (модель, HTML, видео, фильтр, эффект);
//   flow    — правила «событие -> условия -> действия».
//
// Старый формат (models, model, filter, overlay, carousel, slides,
// models[].tap) тоже поддерживается и автоматически превращается
// в такие же элементы и правила (см. common/js/flow/normalize-config.js).
// ============================================================

export const APP_CONFIG = {
  name: 'WebAR Витрина',

  // Для отладки/демонстрации: true — интро-модалка не показывается.
  // В продакшене должно быть false.
  skipIntro: false,

  // === Стартовая модалка (privacy.html остаётся в index.html) ===
  intro: {
    title: 'WebAR Витрина',
    text: 'Наведите камеру на поверхность и коснитесь её, чтобы разместить объект.',
    // Тексты для автоматических режимов размещения (placement.mode).
    // Если не заданы — используется text.
    autoText: 'Наведите камеру на текстурированную поверхность — объект появится автоматически.',
    markerText: 'Наведите камеру на ArUco-метку — объект появится автоматически.',
    button: 'ОК',
  },

  // === Камера ===
  camera: {
    facingMode: 'environment', // стартовая камера: 'environment' | 'user'
    cvWidth: 640,              // макс. ширина кадра для OpenCV
    cvHeight: 480,             // макс. высота кадра для OpenCV
  },

  // === Триггер размещения (создаёт якорь и событие placed) ===
  // mode:
  //   'tap'    — якорь ставится по тапу на поверхность;
  //   'auto'   — якорь ставится сам в точке autoPoint (доли экрана);
  //   'marker' — якорь ставится при обнаружении ArUco-метки.
  // Что показать/запустить после размещения — решает flow.placed.
  placement: {
    mode: 'marker',

    // Разрешить ручное переразмещение тапом по поверхности в режимах auto/marker
    // (в режиме tap размещение тапом работает всегда)
    allowTap: false,

    // Точка авто-размещения для mode: 'auto' (доли ширины/высоты контейнера)
    autoPoint: { x: 0.5, y: 0.62 },
    retryMs: 500,

    // ArUco-метка для mode: 'marker'.
    // Словари: DICT_4X4_50, DICT_4X4_100, DICT_4X4_250, DICT_5X5_50, ...
    // (полный список — в common/js/tracking/marker-detector.js).
    marker: {
      dictionary: 'DICT_4X4_50',
      id: 0,              // номер метки; null или 'any' — любая из словаря
      confirmFrames: 2,   // сколько сканов подряд метка должна быть видна
      scanIntervalMs: 120,
      minSize: 24,        // минимальная сторона метки в пикселях CV-кадра
    },
  },

  // === Элементы контента ===
  // id — имя элемента для flow. Поддерживаемые type:
  //   'model'  — GLB/GLTF (GLTFLoader + DRACO)
  //   'image'  — PNG/JPG плоскость на поверхности
  //   'html'   — HTML-шаблон (custom/js/content/<template>.js) или html-строка
  //   'video'  — <video> поверх AR-сцены
  //   'filter' — фильтр камеры (custom/assets/filters/<preset>.js)
  //   'effect' — шейдер-эффект на поверхности (custom/assets/overlays/<effect>.js)
  /*
  content: {
    gift: {
      type: 'model',
      path: './custom/assets/models/gift.glb',
      scale: 0.5,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
      // Дефолтная процедурная анимация (цикл) из
      // custom/assets/animations/<name>.js | 'none'.
      animation: 'giftBox',
      // Дефолтный glTF-клип (если не задано — первая из файла)
      clip: '',
      // Разовые анимации для flow ({ animate: [id, name] }) подгружаются
      // автоматически из custom/assets/animations/<name>.js.
    },
*/
  content: {
      rocket: {
        type: 'video',
        src: './custom/assets/video/rocket.mp4', // не path, и нужен слэш после точки
        attach: 'anchor',        // важно: по умолчанию видео ставится по центру экрана
        anchorHeight: 0.45,      // высота привязки над поверхностью
        offset: { x: 0, y: 0 },  // CSS-пиксели от якоря
        width: 320,              // или 'min(80vw, 420px)'
        height: 180,             // опционально
        radius: 16,              // опционально
        muted: true,             // для автозапуска на мобильных лучше true
        loop: true,
        autoplay: true,
        controls: false,
        className: 'rocket-video',
  },


    ripples: {
      type: 'effect',
      effect: 'waterRipples', // custom/assets/overlays/<effect>.js | 'none'
      color: '#6d27df',
      size: 1.2,
      offset: { x: 0, y: 0.02, z: 0 },
      rotation: 0,
    },

    giftInfo: {
      type: 'html',
      // Имя файла custom/js/content/gift-info.js (экспорт createContent).
      // Можно вместо шаблона задать html: '<разметка>'.
      template: 'gift-info',
      attach: 'anchor',       // 'anchor' — следовать за якорем | 'screen' — экран
      anchorHeight: 0.45,     // высота точки привязки над поверхностью
      offset: { x: 0, y: -10 },
    },

    // Фильтры камеры (custom/assets/filters/<preset>.js):
    // 'sepia' | 'mono' | 'neonAsia'. Активным может быть только один.
    sepia: { type: 'filter', preset: 'sepia' },
    mono: { type: 'filter', preset: 'mono' },
    neonAsia: { type: 'filter', preset: 'neonAsia' },
  },

  // === Сценарий: событие -> условия (when) -> действия (do) ===
  // События:
  //   placed                     — якорь размещён;
  //   tap:<id>                   — тап по 3D-объекту;
  //   select:<id> {value}        — клик по HTML-элементу data-ar-event="select";
  //   dismiss:<id>               — клик по HTML-элементу data-ar-event="dismiss";
  //   finish:<id>                — завершилась разовая анимация;
  //   ended:<id>                 — завершилось видео;
  //   * / префикс:*              — wildcard-правила.
  // Действия:
  //   show / hide / toggle       — [id] или 'id';
  //   animate                    — [id, имя_анимации] ('' — перезапуск дефолтной);
  //   filter                     — preset/id фильтра или 'none';
  //   slide / next / prev        — управление каруселью (HTML-шаблон);
  //   command                    — [id, команда, payload?] для адаптера;
  //   delay                      — пауза, мс;
  //   emit                       — [событие, payload?];
  //   call                       — вызов custom-действия из config.actions;
  //   sequence / parallel        — вложенные блоки действий.

  /*
  flow: {
    placed: [
      { show: ['gift', 'ripples'] },
    ],

    'tap:gift': [
      { animate: ['gift', 'jump-spin'] },
      { toggle: 'giftInfo' },
    ],

    'dismiss:giftInfo': [
      { hide: 'giftInfo' },
    ],
*/
  flow: {
    placed: [
      { show: ['rocket'] },
    ],

    // Ветвление по значению из HTML-кнопки (data-ar-value).
    'select:giftInfo': [
      { when: { value: 'sepia' }, do: { filter: 'sepia' } },
      { when: { value: 'mono' }, do: { filter: 'mono' } },
      { when: { value: 'neonAsia' }, do: { filter: 'neonAsia' } },
      { when: { value: 'none' }, do: { filter: 'none' } },
    ],

    // Пример реакции на окончание разовой анимации (раскомментируйте):
    // 'finish:gift': [{ emit: ['gift-animation-finished'] }],
    //
    // Пример кастомного действия (сложная логика — в custom/, не в конфиге):
    // 'select:giftInfo': [
    //   { when: { value: 'special' }, do: { call: 'openSpecial' } },
    // ],
  },

  // Custom-действия для { call: 'имя' }. Функция получает
  // { runtime, services, event, eventPayload, payload, action }.
  actions: {
    // openSpecial({ services, runtime }) {
    //   services.tracker.reset();
    //   runtime.executeActions([{ hide: 'giftInfo' }]);
    // },
  },

  // === Контактная тень под объектом ===
  shadow: {
    enabled: false,
    size: 0.8,
  },

  // Кнопки Debug / Copy Debug (диагностика из Edge).
  // В продакшене лучше false.
  debugTools: false,
};
