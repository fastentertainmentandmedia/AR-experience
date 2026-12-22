// ============================================================
// [FILE: common/js/model-factory.js]
// Фабрика 3D-моделей и изображений по конфигу заказчика.
// Поддерживает GLB/GLTF (с DRACO), картинки-плоскости,
// встроенные glTF-анимации и процедурные анимации из
// custom/assets/animations/<name>.js.
// ============================================================

import * as THREE from 'three';
import { createModelAnimation } from './model-animation.js';
import { applyObjectLayer, readZOrder } from './layer-order.js';

function normalizeModelsConfig(config) {
  if (Array.isArray(config.models)) return config.models;
  if (config.model) return [config.model];
  return [];
}

function normalizeAnimationName(value) {
  return typeof value === 'string' && value && value !== 'none' ? value : null;
}

const DEG = Math.PI / 180;

// Перспектива: дополнительный 3D-наклон в градусах (cfg.perspective:
// число или { x, y }).
function readPerspective(cfg) {
  const raw = cfg.perspective;
  if (raw === undefined || raw === null || raw === '') return { x: 0, y: 0 };
  const num = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  if (typeof raw === 'object') return { x: num(raw.x), y: num(raw.y) };
  return { x: num(raw), y: 0 };
}

function readImageOpacity(cfg) {
  const raw = cfg.opacity;
  if (raw === undefined || raw === null || raw === '') return 1;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
}

// Растушёвка краёв изображения, % от размера (0..50).
function readImageFeather(cfg) {
  const raw = cfg.feather;
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(50, n);
}

// Мягкие края плоскости: маска по UV, вживлённая в шейдер материала.
// Используем собственный varying (vFeatherUv), чтобы не зависеть от
// USE_UV-веток three: атрибут uv есть у PlaneGeometry всегда.
function applyImageFeather(material, pct) {
  const frac = Math.min(50, Math.max(0, Number(pct) || 0)) / 100;

  if (frac <= 0) {
    material.onBeforeCompile = () => {};
    material.customProgramCacheKey = () => 'image-feather-0';
    material.needsUpdate = true;
    return;
  }

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFeather = { value: frac };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vFeatherUv;'
      )
      .replace(
        '#include <uv_vertex>',
        '#include <uv_vertex>\n\tvFeatherUv = uv;'
      );
    // smoothstep: 0 у самого края, 1 внутри. Опорная ширина — uFeather.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vFeatherUv;\nuniform float uFeather;'
      )
      .replace(
        '#include <map_fragment>',
        '#include <map_fragment>\n' +
          '\t{\n' +
          '\t\tfloat fw = clamp(uFeather, 0.0, 0.5);\n' +
          '\t\tfloat edge = min(min(vFeatherUv.x, 1.0 - vFeatherUv.x), min(vFeatherUv.y, 1.0 - vFeatherUv.y));\n' +
          '\t\tdiffuseColor.a *= smoothstep(0.0, fw, edge);\n' +
          '\t}'
      );
  };
  material.customProgramCacheKey = () => 'image-feather-' + frac.toFixed(4);
  material.needsUpdate = true;
}

function findGltfClip(animations, name) {
  if (!name) return null;
  return animations.find((clip) => clip.name === name) || null;
}

export async function loadModels(config) {
  const modelsConfig = normalizeModelsConfig(config);
  if (modelsConfig.length === 0) return [];

  const [{ GLTFLoader }, { DRACOLoader }, skeletonUtils] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/DRACOLoader.js'),
    import('three/addons/utils/SkeletonUtils.js'),
  ]);
  const cloneSkeleton = skeletonUtils.clone;

  const dracoLoader = new DRACOLoader();
  // Локальный Draco-декодер (common/vendor/draco/1.5.6/) — кэшируется
  // service worker-ом и не зависит от доступности внешнего CDN.
  dracoLoader.setDecoderPath(
    new URL('../vendor/draco/1.5.6/', import.meta.url).href
  );
  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  const gltfCache = new Map();
  const textureCache = new Map();

  function loadGltf(path) {
    if (gltfCache.has(path)) return gltfCache.get(path);
    const promise = new Promise((resolve, reject) => {
      gltfLoader.load(path, resolve, undefined, reject);
    });
    gltfCache.set(path, promise);
    return promise;
  }

  function loadTexture(path) {
    if (textureCache.has(path)) return textureCache.get(path);
    const promise = new Promise((resolve, reject) => {
      new THREE.TextureLoader().load(path, resolve, undefined, reject);
    });
    textureCache.set(path, promise);
    return promise;
  }

  async function loadAnimationModule(name, modelPath) {
    try {
      return await import(`../../custom/assets/animations/${name}.js`);
    } catch (err) {
      console.warn(
        `[models] анимация "${name}" не найдена для "${modelPath}", ` +
        `объект будет без неё`,
        err
      );
      return null;
    }
  }

  const instances = [];

  // Параллельная предзагрузка уникальных моделей/текстур: цикл сборки ниже
  // последовательный, но кэши loadGltf/loadTexture дедуплицируют пути,
  // поэтому файлы качаются одновременно, а не по очереди.
  const prefetchTasks = [];
  const seenModelPaths = new Set();
  const seenImagePaths = new Set();
  for (const cfg of modelsConfig) {
    const p = cfg.path;
    if (!p) continue;
    if (cfg.type === 'image') {
      if (!seenImagePaths.has(p)) {
        seenImagePaths.add(p);
        prefetchTasks.push(loadTexture(p));
      }
    } else if (!seenModelPaths.has(p)) {
      seenModelPaths.add(p);
      prefetchTasks.push(loadGltf(p));
    }
  }
  if (prefetchTasks.length > 0) {
    await Promise.allSettled(prefetchTasks);
  }

  for (const cfg of modelsConfig) {
    const type = cfg.type === 'image' ? 'image' : 'model';
    const scale = cfg.scale ?? 1;
    const rotation = cfg.rotation ?? { x: 0, y: 0, z: 0 };
    const offset = cfg.offset ?? { x: 0, y: 0, z: 0 };
    const perspective = readPerspective(cfg);

    const root = new THREE.Group();
    root.name = `surface-${type}-${instances.length}`;

    const baseVisible = cfg.visible !== false;
    const autoPlay = cfg.autoplay !== false;
    let mixer = null;
    let gltfAnimations = [];
    let defaultClip = null;
    let imageMesh = null;
    let imageAspect = 1;

    try {
      if (type === 'model') {
        const gltf = await loadGltf(cfg.path);
        const model = cloneSkeleton(gltf.scene);
        root.add(model);

        gltfAnimations = gltf.animations ?? [];
        if (gltfAnimations.length > 0) {
          defaultClip =
            (cfg.clip && THREE.AnimationClip.findByName(gltfAnimations, cfg.clip)) ||
            gltfAnimations[0];
          if (defaultClip) {
            mixer = new THREE.AnimationMixer(model);
            const action = mixer.clipAction(defaultClip);
            if (autoPlay) {
              action.play();
            } else {
              action.paused = true;
            }
          }
        }
      } else {
        // image: плоскость с текстурой
        const texture = await loadTexture(cfg.path);
        if (texture.colorSpace !== undefined) {
          texture.colorSpace = THREE.SRGBColorSpace;
        } else if ('encoding' in texture) {
          texture.encoding = THREE.sRGBEncoding;
        }
        const img = texture.image;
        const aspect = (img?.width && img?.height) ? (img.width / img.height) : 1;
        imageAspect = aspect;
        const baseSize = cfg.size ?? 0.5;
        const w = aspect >= 1 ? baseSize : baseSize * aspect;
        const h = aspect >= 1 ? baseSize / aspect : baseSize;
        const geo = new THREE.PlaneGeometry(w, h);
        const mat = new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          opacity: readImageOpacity(cfg),
          side: THREE.DoubleSide,
          depthTest: true,
          depthWrite: false,
        });
        applyImageFeather(mat, readImageFeather(cfg));
        const mesh = new THREE.Mesh(geo, mat);
        imageMesh = mesh;
        // Плоскость лежит на поверхности (XZ), как «наклейка» на столе
        mesh.rotation.x = -Math.PI / 2;
        root.add(mesh);
      }
    } catch (err) {
      console.error(`[models] ${type} "${cfg.path}" не загружен:`, err);
      continue;
    }

    root.scale.setScalar(scale);
    root.rotation.set(
      (Number(rotation.x) || 0) + perspective.x * DEG,
      (Number(rotation.y) || 0) + perspective.y * DEG,
      Number(rotation.z) || 0
    );
    root.position.set(offset.x ?? 0, offset.y ?? 0, offset.z ?? 0);
    root.visible = baseVisible;
    // Слой (zOrder): для картинки — порядок среди прозрачных объектов,
    // для модели — renderOrder её мешей.
    applyObjectLayer(root, readZOrder(cfg));

    const gltfTapState = { action: null, finished: null };

    function playDefaultGltf() {
      if (!mixer || !defaultClip) return false;
      const action = mixer.clipAction(defaultClip);
      action.reset();
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      action.paused = false;
      action.play();
      return true;
    }

    function playGltfOnce(clip) {
      if (!mixer || !clip) return false;

      const action = mixer.clipAction(clip);
      if (gltfTapState.action && gltfTapState.action !== action) {
        gltfTapState.action.stop();
      }
      if (gltfTapState.finished) {
        mixer.removeEventListener('finished', gltfTapState.finished);
        gltfTapState.finished = null;
      }

      const defaultAction = defaultClip ? mixer.clipAction(defaultClip) : null;
      if (defaultAction && defaultAction !== action) defaultAction.stop();

      action.reset();
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.paused = false;
      action.play();

      // Процедурная анимация не должна спорить с glTF-клипом.
      instance.animation?.pause();

      gltfTapState.action = action;
      gltfTapState.finished = (event) => {
        if (event.action !== action) return;
        mixer.removeEventListener('finished', gltfTapState.finished);
        gltfTapState.finished = null;
        gltfTapState.action = null;
        action.stop();

        if (defaultClip && autoPlay) {
          playDefaultGltf();
        }
        instance.animation?.resume();
        instance.onOneShotFinished?.();
      };
      mixer.addEventListener('finished', gltfTapState.finished);
      return true;
    }

    const instance = {
      id: cfg.id ?? null,
      config: cfg,
      type,
      object: root,
      mixer,
      gltfAnimations,
      defaultClip,
      animation: null,
      baseVisible,
      autoPlay,
      imageMesh,
      imageAspect,

      setVisible(visible) {
        root.visible = visible;
      },

      /** Пересобрать геометрию картинки под новый размер (панель position-debug). */
      setSize(size) {
        if (!imageMesh || !Number.isFinite(Number(size))) return false;
        const baseSize = Number(size);
        const aspect = imageAspect || 1;
        const w = aspect >= 1 ? baseSize : baseSize * aspect;
        const h = aspect >= 1 ? baseSize / aspect : baseSize;
        imageMesh.geometry.dispose();
        imageMesh.geometry = new THREE.PlaneGeometry(w, h);
        return true;
      },

      /** Прозрачность картинки (панель position-debug). */
      setOpacity(value) {
        if (!imageMesh) return false;
        const n = Number(value);
        if (!Number.isFinite(n)) return false;
        imageMesh.material.opacity = Math.min(1, Math.max(0, n));
        imageMesh.material.needsUpdate = true;
        return true;
      },

      /** Растушёвка краёв картинки, % (панель position-debug). */
      setFeather(value) {
        if (!imageMesh) return false;
        applyImageFeather(imageMesh.material, value);
        return true;
      },

      /** Слой объекта: zOrder → renderOrder мешей (панель position-debug). */
      setZOrder(value) {
        applyObjectLayer(root, value);
        return true;
      },

      /**
       * Запустить анимацию по имени.
       * Порядок: glTF-клип → именованная процедурная анимация → дефолтная.
       * Пустое имя перезапускает дефолтную анимацию.
       */
      triggerAnimation(clipName = '') {
        const clip = findGltfClip(gltfAnimations, clipName);
        if (clip) {
          if (clip === defaultClip) {
            const ok = playDefaultGltf();
            this.animation?.restartDefault?.();
            return ok;
          }
          return playGltfOnce(clip);
        }

        if (clipName) {
          return this.animation?.triggerNamed?.(clipName) === true;
        }
        if (this.animation?.restartDefault?.()) {
          return true;
        }
        if (defaultClip) {
          return playDefaultGltf();
        }
        return false;
      },
    };

    instances.push(instance);
  }

  // === Процедурные анимации из custom/assets/animations ===
  for (const inst of instances) {
    const cfg = inst.config;
    const tapCfg = cfg.tap && typeof cfg.tap === 'object'
      ? cfg.tap
      : (typeof cfg.tap === 'string' ? { animation: cfg.tap } : null);

    const defaultName = normalizeAnimationName(cfg.animation);
    const tapName = normalizeAnimationName(tapCfg?.animation);
    const tapIsGltf = !!findGltfClip(inst.gltfAnimations, tapName);
    const tapProcName = tapName && !tapIsGltf ? tapName : null;

    const defaultModule = defaultName
      ? await loadAnimationModule(defaultName, cfg.path)
      : null;
    const tapModule = tapProcName
      ? (tapProcName === defaultName
        ? defaultModule
        : await loadAnimationModule(tapProcName, cfg.path))
      : null;

    // Именованные анимации, на которые ссылается flow ({ animate: [id, name] }).
    const namedModules = {};
    if (defaultName && defaultModule) namedModules[defaultName] = defaultModule;
    if (tapProcName && tapModule) namedModules[tapProcName] = tapModule;

    const flowNames = Array.isArray(cfg.flowAnimations) ? cfg.flowAnimations : [];
    for (const animName of flowNames) {
      if (!animName || animName === defaultName || animName === tapProcName) continue;
      const module = await loadAnimationModule(animName, cfg.path);
      if (module) namedModules[animName] = module;
    }

    const hasAnyAnimation =
      !!defaultModule || !!tapModule || Object.keys(namedModules).length > 0;
    if (!hasAnyAnimation) continue;

    let tapDuration = null;
    const durationSec = Number(tapCfg?.duration);
    const durationMs = Number(tapCfg?.durationMs);
    if (Number.isFinite(durationSec) && durationSec > 0) {
      tapDuration = durationSec;
    } else if (Number.isFinite(durationMs) && durationMs > 0) {
      tapDuration = durationMs / 1000;
    }

    inst.animation = createModelAnimation({
      model: inst.object,
      defaultModule,
      tapModule,
      tapName: tapProcName,
      namedModules,
      tapDuration,
      autoPlay: inst.autoPlay,
      enabled: false,
    });
  }

  return instances;
}
