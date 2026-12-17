// ============================================================
// [FILE: common/js/content/filter-manager.js]
// Менеджер фильтров камеры и адаптер фильтра для FlowRuntime.
//
// Базовый пасс (preset 'none') всегда рисует видео камеры.
// Активным может быть только один фильтр: при показе фильтра
// базовый пасс и остальные фильтры скрываются.
// ============================================================

import { createCameraFilter } from '../camera-filters.js';

export function createFilterManager({ scene, video, videoTexture, container }) {
  const base = createCameraFilter({
    scene,
    videoTexture,
    video,
    container,
    preset: 'none',
    filterModule: null,
    presetIdle: 'none',
  });
  base.deactivate();
  base.mesh.visible = true;

  const entries = new Map();
  let activeId = null;

  function add({ id, preset, filterModule }) {
    const key = String(id);
    const filter = createCameraFilter({
      scene,
      videoTexture,
      video,
      container,
      preset,
      filterModule,
      presetIdle: 'none',
    });
    filter.deactivate();
    filter.mesh.visible = false;
    entries.set(key, { id: key, preset, filter, filterModule });
    return entries.get(key);
  }

  function activate(id) {
    let key = id !== undefined && id !== null ? String(id) : null;
    if (key && !entries.has(key)) {
      console.warn(`[filter] фильтр "${key}" не зарегистрирован`);
      key = null;
    }

    for (const [entryId, entry] of entries) {
      if (entryId === key) {
        entry.filter.mesh.visible = true;
        entry.filter.activate();
      } else {
        entry.filter.deactivate();
        entry.filter.mesh.visible = false;
      }
    }

    activeId = key;
    base.mesh.visible = !key;
    if (!key) base.deactivate();
    return true;
  }

  function deactivate(id) {
    if (activeId === String(id)) activate(null);
  }

  function update(delta) {
    base.update(delta);
    for (const entry of entries.values()) {
      if (entry.filter.mesh.visible) entry.filter.update(delta);
    }
  }

  function refreshAspects() {
    base.refreshAspects();
    for (const entry of entries.values()) entry.filter.refreshAspects();
  }

  function getActive() {
    return activeId ? entries.get(activeId).filter : base;
  }

  function getActiveId() {
    return activeId;
  }

  function getActivePreset() {
    return activeId ? entries.get(activeId).preset : 'none';
  }

  function has(id) {
    return entries.has(String(id));
  }

  function dispose() {
    base.dispose();
    for (const entry of entries.values()) entry.filter.dispose();
    entries.clear();
    activeId = null;
  }

  return {
    base,
    entries,
    add,
    activate,
    deactivate,
    update,
    refreshAspects,
    getActive,
    getActiveId,
    getActivePreset,
    has,
    dispose,
  };
}

export async function createFilterAdapter({ item, filterManager }) {
  const cfg = item.config || {};
  const preset = cfg.preset ?? cfg.name;
  if (!preset || preset === 'none') {
    throw new Error(`фильтр "${item.id}": не указан preset`);
  }

  let filterModule = null;
  try {
    filterModule = await import(`../../../custom/assets/filters/${preset}.js`);
  } catch (err) {
    console.warn(
      `[filter] фильтр "${preset}" не найден в custom/assets/filters/, ` +
      'использую fallback (чистое видео с coverUV)',
      err
    );
  }

  filterManager.add({ id: item.id, preset, filterModule });

  return {
    id: item.id,
    type: 'filter',
    config: cfg,
    inOverlay: false,

    show() {
      filterManager.activate(item.id);
      return true;
    },

    hide() {
      filterManager.deactivate(item.id);
      return true;
    },

    update() {
      // Фильтры обновляются централизованно через filterManager.update(delta).
    },

    dispose() {},
  };
}
