// ============================================================
// [FILE: common/js/content/video-animation.js]
// Анимации DOM-видео (и его шейдерного canvas).
//
// Использует те же модули, что и модели:
//   custom/assets/animations/<name>.js
//
// Для видео модуль получает DOM-прокси вместо THREE.Object3D:
//   model.position — смещение, 1 единица = 100 CSS px (Y вверх);
//   model.rotation — поворот, радианы;
//   model.scale    — множитель к базовому scale из конфига.
//
// Поддерживаются default-анимация (цикл), tap-анимация (один раз)
// и именованные анимации из flow ({ animate: [id, name] }).
// ============================================================

import { createModelAnimation } from '../model-animation.js';

const POSITION_UNIT = 100;

function normalizeAnimationName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (!name || name === 'none') return null;
  return name;
}

function createVector(x = 0, y = 0, z = 0) {
  return {
    x,
    y,
    z,
    set(nx, ny, nz) {
      this.x = nx;
      this.y = ny;
      this.z = nz;
      return this;
    },
    copy(v) {
      this.x = v.x;
      this.y = v.y;
      this.z = v.z;
      return this;
    },
    clone() {
      return createVector(this.x, this.y, this.z);
    },
    setScalar(value) {
      this.x = value;
      this.y = value;
      this.z = value;
      return this;
    },
    multiplyScalar(value) {
      this.x *= value;
      this.y *= value;
      this.z *= value;
      return this;
    },
    add(v) {
      this.x += v.x;
      this.y += v.y;
      this.z += v.z;
      return this;
    },
    sub(v) {
      this.x -= v.x;
      this.y -= v.y;
      this.z -= v.z;
      return this;
    },
  };
}

async function loadAnimationModule(name) {
  try {
    return await import(`../../../custom/assets/animations/${name}.js`);
  } catch (err) {
    console.warn(
      `[video] анимация "${name}" не найдена в custom/assets/animations/, ` +
      'видео будет без неё',
      err
    );
    return null;
  }
}

function readTapConfig(cfg) {
  if (cfg.tap && typeof cfg.tap === 'object') return cfg.tap;
  if (typeof cfg.tap === 'string') return { animation: cfg.tap };
  return null;
}

function readTapDuration(tapCfg) {
  const seconds = Number(tapCfg?.duration);
  if (Number.isFinite(seconds) && seconds > 0) return seconds;
  const ms = Number(tapCfg?.durationMs);
  if (Number.isFinite(ms) && ms > 0) return ms / 1000;
  return null;
}

export async function createVideoAnimation({
  cfg = {},
  elements = [],
  emitFinish,
} = {}) {
  const targets = elements.filter(Boolean);
  if (targets.length === 0) return null;

  function readNumber(value, fallback = 1) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }

  // Базовый поворот элемента (радианы), как у image: { x, y, z }.
  function readRotation() {
    const rot = cfg.rotation && typeof cfg.rotation === 'object' ? cfg.rotation : {};
    return { x: readNumber(rot.x, 0), y: readNumber(rot.y, 0), z: readNumber(rot.z, 0) };
  }

  // Перспектива: дополнительный 3D-наклон в градусах (cfg.perspective:
  // число или { x, y }). CSS-дистанция перспективы фиксированная.
  const DEG = Math.PI / 180;
  const CSS_PERSPECTIVE_PX = 800;
  function readPerspective() {
    const p = cfg.perspective;
    if (p === undefined || p === null || p === '') return { x: 0, y: 0 };
    if (typeof p === 'object') {
      return { x: readNumber(p.x, 0), y: readNumber(p.y, 0) };
    }
    return { x: readNumber(p, 0), y: 0 };
  }
  const hasPerspective = (p) => p.x !== 0 || p.y !== 0;

  const baseScale = readNumber(cfg.scale, 1);
  const baseRotation = readRotation();
  let basePerspective = readPerspective();

  const model = {
    position: createVector(0, 0, 0),
    rotation: createVector(baseRotation.x, baseRotation.y, baseRotation.z),
    scale: createVector(baseScale, baseScale, baseScale),
  };

  let disposed = false;

  const hasRotation = (rot) => rot.x !== 0 || rot.y !== 0 || rot.z !== 0;

  // Если анимаций нет, scale === 1, поворота и перспективы нет — не трогаем
  // inline-transform: обычное видео сохраняет CSS-стили и не создаёт лишний слой.
  let managesTransform = baseScale !== 1 || hasRotation(baseRotation) || hasPerspective(basePerspective);

  function applyTransform() {
    if (disposed || !managesTransform) return;
    const p = model.position;
    const r = model.rotation;
    const s = model.scale;
    const tilt = basePerspective;
    const perspective = hasPerspective(tilt) ? `perspective(${CSS_PERSPECTIVE_PX}px) ` : '';
    const transform =
      `${perspective}translate3d(${p.x * POSITION_UNIT}px, ${-p.y * POSITION_UNIT}px, 0) ` +
      `rotateX(${r.x + tilt.x * DEG}rad) rotateY(${r.y + tilt.y * DEG}rad) rotateZ(${r.z}rad) ` +
      `scale3d(${s.x}, ${s.y}, ${s.z})`;

    for (const element of targets) {
      element.style.transformOrigin = '0 0';
      element.style.transform = transform;
      element.style.willChange = 'transform';
    }
  }

  // Базовый scale должен применяться сразу, даже если анимаций нет.
  applyTransform();

  const tapCfg = readTapConfig(cfg);
  const defaultName = normalizeAnimationName(cfg.animation);
  const tapName = normalizeAnimationName(tapCfg?.animation);

  const defaultModule = defaultName
    ? await loadAnimationModule(defaultName)
    : null;
  const tapModule = tapName
    ? (tapName === defaultName ? defaultModule : await loadAnimationModule(tapName))
    : null;

  const namedModules = {};
  if (defaultName && defaultModule) namedModules[defaultName] = defaultModule;
  if (tapName && tapModule) namedModules[tapName] = tapModule;

  // Именованные анимации, на которые ссылается flow ({ animate: [id, name] }).
  const flowNames = Array.isArray(cfg.flowAnimations) ? cfg.flowAnimations : [];
  for (const rawName of flowNames) {
    const name = normalizeAnimationName(rawName);
    if (!name || name === defaultName || name === tapName) continue;
    const module = await loadAnimationModule(name);
    if (module) namedModules[name] = module;
  }

  const hasAnimations =
    !!defaultModule?.createAnimation
    || !!tapModule?.createAnimation
    || Object.values(namedModules).some((module) => !!module?.createAnimation);
  if (hasAnimations) managesTransform = true;

  const controller = createModelAnimation({
    model,
    defaultModule,
    tapModule,
    tapName,
    namedModules,
    tapDuration: readTapDuration(tapCfg),
    autoPlay: true,
    enabled: false,
  });

  const getMode = () => controller.getState?.().mode ?? 'idle';
  let lastMode = getMode();

  function applyAndSyncMode() {
    applyTransform();
    lastMode = getMode();
  }

  function update(delta) {
    controller.update(delta);
    applyTransform();

    const mode = getMode();
    if (lastMode === 'tap' && mode !== 'tap') {
      lastMode = mode;
      emitFinish?.('procedural');
      return;
    }
    lastMode = mode;
  }

  return {
    hasAnimations,

    activate() {
      controller.activate();
      applyAndSyncMode();
    },

    deactivate() {
      controller.deactivate();
      applyAndSyncMode();
    },

    update,

    /**
     * Пересобрать базовый transform из cfg (панель position-debug меняет
     * cfg.scale/cfg.rotation вживую). Возвращает модель в базовую позу.
     */
    refreshBase() {
      const scale = readNumber(cfg.scale, 1);
      const rot = readRotation();
      basePerspective = readPerspective();
      model.scale.set(scale, scale, scale);
      model.rotation.set(rot.x, rot.y, rot.z);
      if (hasRotation(rot) || scale !== 1 || hasPerspective(basePerspective)) managesTransform = true;
      // Новая база должна учитываться анимациями (иначе ближайший update
      // вернёт старую позу через applyBasePose).
      controller.captureBase?.();
      applyAndSyncMode();
      return true;
    },

    restartDefault() {
      const result = controller.restartDefault();
      applyAndSyncMode();
      return result;
    },

    triggerNamed(name) {
      const result = controller.triggerNamed(name);
      applyAndSyncMode();
      return result;
    },

    triggerTap() {
      const result = controller.triggerTap();
      applyAndSyncMode();
      return result;
    },

    getState() {
      return controller.getState?.() ?? { mode: 'idle' };
    },

    dispose() {
      disposed = true;
      controller.deactivate();
      if (managesTransform) {
        for (const element of targets) {
          element.style.transform = '';
          element.style.transformOrigin = '';
          element.style.willChange = '';
        }
      }
    },
  };
}
