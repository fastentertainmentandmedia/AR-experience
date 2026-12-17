// ============================================================
// [FILE: common/js/model-factory.js]
// Фабрика 3D-моделей и изображений по конфигу заказчика.
// Поддерживает GLB/GLTF (с DRACO), картинки-плоскости,
// встроенные glTF-анимации и процедурные анимации из
// custom/assets/animations/<name>.js.
// ============================================================

import * as THREE from 'three';
import { createModelAnimation } from './model-animation.js';

function normalizeModelsConfig(config) {
  if (Array.isArray(config.models)) return config.models;
  if (config.model) return [config.model];
  return [];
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
  dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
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

  const instances = [];

  for (const cfg of modelsConfig) {
    const type = cfg.type === 'image' ? 'image' : 'model';
    const scale = cfg.scale ?? 1;
    const rotation = cfg.rotation ?? { x: 0, y: 0, z: 0 };
    const offset = cfg.offset ?? { x: 0, y: 0, z: 0 };

    const root = new THREE.Group();
    root.name = `surface-${type}-${instances.length}`;

    const baseVisible = cfg.visible !== false;
    const autoPlay = cfg.autoplay !== false;
    let mixer = null;
    let gltfAnimations = [];
    let defaultClip = null;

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
        const baseSize = cfg.size ?? 0.5;
        const w = aspect >= 1 ? baseSize : baseSize * aspect;
        const h = aspect >= 1 ? baseSize / aspect : baseSize;
        const geo = new THREE.PlaneGeometry(w, h);
        const mat = new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          side: THREE.DoubleSide,
          depthTest: true,
          depthWrite: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        // Плоскость лежит на поверхности (XZ), как «наклейка» на столе
        mesh.rotation.x = -Math.PI / 2;
        root.add(mesh);
      }
    } catch (err) {
      console.error(`[models] ${type} "${cfg.path}" не загружен:`, err);
      continue;
    }

    root.scale.setScalar(scale);
    root.rotation.set(rotation.x, rotation.y, rotation.z);
    root.position.set(offset.x ?? 0, offset.y ?? 0, offset.z ?? 0);
    root.visible = baseVisible;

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

      setVisible(visible) {
        root.visible = visible;
      },

      /** Перезапустить glTF-клип (по имени) или процедурную анимацию. */
      triggerAnimation(clipName = '') {
        if (mixer && gltfAnimations.length > 0) {
          const clip =
            (clipName &&
              THREE.AnimationClip.findByName(gltfAnimations, clipName)) ||
            defaultClip ||
            gltfAnimations[0];
          if (clip) {
            const action = mixer.clipAction(clip);
            action.reset();
            action.paused = false;
            action.play();
            return true;
          }
        }
        if (this.animation) {
          this.animation.restart();
          return true;
        }
        return false;
      },
    };

    instances.push(instance);
  }

  // === Процедурные анимации из custom/assets/animations ===
  for (const inst of instances) {
    const animName = inst.config.animation;
    if (!animName || animName === 'none') continue;

    let animationModule = null;
    try {
      animationModule = await import(`../../custom/assets/animations/${animName}.js`);
    } catch (err) {
      console.warn(
        `[models] анимация "${animName}" не найдена для "${inst.config.path}", ` +
        `объект будет статичным`, err
      );
      continue;
    }

    inst.animation = createModelAnimation({
      model: inst.object,
      animationModule,
      enabled: false,
    });
  }

  return instances;
}
