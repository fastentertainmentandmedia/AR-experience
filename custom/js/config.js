// ============================================================
// [FILE: custom/js/config.js]
// Конфиг заказчика. Меняется при копировании под нового клиента.
// Вся общая логика лежит в common/, здесь — только кастомизация.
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

  // === Триггер размещения объекта ===
  // mode:
  //   'tap'    — объект ставится по тапу на поверхность (как раньше);
  //   'auto'   — объект появляется сам в точке autoPoint (доли экрана)
  //              после запуска камеры и загрузки OpenCV;
  //   'marker' — объект появляется при обнаружении ArUco-метки.
  //              Метка — только триггер появления и начального положения:
  //              после размещения она больше не нужна, объект удерживает
  //              обычный LK + гомография + ORB-трекинг.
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

  // === HTML-контент (AR-PROMO content module) ===
  // false — content-carousel.js не подключается
  // true  — подключается и показывает slides (custom/js/content-carousel.js)
  carousel: false,

  // true  — HTML-оверлей следует за спроецированным объектом
  // false — фиксируется по центру экрана после размещения (как в AR-PROMO)
  carouselFollow: false,

  // true  — HTML-оверлей показывается сразу после размещения объекта
  // false — скрыт до действия `content: 'show' | 'toggle'` по тапу на 3D-объект
  contentAutoShow: false,

  // Смещение HTML-оверлея относительно объекта (CSS px)
  contentOffset: { x: 0, y: 0 },

  // Высота точки привязки HTML-оверлея над поверхностью (в мировых единицах),
  // чтобы карточка не перекрывала 3D-объект.
  contentAnchorHeight: 0.45,

  slides: [
    { title: 'Подарок', text: 'Наведите камеру и коснитесь стола, чтобы разместить объект.', color: '#b4653a' },
    { title: 'Свайп', text: 'Карточку можно листать свайпом или точками внизу.', color: '#6d27df' },
    { title: 'Фото', text: 'Кнопка затвора сохраняет снимок с фильтром и объектом.', color: '#2f8f6b' },
  ],

  // === Фильтр камеры ===
  // Пресеты в custom/assets/filters/<preset>.js:
  // 'none' | 'sepia' | 'mono' | 'neonAsia'
  filter: {
    preset: 'none',
  },

  // === Шейдер-оверлей на поверхности под объектом ===
  // Эффекты в custom/assets/overlays/<effect>.js:
  // 'none' | 'waterRipples' | 'pulseRing'
  overlay: {
    effect: 'waterRipples',
    color: '#6d27df',
    size: 1.2,
    offset: { x: 0, y: 0.02, z: 0 },
    rotation: 0,
  },

  // === Модели / изображения на поверхности ===
  // Можно задать один `model` или массив `models`.
  // type: 'model' — GLB/GLTF (GLTFLoader + DRACO), 'image' — PNG/JPG плоскость
  // id — имя объекта (для show/hide/toggle по тапу на другой объект)
  // visible — показывать ли объект сразу после размещения (по умолчанию true)
  // autoplay — запускать ли glTF-анимацию сразу (по умолчанию true)
  // scale — масштаб, rotation — поворот (рад), offset — смещение от точки тапа
  // animation — процедурная анимация из custom/assets/animations/<name>.js | 'none'
  // clip — имя glTF-анимации (если не задано — первая из файла)
  //
  // tap — действие при тапе по виртуальному объекту (Raycaster):
  //   false — объект не кликабельный;
  //   не задано — перезапуск анимации объекта;
  //   { animation: 'ИмяКлипа' | '' ,  // '' / true — текущий или первый клип / проц. анимация
  //     show: ['id'],                 // показать другие объекты
  //     hide: ['id'],                 // скрыть другие объекты
  //     toggle: ['id'],               // переключить видимость других объектов
  //     content: 'next' | 'prev' | 'toggle' | 'show' | 'hide' | 0 } // HTML-оверлей (номер слайда)
  models: [
    {
      id: 'gift',
      type: 'model',
      path: './custom/assets/models/gift.glb',
      scale: 0.5,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
      animation: 'giftBox',
      clip: '',
      tap: {
        animation: 'spin',
        content: 'next',
      },
    },
  ],

  // Контактная тень под объектом (из Edge)
  shadow: {
    enabled: false,
    size: 0.8,
  },

  // Кнопки Debug / Copy Debug (диагностика из Edge).
  // В продакшене лучше false.
  debugTools: false,
};
