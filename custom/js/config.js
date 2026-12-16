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
    button: 'ОК',
  },

  // === Камера ===
  camera: {
    facingMode: 'environment', // стартовая камера: 'environment' | 'user'
    cvWidth: 640,              // макс. ширина кадра для OpenCV
    cvHeight: 480,             // макс. высота кадра для OpenCV
  },

  // === HTML-контент (AR-PROMO content module) ===
  // false — content-carousel.js не подключается
  // true  — подключается и показывает slides (custom/js/content-carousel.js)
  carousel: true,

  // true  — HTML-оверлей следует за спроецированным объектом
  // false — фиксируется по центру экрана после размещения (как в AR-PROMO)
  carouselFollow: true,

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
  // scale — масштаб, rotation — поворот (рад), offset — смещение от точки тапа
  // animation — процедурная анимация из custom/assets/animations/<name>.js | 'none'
  // clip — имя glTF-анимации (если не задано — первая из файла)
  models: [
    {
      type: 'model',
      path: './custom/assets/models/gift.glb',
      scale: 0.5,
      rotation: { x: 0, y: 0, z: 0 },
      offset: { x: 0, y: 0, z: 0 },
      animation: 'giftBox',
      clip: '',
    },
  ],

  // Контактная тень под объектом (из Edge)
  shadow: {
    enabled: true,
    size: 0.8,
  },

  // Кнопки Debug / Copy Debug (диагностика из Edge).
  // В продакшене лучше false.
  debugTools: true,
};
