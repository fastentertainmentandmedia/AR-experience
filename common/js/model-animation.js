// ============================================================
// [FILE: common/js/model-animation.js]
// Контроллер процедурных анимаций 3D-объекта.
//
// Поддерживает:
//   default — фоновая анимация, играет циклом после размещения;
//   tap     — разовая анимация по тапу (или из flow), после её
//             окончания снова включается default (если он задан)
//             или объект замирает;
//   named   — именованные разовые анимации из flow ({ animate: [id, name] }).
//
// Контракт модуля из custom/assets/animations/<name>.js:
//   export function createAnimation({ model, basePosition, baseRotation, baseScale }) {
//     return {
//       update(delta, time) { ... }, // вызывается каждый кадр
//       reset?() { ... },            // опционально: вернуть исходную позу
//       duration?,                   // опционально: длительность в секундах
//     };
//   }
// ============================================================

const DEFAULT_TAP_DURATION = 1.5;

function createSlot({ model, animationModule, basePosition, baseRotation, baseScale, duration }) {
  if (!animationModule?.createAnimation) return null;

  const animation = animationModule.createAnimation({
    model,
    basePosition,
    baseRotation,
    baseScale,
  });

  let resolvedDuration = Number(duration);
  if (!Number.isFinite(resolvedDuration) || resolvedDuration <= 0) {
    resolvedDuration = Number(animation?.duration ?? animationModule.duration);
  }

  return {
    animation,
    duration: Number.isFinite(resolvedDuration) && resolvedDuration > 0
      ? resolvedDuration
      : DEFAULT_TAP_DURATION,
  };
}

function createEmptyController() {
  return {
    update() {},
    activate() {},
    deactivate() {},
    restart() { return false; },
    restartDefault() { return false; },
    triggerTap() { return false; },
    triggerNamed() { return false; },
    captureBase() {},
    pause() {},
    resume() {},
    getState() {
      return {
        mode: 'idle',
        active: false,
        hasDefault: false,
        hasTap: false,
        hasNamed: false,
      };
    },
  };
}

export function createModelAnimation({
  model,
  animationModule = null,
  defaultModule = animationModule,
  tapModule = null,
  tapName = null,
  namedModules = {},
  tapDuration = null,
  autoPlay = true,
  enabled = true,
} = {}) {
  if (!model) return createEmptyController();

  // Базовая поза объекта до любых анимаций. Восстанавливаем её перед
  // каждым кадром, чтобы анимации не накапливали смещения/повороты/масштаб.
  // captureBase() переснимает базу — нужно панели position-debug, чтобы
  // ручная правка scale/position/rotation не затиралась анимацией.
  let basePosition = model.position.clone();
  let baseRotation = model.rotation.clone();
  let baseScale = model.scale.clone();

  const defaultSlot = createSlot({
    model,
    animationModule: defaultModule,
    basePosition,
    baseRotation,
    baseScale,
  });
  const tapSlot = createSlot({
    model,
    animationModule: tapModule,
    basePosition,
    baseRotation,
    baseScale,
    duration: tapDuration,
  });

  // Именованные разовые анимации для действий flow.
  const namedSlots = new Map();
  if (tapSlot && tapName) namedSlots.set(String(tapName), tapSlot);

  for (const [name, module] of Object.entries(namedModules || {})) {
    if (!name || !module?.createAnimation || namedSlots.has(name)) continue;
    if (module === defaultModule && defaultSlot) {
      namedSlots.set(name, defaultSlot);
      continue;
    }
    if (module === tapModule && tapSlot) {
      namedSlots.set(name, tapSlot);
      continue;
    }
    const slot = createSlot({
      model,
      animationModule: module,
      basePosition,
      baseRotation,
      baseScale,
    });
    if (slot) namedSlots.set(name, slot);
  }

  if (!defaultSlot && !tapSlot && namedSlots.size === 0) {
    return createEmptyController();
  }

  const allSlots = () => {
    const set = new Set(namedSlots.values());
    if (defaultSlot) set.add(defaultSlot);
    if (tapSlot) set.add(tapSlot);
    return set;
  };

  let active = enabled;
  let mode = 'idle';
  let defaultTime = 0;
  let tapTime = 0;
  let currentOneShotSlot = tapSlot || namedSlots.values().next().value || null;

  function applyBasePose() {
    model.position.copy(basePosition);
    model.rotation.copy(baseRotation);
    model.scale.copy(baseScale);
  }

  function resetSlot(slot) {
    slot?.animation.reset?.();
  }

  function resetAllSlots() {
    for (const slot of allSlots()) resetSlot(slot);
  }

  function startDefault() {
    if (!defaultSlot) {
      mode = 'idle';
      applyBasePose();
      return false;
    }
    mode = 'default';
    defaultTime = 0;
    applyBasePose();
    resetSlot(defaultSlot);
    return true;
  }

  function startOneShot(slot) {
    if (!slot) {
      return defaultSlot ? startDefault() : false;
    }
    active = true;
    mode = 'tap';
    tapTime = 0;
    currentOneShotSlot = slot;
    applyBasePose();
    resetSlot(slot);
    return true;
  }

  function finishOneShot() {
    resetSlot(currentOneShotSlot);
    if (autoPlay && defaultSlot) {
      startDefault();
    } else {
      mode = 'idle';
      applyBasePose();
    }
  }

  return {
    /** Запустить фоновую анимацию после размещения объекта. */
    activate() {
      active = true;
      if (autoPlay && defaultSlot) {
        startDefault();
      } else {
        mode = 'idle';
        applyBasePose();
        resetAllSlots();
      }
    },

    /** Остановить анимации и вернуть объект в исходную позу. */
    deactivate() {
      active = false;
      mode = 'idle';
      applyBasePose();
      resetAllSlots();
    },

    update(delta) {
      if (!active || !(delta > 0)) return;

      if (mode === 'default' && defaultSlot) {
        defaultTime += delta;
        applyBasePose();
        defaultSlot.animation.update(delta, defaultTime);
        return;
      }

      if (mode === 'tap' && currentOneShotSlot) {
        tapTime += delta;
        if (tapTime >= currentOneShotSlot.duration) {
          finishOneShot();
          return;
        }
        applyBasePose();
        currentOneShotSlot.animation.update(delta, tapTime);
      }
    },

    /** Перезапустить дефолтную анимацию (или разовую, если дефолтной нет). */
    restartDefault() {
      active = true;
      if (defaultSlot) return startDefault();
      const fallback = tapSlot || namedSlots.values().next().value || null;
      if (fallback) return startOneShot(fallback);
      return false;
    },

    /** Запустить разовую анимацию по тапу. */
    triggerTap() {
      active = true;
      const slot = tapSlot || namedSlots.values().next().value || null;
      if (slot) return startOneShot(slot);
      return defaultSlot ? startDefault() : false;
    },

    /**
     * Запустить именованную разовую анимацию (процедурный файл).
     * Возвращает false, если такой анимации у объекта нет.
     */
    triggerNamed(name) {
      const key = name !== undefined && name !== null ? String(name) : '';
      if (!key) return false;
      const slot = namedSlots.get(key);
      if (!slot) return false;
      return startOneShot(slot);
    },

    /** Совместимость со старым API: перезапуск текущей/дефолтной анимации. */
    restart() {
      return this.restartDefault();
    },

    /** Приостановить процедурную анимацию (например, на время glTF-клипа). */
    pause() {
      active = false;
      applyBasePose();
    },

    /**
     * Переснять базовую позу с текущего состояния объекта.
     * Нужно после ручной правки position/rotation/scale из панели
     * position-debug, чтобы анимация использовала новую позу как базу.
     */
    captureBase() {
      basePosition.copy(model.position);
      baseRotation.copy(model.rotation);
      baseScale.copy(model.scale);
    },

    /** Продолжить после паузы. */
    resume() {
      if (active) return;
      active = true;
      if (autoPlay && defaultSlot) {
        startDefault();
      } else {
        mode = 'idle';
        applyBasePose();
      }
    },

    getState() {
      return {
        mode,
        active,
        hasDefault: !!defaultSlot,
        hasTap: !!tapSlot,
        hasNamed: namedSlots.size > 0,
        tapDuration: currentOneShotSlot?.duration ?? null,
      };
    },
  };
}
