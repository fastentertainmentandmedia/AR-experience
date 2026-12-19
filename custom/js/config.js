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

  content: {
    buttons: {
      type: 'html',
      template: 'buttons',
      attach: 'anchor',
      anchorHeight: 0.45,
      placement: { mode: 'auto', point: { x: 0.5, y: 0.62 } },
    },

    rocket: {
      type: 'video',
      src: './custom/assets/video/rocket.mp4',
      attach: 'anchor',
      placement: {
        mode: 'marker',
        marker: {
          dictionary: 'DICT_4X4_50',
          id: 0,
          confirmFrames: 2,
          scanIntervalMs: 120,
          minSize: 24,
        },
      },
      shader: 'chromaKeyAR',
      keyMode: 2,
      offset: { x: -172, y: 18 },
      anchorHeight: 0.81,
      smooth: 0.38,
      width: 320,
      height: 295,
      scale: 1.35,
      radius: 16,
      muted: true,
      loop: true,
      autoplay: true,
      controls: false,
      visible: false,
      tap: false,
    },

    money: {
      type: 'video',
      src: './custom/assets/video/money.mp4',
      attach: 'anchor',
      placement: {
        mode: 'marker',
        marker: {
          dictionary: 'DICT_4X4_50',
          id: 0,
          confirmFrames: 2,
          scanIntervalMs: 120,
          minSize: 24,
        },
      },
      shader: 'chromaKeyAR',
      keyMode: 1,
      offset: { x: -172, y: 18 },
      anchorHeight: 0.81,
      smooth: 0.38,
      width: 320,
      height: 295,
      scale: 1.35,
      radius: 16,
      muted: true,
      loop: true,
      autoplay: true,
      controls: false,
      visible: false,
      tap: false,
    },

    gojira: {
      type: 'video',
      src: './custom/assets/video/gojira.mp4',
      attach: 'anchor',
      placement: {
        mode: 'marker',
        marker: {
          dictionary: 'DICT_4X4_50',
          id: 0,
          confirmFrames: 2,
          scanIntervalMs: 120,
          minSize: 24,
        },
      },
      shader: 'chromaKeyAR',
      keyMode: 2,
      offset: { x: -172, y: 18 },
      anchorHeight: 0.81,
      smooth: 0.38,
      width: 320,
      height: 295,
      scale: 1.35,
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
      {
        when: { value: '1' },
        do: [
          { hide: ['gojira', 'money'] },
          { show: 'rocket' },
        ],
      },
      {
        when: { value: '2' },
        do: [
          { hide: ['rocket', 'money'] },
          { show: 'gojira' },
        ],
      },
      {
        when: { value: '3' },
        do: [
          { hide: ['rocket', 'gojira'] },
          { show: 'money' },
        ],
      },
    ],
  },

  actions: {},
  shadow: { enabled: false, size: 0.8 },
  debugTools: true,
  positionDebug: true,
};