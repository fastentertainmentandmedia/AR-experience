// ============================================================
// [FILE: common/js/ar-scene.js]
// Three.js сцена: рендерер, камера, свет, якорь поверхности.
// Якорь (anchorRoot) — группа, которая ставится на плоскость
// стола в точке тапа и следует за ней по гомографии.
// Внутрь anchorRoot добавляются модели, тень и шейдер-оверлей.
// ============================================================

import * as THREE from 'three';
import { createContactShadow } from './shadows.js';
import { cvToCss } from './screen-mapping.js';

export class ARScene {
  constructor({ canvas, container, shadow = {} }) {
    this.canvas = canvas;
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();

    // Камера смотрит на горизонтальную плоскость стола (y = 0)
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    this.camera.position.set(0, 1.2, 2.4);
    this.camera.lookAt(0, 0, 0);

    // Свет
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.0));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(2, 4, 2);
    this.scene.add(dir);
    const back = new THREE.DirectionalLight(0xffffff, 0.6);
    back.position.set(-2, 2, -2);
    this.scene.add(back);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 0.5));

    // Якорь поверхности
    this.anchorRoot = new THREE.Group();
    this.anchorRoot.visible = false;
    this.scene.add(this.anchorRoot);

    // Дополнительные якоря элементов (дочерние группы anchorRoot).
    // Хранят смещение в локальных координатах корневого якоря и следуют
    // за ним без отдельного трекинга/OpenCV.
    this.anchors = new Map();

    // Контактная тень под объектом (из Edge)
    this.shadow = null;
    if (shadow.enabled !== false) {
      this.shadow = createContactShadow(shadow.size ?? 1.0);
      this.anchorRoot.add(this.shadow);
    }

    // Состояние перспективы (из Edge)
    this.placed = false;
    this.anchorScale = 1.0;
    this.baseScale = 1.0;
    this.anchorTilt = 0.0;
    this.targetYaw = 0.0;

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hit = new THREE.Vector3();
    this._worldPos = new THREE.Vector3();
    this._anchorLocal = new THREE.Vector3();

    this._resize();
    window.addEventListener('resize', () => this._resize());
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this._resize());
      this._ro.observe(container);
    }
  }

  _resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Положить якорь в точку CSS-экрана (координаты внутри контейнера).
   * Возвращает Vector3 точку на плоскости стола или null,
   * если луч не пересекает поверхность (например, выше горизонта).
   */
  screenPointOnSurface(cssX, cssY, rectW, rectH) {
    const w = rectW ?? this.container.clientWidth;
    const h = rectH ?? this.container.clientHeight;
    const ndcX = (cssX / w) * 2 - 1;
    const ndcY = -((cssY / h) * 2 - 1);
    this._ndc.set(ndcX, ndcY);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hit = this._raycaster.ray.intersectPlane(this._groundPlane, this._hit);
    if (!hit) return null;
    if (!isFinite(hit.x) || !isFinite(hit.y) || !isFinite(hit.z)) return null;
    return hit;
  }

  /**
   * Raycast по виртуальным объектам в CSS-точке экрана.
   * Возвращает { instance, hit } первого (ближайшего) интерактивного объекта
   * или null. HTML-оверлей сюда не входит — он обрабатывается DOM-событиями.
   *
   * isInteractive(inst) — опциональный фильтр (например, «есть ли обработчик
   * tap:<id> в сценарии»). Если не передан, используется правило старого
   * формата: объект кликабелен, если config.tap !== false.
   */
  pickObject(cssX, cssY, rectW, rectH, instances = [], isInteractive = null) {
    if (!this.anchorRoot.visible) return null;

    const w = rectW ?? this.container.clientWidth;
    const h = rectH ?? this.container.clientHeight;
    if (!w || !h) return null;

    const ndcX = (cssX / w) * 2 - 1;
    const ndcY = -((cssY / h) * 2 - 1);
    this._ndc.set(ndcX, ndcY);

    this.scene.updateMatrixWorld(true);
    this._raycaster.setFromCamera(this._ndc, this.camera);

    const roots = [];
    const rootToInstance = new Map();
    for (const inst of instances) {
      const root = inst?.object;
      if (!root || root.visible === false) continue;
      const interactive = typeof isInteractive === 'function'
        ? isInteractive(inst)
        : inst.config?.tap !== false;
      if (!interactive) continue;
      roots.push(root);
      rootToInstance.set(root, inst);
    }
    if (roots.length === 0) return null;

    const hits = this._raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      let node = hit.object;
      while (node && !rootToInstance.has(node)) node = node.parent;
      if (node) {
        return { instance: rootToInstance.get(node), hit };
      }
    }
    return null;
  }

  /** Поставить объект в CSS-точку тапа. true — если поверхность найдена. */
  placeAtCss(cssX, cssY, rectW, rectH) {
    const hit = this.screenPointOnSurface(cssX, cssY, rectW, rectH);
    if (!hit) return false;
    this.anchorRoot.position.copy(hit);
    this.placed = true;
    this.anchorRoot.visible = true;
    this.anchorScale = this.baseScale;
    this.targetYaw = 0;
    this.anchorTilt = 0;
    this.anchorRoot.rotation.set(0, 0, 0);
    this.anchorRoot.scale.setScalar(this.anchorScale);
    return true;
  }

  // ---------- Дополнительные якоря элементов ----------

  getAnchorEntry(anchorId) {
    const id = String(anchorId);
    let entry = this.anchors.get(id);
    if (!entry) {
      const group = new THREE.Group();
      group.name = `anchor:${id}`;
      this.anchorRoot.add(group);
      entry = { id, group, placed: false };
      this.anchors.set(id, entry);
    }
    return entry;
  }

  /** Группа якоря элемента (создаётся лениво, живёт внутри anchorRoot). */
  getAnchorGroup(anchorId) {
    return this.getAnchorEntry(anchorId).group;
  }

  /** Готов ли якорь: без id — корневой, с id — якорь элемента. */
  isAnchorReady(anchorId = null) {
    if (!this.placed || !this.anchorRoot.visible) return false;
    if (anchorId === null || anchorId === undefined) return true;
    const entry = this.anchors.get(String(anchorId));
    return !!entry && entry.placed;
  }

  /**
   * Поставить дочерний якорь элемента в мировую точку плоскости.
   * Смещение переводится в локальные координаты anchorRoot.
   */
  placeAnchorAtWorld(anchorId, worldPoint) {
    if (!this.placed || !this.anchorRoot.visible) return false;
    const entry = this.getAnchorEntry(anchorId);
    this.anchorRoot.updateMatrixWorld(true);
    const local = this._anchorLocal.copy(worldPoint);
    this.anchorRoot.worldToLocal(local);
    entry.group.position.copy(local);
    entry.placed = true;
    return true;
  }

  placeAnchorAtCss(anchorId, cssX, cssY, rectW, rectH) {
    const hit = this.screenPointOnSurface(cssX, cssY, rectW, rectH);
    if (!hit) return false;
    return this.placeAnchorAtWorld(anchorId, hit);
  }

  /** Якорь элемента совпадает с корневым (первый объект в точке размещения). */
  placeAnchorAtOrigin(anchorId) {
    if (!this.placed || !this.anchorRoot.visible) return false;
    const entry = this.getAnchorEntry(anchorId);
    entry.group.position.set(0, 0, 0);
    entry.placed = true;
    return true;
  }

  /**
   * Обновить положение якоря по координатам CV-кадра.
   * CV-точка переводится в CSS-точку (с учётом cover) и
   * проецируется лучом на плоскость стола.
   */
  updateAnchorFromCv(cvX, cvY, cvW, cvH) {
    if (!this.placed) return false;
    const rect = this.container.getBoundingClientRect();
    // Для расчёта используем размеры контейнера (canvas 100% контейнера)
    const w = this.container.clientWidth || rect.width;
    const h = this.container.clientHeight || rect.height;
    const css = cvToCss(cvX, cvY, cvW, cvH, w, h);
    const hit = this.screenPointOnSurface(css.x, css.y, w, h);
    if (!hit) return false;
    this.anchorRoot.position.copy(hit);
    return true;
  }

  /** Перспектива по аффинной части гомографии (из Edge). */
  updatePerspective(affine, baseScale) {
    if (!affine) return;

    const rot = THREE.MathUtils.clamp(affine.rotation, -0.6, 0.6);
    this.anchorScale = baseScale;
    this.targetYaw = THREE.MathUtils.lerp(this.targetYaw, rot, 0.15);

    const tilt = (affine.scaleY - affine.scaleX) * 0.5;
    this.anchorTilt = THREE.MathUtils.lerp(this.anchorTilt, tilt, 0.1);
  }

  /** Применить накопленные поворот/наклон перед рендером. */
  updateTransform() {
    if (!this.anchorRoot.visible) return;
    this.anchorRoot.rotation.y = this.targetYaw;
    this.anchorRoot.rotation.x = this.anchorTilt * 0.4;
    this.anchorRoot.scale.setScalar(this.anchorScale);
  }

  removeObject() {
    this.placed = false;
    this.anchorRoot.visible = false;
    for (const entry of this.anchors.values()) {
      entry.placed = false;
      entry.group.position.set(0, 0, 0);
    }
  }

  /**
   * Экранная CSS-позиция якоря (после рендера / updateMatrixWorld).
   * Используется для позиционирования HTML-оверлея.
   *   getAnchorScreenPosition(height) — корневой якорь (старый вызов);
   *   getAnchorScreenPosition(anchorId, height) — якорь элемента.
   */
  getAnchorScreenPosition(anchorIdOrHeight = null, worldHeightOffset = 0) {
    if (!this.anchorRoot.visible) return null;

    let anchorId = null;
    let heightOffset = worldHeightOffset;
    if (typeof anchorIdOrHeight === 'number') {
      heightOffset = anchorIdOrHeight;
    } else if (typeof anchorIdOrHeight === 'string') {
      anchorId = anchorIdOrHeight;
    } else if (anchorIdOrHeight && typeof anchorIdOrHeight === 'object') {
      anchorId = anchorIdOrHeight.anchorId ?? null;
      heightOffset = anchorIdOrHeight.height ?? worldHeightOffset;
    }

    let node = this.anchorRoot;
    if (anchorId !== null) {
      const entry = this.anchors.get(String(anchorId));
      if (!entry || !entry.placed) return null;
      node = entry.group;
    }

    this.anchorRoot.updateMatrixWorld(true);
    node.updateMatrixWorld(true);
    this._worldPos.setFromMatrixPosition(node.matrixWorld);
    if (heightOffset) this._worldPos.y += heightOffset;
    this._worldPos.project(this.camera);
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    return {
      x: (this._worldPos.x * 0.5 + 0.5) * w,
      y: (-this._worldPos.y * 0.5 + 0.5) * h,
      ndcZ: this._worldPos.z,
    };
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
