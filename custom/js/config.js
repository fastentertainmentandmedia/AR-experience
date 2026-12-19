export const APP_CONFIG = {
  name: 'WebAR Витрина',

  skipIntro: false,

  intro: {
    title: 'WebAR Витрина',
    text: 'Наведите камеру на поверхность и коснитесь её, чтобы разместить объект.',
    autoText: 'Наведите камеру на текстурированную поверхность — объект появится автоматически.',
    markerText: 'Наведите камеру на ArUco-метку — объект появится автоматически.',
    button: 'ОК',
  },

  camera: {
    facingMode: 'environment',
    cvWidth: 640,
    cvHeight: 480,
  },

  placement: {
    mode: 'tap',
    allowTap: false,
    autoPoint: { x: 0, y: 0 },
    retryMs: 500,
    marker: {
      dictionary: 'DICT_4X4_50',
      id: 0,
      confirmFrames: 2,
      scanIntervalMs: 120,
      minSize: 24,
    },
  },



  content: {
    gift: {
      type: 'model',
      path: './custom/assets/models/gift.glb',
      scale: 0.5,
      animation: 'giftBox'
    },
    glow: {
      type: 'effect',
      effect: 'glow',
      color: '#FF0000',
      intensity: 3,
      size: 4,
      falloff: 10,
      core: 0.1,
      pulse: 0,
      pulseSpeed: 0
    }
  },
  flow: {
    placed: [
      {
        show: ['gift', 'glow']
      }
    ]
  },
  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: false,
  positionDebug: false
};

