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
    "type": "video",
    "src": "./custom/assets/video/waves.mp4",
    "attach": "anchor",
    loop:true,
    "offset": {
      "x": -267,
      "y": 39
    },
    "width": 562,
    "height": 505,
    "scale": 1.79,
    "rotation": {
      "x": -0.21,
      "y": 0,
      "z": 0
    },
    "perspective": {
      "x": 68,
      "y": 0
    },
    "opacity": 0.45,
    "feather": 42,
    "zOrder": -16
  },

  logo: {
    "type": "image",
    "path": "./custom/assets/images/logo.png",
    "scale": 1,
    "rotation": {
      "x": 0,
      "y": -0.11,
      "z": 0
    },
    "offset": {
      "x": 0.05,
      "y": 0.2,
      "z": 0
    },
    "perspective": {
      "x": 83,
      "y": 0
    },
    "opacity": 0.59,
    "feather": 22,
    "zOrder": 12
  },

    glow: {
    "type": "effect",
    "effect": "glow",
    "color": "#ff6b6b",
    "intensity": 1.25,
    "falloff": 1,
    "core": 1,
    "pulse": 0,
    "pulseSpeed": 0,
    "spill": 0.34,
    "spillRange": 0.35,
    "offset": {
      "x": -0.01,
      "y": 0.04,
      "z": 0.04
    },
    "size": 2.45,
    "zOrder": -13
  }
  },
  flow: {
    placed: [
      {
        show: ['logo', 'glow', 'waves']
      },
    ],
    start: [{ show: 'buttons' }]
  },
  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: false,
  positionDebug: true
};
