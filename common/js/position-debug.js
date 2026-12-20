// ============================================================
// [FILE: common/js/position-debug.js]
// Панель «position-debug» (lil-gui) для подбора позиционирования
// контента: offset / rotation / scale / size / attach / at / anchorHeight.
//
// Включается флагом APP_CONFIG.positionDebug === true в custom/js/config.js.
// Панель строит отдельную папку для каждого элемента сцены, у которого
// есть такие настройки, применяет правки вживую и умеет скопировать
// готовый фрагмент config для элемента.
//
// lil-gui подгружается динамически (import-map three/addons) и только
// когда APP_CONFIG.positionDebug === true — как debug.js.
// Горячая клавиша H — скрыть/показать панель.
// ============================================================

const TITLE = 'position-debug';
const PANEL_POS_KEY = 'position-debug:panel';

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(num(value) * factor) / factor;
}

function cleanObject(obj) {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

const DEG = Math.PI / 180;

// perspective: число или { x, y } в градусах → всегда { x, y }.
function perspectiveOf(cfg) {
  const raw = cfg?.perspective;
  if (raw === undefined || raw === null || raw === '') return { x: 0, y: 0 };
  if (typeof raw === 'object') return { x: num(raw.x), y: num(raw.y) };
  return { x: num(raw), y: 0 };
}

function setPerspective(cfg, x, y) {
  const px = round(num(x));
  const py = round(num(y));
  if (px === 0 && py === 0) delete cfg.perspective;
  else cfg.perspective = { x: px, y: py };
}

function opacityOf(cfg) {
  const raw = cfg?.opacity;
  if (raw === undefined || raw === null || raw === '') return 1;
  return Math.min(1, Math.max(0, num(raw, 1)));
}

function setOpacity(cfg, value) {
  const n = round(Math.min(1, Math.max(0, num(value, 1))), 2);
  if (n >= 1) delete cfg.opacity;
  else cfg.opacity = n;
  return n;
}

// feather: растушёвка краёв видео/изображения в процентах (0..50).
function featherOf(cfg) {
  const raw = cfg?.feather;
  if (raw === undefined || raw === null || raw === '') return 0;
  return Math.min(50, Math.max(0, num(raw)));
}

function setFeather(cfg, value) {
  const n = round(Math.min(50, Math.max(0, num(value))), 1);
  if (n <= 0) delete cfg.feather;
  else cfg.feather = n;
  return n;
}

// zOrder: слой объекта (целое, больше — выше; 0/нет — прежний порядок).
function zOrderOf(cfg) {
  const raw = cfg?.zOrder;
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

function setZOrder(cfg, value) {
  const n = Math.round(num(value));
  if (n === 0) delete cfg.zOrder;
  else cfg.zOrder = n;
  return n;
}

function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => false
    );
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

// === Папки по типам контента =================================

function buildModelFolder(folder, record, { onCopy, runtime }) {
  const adapter = record.adapter;
  const inst = adapter.instance;
  const model = inst?.object;
  if (!model) return;

  const cfg = adapter.config;
  // Засеваем cfg текущей позой объекта, чтобы слайдеры читали стабильные
  // значения (анимация каждый кадр двигает model.position).
  if (!cfg.offset) cfg.offset = { x: model.position.x, y: model.position.y, z: model.position.z };
  if (!cfg.rotation) {
    const p = perspectiveOf(cfg);
    cfg.rotation = {
      x: model.rotation.x - p.x * DEG,
      y: model.rotation.y - p.y * DEG,
      z: model.rotation.z,
    };
  }
  if (cfg.scale === undefined) cfg.scale = model.scale.x;

  // Базовая поза анимации всегда собирается из cfg — а не из живого
  // model.position, которое в момент правки может быть в середине анимации.
  const syncBase = () => {
    const persp = perspectiveOf(cfg);
    model.position.set(num(cfg.offset?.x), num(cfg.offset?.y), num(cfg.offset?.z));
    model.rotation.set(
      num(cfg.rotation?.x) + persp.x * DEG,
      num(cfg.rotation?.y) + persp.y * DEG,
      num(cfg.rotation?.z)
    );
    model.scale.setScalar(num(cfg.scale, 1));
    inst.animation?.captureBase?.();
  };

  const offset = {
    get x() { return num(cfg.offset?.x); },
    set x(v) { cfg.offset = { ...(cfg.offset || {}), x: v }; syncBase(); },
    get y() { return num(cfg.offset?.y); },
    set y(v) { cfg.offset = { ...(cfg.offset || {}), y: v }; syncBase(); },
    get z() { return num(cfg.offset?.z); },
    set z(v) { cfg.offset = { ...(cfg.offset || {}), z: v }; syncBase(); },
  };
  folder.add(offset, 'x', -3, 3, 0.01).name('offset x');
  folder.add(offset, 'y', -3, 3, 0.01).name('offset y');
  folder.add(offset, 'z', -3, 3, 0.01).name('offset z');

  const rotation = {
    get x() { return num(cfg.rotation?.x); },
    set x(v) { cfg.rotation = { ...(cfg.rotation || {}), x: v }; syncBase(); },
    get y() { return num(cfg.rotation?.y); },
    set y(v) { cfg.rotation = { ...(cfg.rotation || {}), y: v }; syncBase(); },
    get z() { return num(cfg.rotation?.z); },
    set z(v) { cfg.rotation = { ...(cfg.rotation || {}), z: v }; syncBase(); },
  };
  folder.add(rotation, 'x', -Math.PI, Math.PI, 0.01).name('rotation x');
  folder.add(rotation, 'y', -Math.PI, Math.PI, 0.01).name('rotation y');
  folder.add(rotation, 'z', -Math.PI, Math.PI, 0.01).name('rotation z');

  // Перспектива — доп. 3D-наклон в градусах (cfg.perspective).
  const perspective = {
    get x() { return perspectiveOf(cfg).x; },
    set x(v) { const p = perspectiveOf(cfg); setPerspective(cfg, v, p.y); syncBase(); },
    get y() { return perspectiveOf(cfg).y; },
    set y(v) { const p = perspectiveOf(cfg); setPerspective(cfg, p.x, v); syncBase(); },
  };
  folder.add(perspective, 'x', -180, 180, 1).name('perspective x°');
  folder.add(perspective, 'y', -180, 180, 1).name('perspective y°');

  const scale = {
    get value() { return num(cfg.scale, 1); },
    set value(v) { cfg.scale = v; syncBase(); },
  };
  folder.add(scale, 'value', 0.05, 6, 0.01).name('scale');

  if (record.type === 'image') {
    const size = {
      get value() { return num(cfg.size, 0.5); },
      set value(v) { cfg.size = v; inst.setSize?.(v); syncBase(); },
    };
    folder.add(size, 'value', 0.05, 6, 0.01).name('size');

    const opacity = {
      get value() { return opacityOf(cfg); },
      set value(v) {
        const n = setOpacity(cfg, v);
        inst.setOpacity?.(n);
      },
    };
    folder.add(opacity, 'value', 0, 1, 0.01).name('opacity');

    const feather = {
      get value() { return featherOf(cfg); },
      set value(v) {
        const n = setFeather(cfg, v);
        inst.setFeather?.(n);
      },
    };
    folder.add(feather, 'value', 0, 50, 1).name('feather %');
  }

  const zOrder = {
    get value() { return zOrderOf(cfg); },
    set value(v) {
      const n = setZOrder(cfg, v);
      inst.setZOrder?.(n);
    },
  };
  folder.add(zOrder, 'value', -20, 20, 1).name('zOrder (слой)');

  const visible = {
    get value() { return model.visible; },
    set value(v) {
      if (v) runtime.executeActions([{ show: record.id }]);
      else runtime.executeActions([{ hide: record.id }]);
    },
  };
  folder.add(visible, 'value').name('visible');

  folder.add({ copy: () => onCopy(record) }, 'copy').name('Copy config');
}

function buildDomFolder(folder, record, { onCopy, runtime }) {
  const adapter = record.adapter;
  const cfg = adapter.config;

  const attach = {
    get value() { return ['screen', 'hud', 'fixed'].includes(cfg.attach) ? 'screen' : (cfg.attach || 'anchor'); },
    set value(v) {
      cfg.attach = v;
      if (v === 'screen' && !cfg.at) cfg.at = { x: 0.5, y: 0.5 };
      adapter.positioner?.reset?.();
    },
  };
  const attachCtrl = folder.add(attach, 'value', {
    anchor: 'anchor — за якорем',
    screen: 'screen — точка экрана',
  }).name('attach');

  const at = {
    get x() { return num(cfg.at?.x, 0.5); },
    set x(v) { cfg.at = { ...(cfg.at || {}), x: v }; },
    get y() { return num(cfg.at?.y, 0.5); },
    set y(v) { cfg.at = { ...(cfg.at || {}), y: v }; },
  };
  const atX = folder.add(at, 'x', 0, 1, 0.005).name('at x').listen();
  const atY = folder.add(at, 'y', 0, 1, 0.005).name('at y').listen();

  const offset = {
    get x() { return num(cfg.offset?.x); },
    set x(v) { cfg.offset = { ...(cfg.offset || {}), x: v }; adapter.positioner?.reset?.(); },
    get y() { return num(cfg.offset?.y); },
    set y(v) { cfg.offset = { ...(cfg.offset || {}), y: v }; adapter.positioner?.reset?.(); },
  };
  folder.add(offset, 'x', -600, 600, 1).name('offset x');
  folder.add(offset, 'y', -600, 600, 1).name('offset y');

  const height = {
    get value() { return num(cfg.anchorHeight, 0.45); },
    set value(v) { cfg.anchorHeight = v; },
  };
  const heightCtrl = folder.add(height, 'value', -0.5, 1.5, 0.01).name('anchorHeight').listen();

  const smooth = {
    get value() { return num(cfg.smooth, 0.18); },
    set value(v) { cfg.smooth = v; },
  };
  folder.add(smooth, 'value', 0, 1, 0.01).name('smooth');

  // Показываем at*/anchorHeight только для соответствующего режима.
  const refresh = () => {
    const screen = ['screen', 'hud', 'fixed'].includes(cfg.attach);
    atX.show(screen); atY.show(screen);
    heightCtrl.show(!screen);
  };
  attachCtrl.onChange(refresh);
  refresh();

  if (record.type === 'video') {
    const size = {
      get width() { return num(cfg.width, 320); },
      set width(v) { cfg.width = v; adapter.applyBox?.(); },
      get height() { return num(cfg.height, 180); },
      set height(v) { cfg.height = v; adapter.applyBox?.(); },
      get scale() { return num(cfg.scale, 1); },
      set scale(v) { cfg.scale = v; adapter.applyBox?.(); },
    };
    folder.add(size, 'width', 40, 1200, 1).name('width');
    folder.add(size, 'height', 40, 1200, 1).name('height');
    folder.add(size, 'scale', 0.1, 4, 0.01).name('scale');

    // CSS-поворот видео вокруг осей (радианы), как у image.
    const rotation = {
      get x() { return num(cfg.rotation?.x); },
      set x(v) { cfg.rotation = { ...(cfg.rotation || {}), x: v }; adapter.applyBox?.(); },
      get y() { return num(cfg.rotation?.y); },
      set y(v) { cfg.rotation = { ...(cfg.rotation || {}), y: v }; adapter.applyBox?.(); },
      get z() { return num(cfg.rotation?.z); },
      set z(v) { cfg.rotation = { ...(cfg.rotation || {}), z: v }; adapter.applyBox?.(); },
    };
    folder.add(rotation, 'x', -Math.PI, Math.PI, 0.01).name('rotation x');
    folder.add(rotation, 'y', -Math.PI, Math.PI, 0.01).name('rotation y');
    folder.add(rotation, 'z', -Math.PI, Math.PI, 0.01).name('rotation z');

    // Прозрачность и перспектива видео.
    const opacity = {
      get value() { return opacityOf(cfg); },
      set value(v) { setOpacity(cfg, v); adapter.applyBox?.(); },
    };
    folder.add(opacity, 'value', 0, 1, 0.01).name('opacity');

    const perspective = {
      get x() { return perspectiveOf(cfg).x; },
      set x(v) { const p = perspectiveOf(cfg); setPerspective(cfg, v, p.y); adapter.applyBox?.(); },
      get y() { return perspectiveOf(cfg).y; },
      set y(v) { const p = perspectiveOf(cfg); setPerspective(cfg, p.x, v); adapter.applyBox?.(); },
    };
    folder.add(perspective, 'x', -180, 180, 1).name('perspective x°');
    folder.add(perspective, 'y', -180, 180, 1).name('perspective y°');

    const feather = {
      get value() { return featherOf(cfg); },
      set value(v) { setFeather(cfg, v); adapter.applyBox?.(); },
    };
    folder.add(feather, 'value', 0, 50, 1).name('feather %');
  }

  // Слой DOM-элемента в оверлее (zOrder → z-index).
  const zOrder = {
    get value() { return zOrderOf(cfg); },
    set value(v) { setZOrder(cfg, v); adapter.applyLayer?.(); },
  };
  folder.add(zOrder, 'value', -20, 20, 1).name('zOrder (слой)');

  const visible = {
    get value() { return !adapter.element?.hidden; },
    set value(v) {
      if (v) runtime.executeActions([{ show: record.id }]);
      else runtime.executeActions([{ hide: record.id }]);
    },
  };
  folder.add(visible, 'value').name('visible').listen();

  folder.add({ copy: () => onCopy(record) }, 'copy').name('Copy config');
}

function buildEffectFolder(folder, record, { onCopy, runtime }) {
  const adapter = record.adapter;
  const mesh = adapter.mesh;
  if (!mesh) return;
  const cfg = adapter.config;
  // Смещение/перспектива живут на группе-держателе, поворот — на плоскости.
  const holder = adapter.group || mesh;

  const offset = {
    get x() { return num(holder.position.x); },
    set x(v) { holder.position.x = v; cfg.offset = { ...(cfg.offset || {}), x: v }; },
    get y() { return num(holder.position.y, 0.02); },
    set y(v) { holder.position.y = v; cfg.offset = { ...(cfg.offset || {}), y: v }; },
    get z() { return num(holder.position.z); },
    set z(v) { holder.position.z = v; cfg.offset = { ...(cfg.offset || {}), z: v }; },
  };
  folder.add(offset, 'x', -3, 3, 0.01).name('offset x');
  folder.add(offset, 'y', -3, 3, 0.01).name('offset y');
  folder.add(offset, 'z', -3, 3, 0.01).name('offset z');

  const rotation = {
    // mesh лежит горизонтально (rotation.x = -PI/2), правим поворот вокруг нормали.
    get value() { return num(mesh.rotation.z); },
    set value(v) { mesh.rotation.z = v; cfg.rotation = v; },
  };
  folder.add(rotation, 'value', -Math.PI, Math.PI, 0.01).name('rotation');

  // Перспектива — доп. 3D-наклон группы в градусах (cfg.perspective), как у image/model.
  const perspective = {
    get x() { return perspectiveOf(cfg).x; },
    set x(v) { const p = perspectiveOf(cfg); setPerspective(cfg, v, p.y); adapter.applyTransform?.(); },
    get y() { return perspectiveOf(cfg).y; },
    set y(v) { const p = perspectiveOf(cfg); setPerspective(cfg, p.x, v); adapter.applyTransform?.(); },
  };
  folder.add(perspective, 'x', -180, 180, 1).name('perspective x°');
  folder.add(perspective, 'y', -180, 180, 1).name('perspective y°');

  const size = {
    get value() { return num(mesh.geometry?.parameters?.width, 1); },
    set value(v) {
      mesh.geometry.dispose();
      mesh.geometry = new mesh.geometry.constructor(v, v);
      cfg.size = v;
    },
  };
  folder.add(size, 'value', 0.1, 6, 0.05).name('size');

  // Прозрачность и радиальная растушёвка эффекта (общие для всех overlay-модулей).
  const opacity = {
    get value() { return opacityOf(cfg); },
    set value(v) { const n = setOpacity(cfg, v); adapter.setOpacity?.(n); },
  };
  folder.add(opacity, 'value', 0, 1, 0.01).name('opacity');

  const feather = {
    get value() { return featherOf(cfg); },
    set value(v) { const n = setFeather(cfg, v); adapter.setFeather?.(n); },
  };
  folder.add(feather, 'value', 0, 50, 1).name('feather %');

  // Параметры uniform-ов эффекта: цвет и числовые настройки (например, glow).
  const uniforms = adapter.effect?.material?.uniforms || {};
  const fragmentShader = adapter.effect?.material?.fragmentShader || '';
  if (uniforms.uColor) {
    const color = {
      get value() { return '#' + uniforms.uColor.value.getHexString(); },
      set value(v) { uniforms.uColor.value.set(v); cfg.color = v; },
    };
    folder.addColor(color, 'value').name('color');
  }
  const bindUniform = (key, uniformName, min, max, step) => {
    const uniform = uniforms[uniformName];
    if (!uniform) return;
    const proxy = {
      get value() { return num(uniform.value); },
      set value(v) { uniform.value = v; cfg[key] = v; },
    };
    folder.add(proxy, 'value', min, max, step).name(key);
  };
  if (fragmentShader.includes('uIntensity')) bindUniform('intensity', 'uIntensity', 0, 3, 0.05);
  bindUniform('falloff', 'uFalloff', 0.5, 10, 0.1);
  bindUniform('core', 'uCore', 0, 1, 0.01);
  bindUniform('pulse', 'uPulse', 0, 1, 0.01);
  bindUniform('pulseSpeed', 'uPulseSpeed', 0, 10, 0.1);
  bindUniform('spill', 'uSpill', 0, 3, 0.01);
  bindUniform('spillRange', 'uSpillRange', 0.2, 5, 0.05);

  // Слой эффекта (zOrder → renderOrder, над базовым порядком модуля).
  const zOrder = {
    get value() { return zOrderOf(cfg); },
    set value(v) { setZOrder(cfg, v); adapter.applyLayer?.(); },
  };
  folder.add(zOrder, 'value', -20, 20, 1).name('zOrder (слой)');

  const visible = {
    get value() { return mesh.visible; },
    set value(v) {
      if (v) runtime.executeActions([{ show: record.id }]);
      else runtime.executeActions([{ hide: record.id }]);
    },
  };
  folder.add(visible, 'value').name('visible').listen();

  folder.add({ copy: () => onCopy(record) }, 'copy').name('Copy config');
}

// === Сборка фрагмента config для элемента ====================

function collectSnippet(record) {
  const cfg = record.adapter.config || {};
  const base = { type: cfg.type || record.type };
  if (cfg.path) base.path = cfg.path;
  if (cfg.src) base.src = cfg.src;
  if (cfg.template) base.template = cfg.template;
  if (cfg.effect) base.effect = cfg.effect;
  if (cfg.preset) base.preset = cfg.preset;
  if (cfg.placement) base.placement = cfg.placement;

  if (record.type === 'model' || record.type === 'image') {
    base.scale = round(num(cfg.scale, 1));
    const rot = { x: round(num(cfg.rotation?.x)), y: round(num(cfg.rotation?.y)), z: round(num(cfg.rotation?.z)) };
    const off = { x: round(num(cfg.offset?.x)), y: round(num(cfg.offset?.y)), z: round(num(cfg.offset?.z)) };
    if (rot.x || rot.y || rot.z) base.rotation = rot;
    if (off.x || off.y || off.z) base.offset = off;
    const persp = perspectiveOf(cfg);
    if (persp.x || persp.y) base.perspective = { x: round(persp.x), y: round(persp.y) };
    if (record.type === 'image' && cfg.size !== undefined) base.size = round(cfg.size);
    if (record.type === 'image' && cfg.opacity !== undefined) base.opacity = round(cfg.opacity, 2);
    if (record.type === 'image' && cfg.feather !== undefined) base.feather = round(cfg.feather, 1);
    if (zOrderOf(cfg)) base.zOrder = zOrderOf(cfg);
    if (cfg.animation) base.animation = cfg.animation;
    if (cfg.autoplay === false) base.autoplay = false;
  } else if (record.type === 'video') {
    if (cfg.attach) base.attach = cfg.attach;
    if (cfg.at) base.at = { x: round(cfg.at.x, 3), y: round(cfg.at.y, 3) };
    if (cfg.offset) base.offset = { x: round(cfg.offset.x), y: round(cfg.offset.y) };
    if (cfg.anchorHeight !== undefined) base.anchorHeight = round(cfg.anchorHeight);
    if (cfg.smooth !== undefined) base.smooth = round(cfg.smooth);
    if (cfg.width !== undefined) base.width = cfg.width;
    if (cfg.height !== undefined) base.height = cfg.height;
    if (cfg.scale !== undefined) base.scale = round(cfg.scale);
    const rot = { x: round(num(cfg.rotation?.x)), y: round(num(cfg.rotation?.y)), z: round(num(cfg.rotation?.z)) };
    if (rot.x || rot.y || rot.z) base.rotation = rot;
    const persp = perspectiveOf(cfg);
    if (persp.x || persp.y) base.perspective = { x: round(persp.x), y: round(persp.y) };
    if (cfg.opacity !== undefined) base.opacity = round(cfg.opacity, 2);
    if (cfg.feather !== undefined) base.feather = round(cfg.feather, 1);
    if (zOrderOf(cfg)) base.zOrder = zOrderOf(cfg);
  } else if (record.type === 'html') {
    if (cfg.attach) base.attach = cfg.attach;
    if (cfg.at) base.at = { x: round(cfg.at.x, 3), y: round(cfg.at.y, 3) };
    if (cfg.offset) base.offset = { x: round(cfg.offset.x), y: round(cfg.offset.y) };
    if (cfg.anchorHeight !== undefined) base.anchorHeight = round(cfg.anchorHeight);
    if (cfg.smooth !== undefined) base.smooth = round(cfg.smooth);
    if (cfg.follow === false) base.follow = false;
    if (cfg.fixedPoint) base.fixedPoint = { x: round(cfg.fixedPoint.x, 3), y: round(cfg.fixedPoint.y, 3) };
    if (cfg.data) base.data = cfg.data;
    if (cfg.isolate !== undefined) base.isolate = cfg.isolate;
    if (zOrderOf(cfg)) base.zOrder = zOrderOf(cfg);
  } else if (record.type === 'effect') {
    const mesh = record.adapter.mesh;
    if (mesh) {
      if (cfg.color) base.color = cfg.color;
      for (const key of ['intensity', 'falloff', 'core', 'pulse', 'pulseSpeed', 'spill', 'spillRange']) {
        if (cfg[key] !== undefined) base[key] = round(cfg[key]);
      }
      const off = { x: round(num(cfg.offset?.x)), y: round(num(cfg.offset?.y, 0.02)), z: round(num(cfg.offset?.z)) };
      base.offset = cleanObject(off);
      if (cfg.rotation) base.rotation = round(cfg.rotation);
      if (cfg.size !== undefined) base.size = round(cfg.size);
      const persp = perspectiveOf(cfg);
      if (persp.x || persp.y) base.perspective = { x: round(persp.x), y: round(persp.y) };
      if (cfg.opacity !== undefined) base.opacity = round(cfg.opacity, 2);
      if (cfg.feather !== undefined) base.feather = round(cfg.feather, 1);
      if (zOrderOf(cfg)) base.zOrder = zOrderOf(cfg);
    }
  }

  return `${record.id}: ${JSON.stringify(base, null, 2).replace(/\n/g, '\n  ')}`;
}

// === Перетаскивание панели ===================================

// Панель двигается за заголовок (pointer events — мышь и тач).
// Позиция запоминается в localStorage и восстанавливается при следующем запуске.
function makePanelDraggable(gui) {
  const el = gui.domElement;
  const handle = el.querySelector(':scope > .title');
  if (!handle) return;

  const setPosition = (left, top) => {
    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - rect.width);
    const maxTop = Math.max(0, window.innerHeight - rect.height);
    el.style.left = `${Math.min(maxLeft, Math.max(0, left))}px`;
    el.style.top = `${Math.min(maxTop, Math.max(0, top))}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
  };

  // Восстановление позиции с прошлого раза (если панель видима).
  try {
    const saved = JSON.parse(localStorage.getItem(PANEL_POS_KEY) || 'null');
    if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
      setPosition(saved.left, saved.top);
    }
  } catch {
    // localStorage может быть недоступен (приватный режим) — не критично.
  }

  let drag = null;
  let suppressClick = false;

  handle.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = el.getBoundingClientRect();
    drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    };
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // синтетические события/старые браузеры — обойдёмся без capture.
    }
    el.classList.add('dragging');
    e.preventDefault();
  });

  handle.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    suppressClick = true;
    setPosition(drag.left + dx, drag.top + dy);
    e.preventDefault();
  });

  const finishDrag = (e) => {
    if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
    if (drag.moved) {
      try {
        const rect = el.getBoundingClientRect();
        localStorage.setItem(
          PANEL_POS_KEY,
          JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) })
        );
      } catch {
        // не сохранилось — панель всё равно уже перемещена.
      }
    }
    drag = null;
    el.classList.remove('dragging');
    try {
      handle.releasePointerCapture(e.pointerId);
    } catch {
      // см. выше.
    }
    // Клик после перетаскивания не должен сворачивать панель.
    setTimeout(() => {
      suppressClick = false;
    }, 0);
  };

  handle.addEventListener('pointerup', finishDrag);
  handle.addEventListener('pointercancel', finishDrag);

  // Capture-фаза на корне: гасим click раньше обработчика заголовка lil-gui.
  el.addEventListener(
    'click',
    (e) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true
  );

  window.addEventListener('resize', () => {
    if (el.style.display === 'none') return;
    if (!el.style.left && !el.style.top) return;
    const rect = el.getBoundingClientRect();
    setPosition(rect.left, rect.top);
  });
}

// === Инициализация ===========================================

export async function initPositionDebug({ runtime } = {}) {
  if (!runtime) {
    console.warn('[position-debug] runtime не передан');
    return null;
  }

  // lil-gui тянем только когда панель реально включена.
  let GUI;
  try {
    ({ default: GUI } = await import('three/addons/libs/lil-gui.module.min.js'));
  } catch (err) {
    console.error('[position-debug] lil-gui не загружен:', err);
    return null;
  }

  const gui = new GUI({ title: TITLE, width: 320 });
  gui.domElement.classList.add('position-debug-panel');
  makePanelDraggable(gui);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'h' && e.key !== 'H') return;
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    gui.domElement.style.display = gui.domElement.style.display === 'none' ? '' : 'none';
  });

  const onCopy = (record) => {
    const snippet = collectSnippet(record);
    copyText(snippet).then((ok) => {
      console.log(`[position-debug] ${record.id}:\n${snippet}`);
      if (!ok) console.warn('[position-debug] не удалось скопировать в буфер');
    });
  };

  let built = 0;
  for (const record of runtime.items.values()) {
    const type = record.type;
    if (!['model', 'image', 'video', 'html', 'effect'].includes(type)) continue;
    const label = `#${built} ${type} ${record.id}`;
    const folder = gui.addFolder(label);
    try {
      if (type === 'model' || type === 'image') {
        buildModelFolder(folder, record, { onCopy, runtime });
      } else if (type === 'video' || type === 'html') {
        buildDomFolder(folder, record, { onCopy, runtime });
      } else if (type === 'effect') {
        buildEffectFolder(folder, record, { onCopy, runtime });
      }
      built++;
    } catch (err) {
      console.error(`[position-debug] папка "${record.id}" не построена:`, err);
      folder.destroy();
    }
  }

  if (built === 0) {
    const note = gui.addFolder('нет контента');
    note.add({ hint: 'Нет элементов с настройками позиции' }, 'hint').disable();
  }

  console.log(`[position-debug] панель активна (${built} элементов). Клавиша H — скрыть/показать.`);
  return gui;
}
