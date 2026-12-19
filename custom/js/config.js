export const APP_CONFIG = {
  name: 'WebAR Витрина',
  skipIntro: false,
  intro: {
    title: 'WebAR Витрина',
    text: 'Наведите камеру на поверхность и коснитесь её, чтобы разместить объект.',
    autoText: 'Наведите камеру на текстурированную поверхность — объект появится автоматически.',
    markerText: 'Наведите камеру на ArUco-метку — объект появится автоматически.',
    button: 'ОК'
  },
  camera: { facingMode: 'environment', cvWidth: 640, cvHeight: 480 },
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
    buttons: {
      type: 'html',
      template: 'buttons',
      attach: 'screen',
      at: { x: 0.225, y: 0.135 }
    },
    waves: {
      type: 'video',
      src: './custom/assets/video/waves.mp4',
      attach: 'anchor',
      loop: true,
      shader: 'chromaKeyAR',
      keyMode: 0,
      "offset": {
        "x": -68,
        "y": -68
      },
      "scale": 0.51,
      feather: 15,
  },

  gojira: {
      type: 'video',
      src: './custom/assets/video/gojira.mp4',
      attach: 'anchor',
      loop: true,
      shader: 'chromaKeyAR',
      keyMode: 2,
      "offset": {
        "x": -68,
        "y": -68
      },
      "scale": 0.51,
      //feather: 15,
  },

    glow: {
    "type": "effect",
    "effect": "glow",
    "color": "#FF69B4",
    "intensity": 2.1,
    "falloff": 5.5,
    "core": 1,
    "pulse": 0,
    "pulseSpeed": 0,
    "spill": 0.34,
    "spillRange": 0.2,
    "offset": {
      "x": -0.01,
      "y": 0.04,
      "z": 0.04
    },
    "size": 1.05
  }
  },
  flow: {
    placed: [
      {
        show: ['gojira', 'glow', 'waves']
      },
    ],
    start: [{ show: 'buttons' }]
  },
  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: false,
  positionDebug: true
};
