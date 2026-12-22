export const APP_CONFIG = {
  name: 'WebAR-сцена',
  skipIntro: false,
  loading: {
    enabled: true,
    image: './custom/assets/images/logo.png',
    imageAlt: 'Загрузка',
    text: 'Загрузка…',
  },
  intro: {
    title: 'Наведите камеру на метку',
    text: 'Наведите камеру на метку',
    autoText: 'Наведите камеру на метку',
    markerText: 'Наведите камеру на метку',
    button: 'ОК'
  },
  camera: { cvWidth: 640, cvHeight: 480 },
  placement: {
    mode: 'marker',
    allowTap: false,
    autoPoint: { x: 0.5, y: 0.62 },
    retryMs: 500,
    marker: {
      dictionary: 'DICT_4X4_50',
      id: 0,
      confirmFrames: 2,
      scanIntervalMs: 120,
      minSize: 24
    }
  },
  content: {
    pine: {
      type: 'model',
      path: './custom/assets/models/pine.glb',
      scale: 0.13,
      offset: { x: 0, y: 0.04, z: 0 },
      zOrder: 20,
      visible: false
    },
    glow: {
      type: 'effect',
      effect: 'glow',
      color: '#18af36',
      intensity: 1.6,
      size: 1.1,
      falloff: 3.8,
      core: 0.66,
      pulse: 0.08,
      pulseSpeed: 2,
      spill: 0.32,
      spillRange: 0.3,
      offset: { x: 0, y: 0.02, z: 0 },
      zOrder: 21,
      visible: false
    },
    info: {
      type: 'html',
      template: 'gift-info',
      data: {
        title: 'Подарок',
        text: 'Вы нашли подарок!',
        actions: [{ label: 'Закрыть', event: 'dismiss' }]
      },
      attach: 'screen',
      anchorHeight: 0.45,
      offset: { x: 0, y: -10 },
      zOrder: 5,
      visible: false
    },
    // Общий элемент для сценария 1 (страница без камеры) и AR-сценария
    // (screens.content.items + flow dismiss:info → show promo).
    promo: {
      type: 'html',
      template: 'promo',
      data: {
        badge: 'Промо',
        title: 'Добро пожаловать!',
        text: 'Этот блок открывается и как самостоятельная страница (Кнопка 1), и внутри AR-сценария (после закрытия подсказки о подарке).',
        items: [
          'Сценарий 1 работает без камеры',
          'Сценарий 2 наводит камеру на метку',
          'Карточка общая для обоих сценариев'
        ],
        actions: [
          { label: 'Открыть в AR', event: 'open', target: 'ar' },
          { label: 'Закрыть', event: 'dismiss', target: 'promo', variant: 'secondary' }
        ]
      },
      follow: false,
      at: { x: 0.5, y: 0.5 },
      zOrder: 7,
      visible: false
    },
    gift: {
      type: 'model',
      path: './custom/assets/models/ball.glb',
      scale: 0.24,
      animation: 'giftBox',
      offset: { x: 0.32, y: -0.56, z: 0 },
      zOrder: 20,
      visible: false
    }
  },
  flow: {
    start: [{ show: ['pine', 'glow'] }],
    'tap:pine': [{ show: 'gift' }],
    'tap:gift': [
      { animate: ['gift', 'jump-spin'] },
      { show: 'info' }
    ],
    'finish:gift': [{ hide: 'gift' }],
    'dismiss:info': [{ hide: 'info' }, { show: 'promo' }],
    'dismiss:promo': [{ hide: 'promo' }]
  },
  // ===== Многоэкранный сценарий =====
  // start (кнопки заказчика + privacy-тост) → content (сценарий 1, без камеры)
  // или ar (сценарий 2, камера + трекинг). Чтобы отключить новый поток и
  // вернуться к старой схеме «интро-модалка → камера», уберите секцию screens
  // или укажите screens: { enabled: false }.
  screens: {
    start: {
      template: 'start',
      data: {
        title: 'WebAR-сцена',
        subtitle: 'Выберите, что хотите открыть',
        buttons: [
          { id: 'content', label: 'Кнопка 1', event: 'open', target: 'content' },
          { id: 'ar', label: 'Кнопка 2', event: 'open', target: 'ar' }
        ]
      },
      privacy: {
        enabled: true,
        href: './privacy.html',
        dismissible: true
      }
      // flow: { ... } — можно переопределить переходы open:content / open:ar.
    },
    content: {
      enabled: true,
      items: ['promo'],
      // Правила для сценария 1. Дефолтные open:ar / back:start / close:content
      // и авто-показ enter уже добавлены; здесь — только специфичные.
      flow: {
        'dismiss:promo': [{ screen: 'start' }]
      }
    },
    ar: {
      enabled: true,
      hint: 'Наведите на метку',
      // showArButton: false / hideButtonOnStart: true — скрыть «Кнопку 2».
      // enabled: false — полностью отключить AR-сценарий (кнопка скроется сама).
      backButton: true,
      backTarget: 'start'
    },
    preload: {
      enabled: true,
      respectSaveData: true,
      respectSlowNetwork: true
    }
  },
  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: false,
  positionDebug: false
};