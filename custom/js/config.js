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
      attach: 'anchor',
      anchorHeight: 0.45,
      offset: { x: 0, y: -10 },
      zOrder: 5,
      visible: false
    },
    gift: {
      type: 'model',
      path: './custom/assets/models/gift.glb',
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
    'dismiss:info': [{ hide: 'info' }]
  },
  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: false,
  positionDebug: false
};