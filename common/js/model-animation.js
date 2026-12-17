// ============================================================
// [FILE: common/js/model-animation.js]
// Контроллер процедурных анимаций 3D-объекта.
//
// Поддерживает два слота:
//   default — фоновая анимация, играет циклом после размещения;
//   tap     — разовая анимация по тапу, после её окончания снова
//             включается default (если он задан) или объект замирает.
//
// Контракт модуля из custom/assets/animations/<name>.js:
//   export function createAnimation({ model, basePosition, baseRotation }) {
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

export function createModelAnimation({
  model,
  animationModule = null,
  defaultModule = animationModule,
  tapModule = null,
  tapDuration = null,
  autoPlay = true,
  enabled = true,
} = {}) {
  if (!model) {
    return {
      update() {},
      activate() {},
      deactivate() {},
      restart() { return false; },
      restartDefault() { return false; },
      triggerTap() { return false; },
      pause() {},
      resume() {},
      getState() { return { mode: 'idle', active: false, hasDefault: false, hasTap: false }; },
    };
  }

  // Базовая поза объекта до любых анимаций. Восстанавливаем её перед
  // каждым кадром, чтобы анимации не накапливали смещения/повороты/масштаб.
  const basePosition = model.position.clone();
  const baseRotation = model.rotation.clone();
  const baseScale = model.scale.clone();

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

  if (!defaultSlot && !tapSlot) {
    return {
      update() {},
      activate() {},
      deactivate() {},
      restart() { return false; },
      restartDefault() { return false; },
      triggerTap() { return false; },
      pause() {},
      resume() {},
      getState() { return { mode: 'idle', active: false, hasDefault: false, hasTap: false }; },
    };
  }

  let active = enabled;
  let mode = 'idle';
  let defaultTime = 0;
  let tapTime = 0;

  function applyBasePose() {
    model.position.copy(basePosition);
    model.rotation.copy(baseRotation);
    model.scale.copy(baseScale);
  }

  function resetSlot(slot) {
    slot?.animation.reset?.();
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

  function startTap() {
    if (!tapSlot) return startDefault();
    mode = 'tap';
    tapTime = 0;
    applyBasePose();
    resetSlot(tapSlot);
    return true;
  }

  function finishTap() {
    resetSlot(tapSlot);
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
        resetSlot(defaultSlot);
        resetSlot(tapSlot);
      }
    },

    /** Остановить анимации и вернуть объект в исходную позу. */
    deactivate() {
      active = false;
      mode = 'idle';
      applyBasePose();
      resetSlot(defaultSlot);
      resetSlot(tapSlot);
    },

    update(delta) {
      if (!active || !(delta > 0)) return;

      if (mode === 'default' && defaultSlot) {
        defaultTime += delta;
        applyBasePose();
        defaultSlot.animation.update(delta, defaultTime);
        return;
      }

      if (mode === 'tap' && tapSlot) {
        tapTime += delta;
        if (tapTime >= tapSlot.duration) {
          finishTap();
          return;
        }
        applyBasePose();
        tapSlot.animation.update(delta, tapTime);
      }
    },

    /** Перезапустить дефолтную анимацию (или tap, если дефолтной нет). */
    restartDefault() {
      active = true;
      if (defaultSlot) return startDefault();
      if (tapSlot) return startTap();
      return false;
    },

    /** Запустить разовую анимацию по тапу. */
    triggerTap() {
      active = true;
      if (tapSlot) return startTap();
      return startDefault();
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
        tapDuration: tapSlot?.duration ?? null,
      };
    },
  };
}
