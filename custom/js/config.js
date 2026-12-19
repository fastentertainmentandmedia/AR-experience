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

  /*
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
*/


  content: {
    buttons: {
      type: 'html',
      template: 'buttons',
      attach: 'anchor',
      anchorHeight: 0.45,
      placement: { mode: 'auto', point: { x: 0.5, y: 0.62 } },
    },
    video: {
      type: 'video',
      src: './custom/assets/video/rocket.mp4',
      attach: 'anchor',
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
  }, // видео появится на ArUco-метке
      shader: 'chromaKeyAR',
      keyMode: 2,
      "offset": {
        "x": -366,
        "y": -238
      },
      anchorHeight: 0.6,
      smooth: 0.38,
      width: 275,
      height: 237,
      scale: 2.92,
      width: 320,
      height: 295,
      radius: 16,
      muted: true,
      loop: true,
      autoplay: true,
      controls: false,
      visible: false,
      tap: false,
    },
  },
  flow: {
    placed: [{ show: 'buttons' }],
    'select:buttons': [
      { when: { value: '1' }, do: [{ show: 'video' }] },
    ],
  },
  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: true,
  positionDebug: true
};

