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
    mode: 'marker',
    allowTap: false,
    autoPoint: { x: 0.5, y: 0.62 },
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
    rocket: {
      type: 'video',
      src: './custom/assets/video/rocket.mp4',
      attach: 'anchor',
      shader: 'chromaKeyAR',
      keyMode: 2,
      loop: true,
      width: 900,
      height: 750,
      offset: { x: -400, y: -400 },
    }
  },
  flow: {
    placed: [
      {
        show: ['rocket']
      },
    ]
  },
  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: false
};
