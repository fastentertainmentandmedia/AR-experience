// ============================================================
// [FILE: common/js/debug.js]
// lil-gui для отладки моделей, фильтра камеры и шейдер-оверлея.
// Подключается строкой в index.html. В продакшене строка
// закомментирована — файл не загружается.
// lil-gui тянется с CDN (three/addons).
// Горячая клавиша H — скрыть/показать панель.
// ============================================================

import GUI from 'three/addons/libs/lil-gui.module.min.js';

function waitFor(cond, cb, { ms = 100, timeout = 15000 } = {}) {
  const start = Date.now();
  const t = setInterval(() => {
    if (cond()) {
      clearInterval(t);
      cb();
    } else if (Date.now() - start > timeout) {
      clearInterval(t);
    }
  }, ms);
}

waitFor(
  () =>
    (window.__AR_MODELS__ && window.__AR_MODELS__.length > 0) ||
    window.__AR_CAMERA_FILTER__ ||
    window.__AR_OVERLAY_EFFECT__,
  () => {
    const gui = new GUI({ title: 'AR Debug' });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'h' && e.key !== 'H') return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      gui.domElement.style.display =
        gui.domElement.style.display === 'none' ? '' : 'none';
    });

    // ============================================================
    // [BLOCK: camera filter]
    // ============================================================
    if (window.__AR_CAMERA_FILTER__) {
      const filter = window.__AR_CAMERA_FILTER__;
      const filterToggle = {
        get active() {
          return filter.getPreset() !== 'none';
        },
        set active(v) {
          if (v) filter.activate();
          else filter.deactivate();
        },
      };
      gui.add(filterToggle, 'active').name('Filter on/off');
    }

    // ============================================================
    // [BLOCK: overlay effect]
    // ============================================================
    if (window.__AR_OVERLAY_EFFECT__) {
      const fx = window.__AR_OVERLAY_EFFECT__;
      const fxProxy = {
        get visible() {
          return fx.mesh.visible;
        },
        set visible(v) {
          if (v) fx.activate();
          else fx.deactivate();
        },
      };
      gui.add(fxProxy, 'visible').name('Overlay FX on/off');

      const sizeProxy = {
        get value() {
          return fx.mesh.geometry.parameters.width;
        },
        set value(v) {
          fx.mesh.geometry.dispose();
          fx.mesh.geometry = new fx.mesh.geometry.constructor(v, v);
        },
      };
      gui.add(sizeProxy, 'value', 0.5, 4.0, 0.1).name('FX Plane Size');

      const colorProxy = {
        get value() {
          return '#' + fx.material.uniforms.uColor.value.getHexString();
        },
        set value(v) {
          fx.material.uniforms.uColor.value.set(v);
        },
      };
      gui.addColor(colorProxy, 'value').name('FX Color');

      const fxHolder = fx.group || fx.mesh;
      const fxPos = {
        get y() { return fxHolder.position.y; },
        set y(v) { fxHolder.position.y = v; },
      };
      gui.add(fxPos, 'y', 0, 0.2, 0.002).name('FX Height');
    }

    // ============================================================
    // [BLOCK: models]
    // ============================================================
    if (window.__AR_MODELS__ && window.__AR_MODELS__.length > 0) {
      const instances = window.__AR_MODELS__;

      let currentIndex = 0;
      const modelSelector = { index: 0 };
      const folder = gui.addFolder('Model');

      if (instances.length > 1) {
        folder.add(
          modelSelector,
          'index',
          Object.fromEntries(
            instances.map((inst, i) => [
              `#${i} ${inst.type} ${inst.config.path.split('/').pop()}`,
              i,
            ])
          )
        )
          .name('Select')
          .onChange((i) => {
            currentIndex = Number(i);
            rebuildModelControls();
          });
      }

      const modelFolder = folder.addFolder('Controls');
      let modelControls = [];

      function clearModelControls() {
        for (const c of modelControls) c.destroy();
        modelControls = [];
      }

      function rebuildModelControls() {
        clearModelControls();
        const inst = instances[currentIndex];
        const model = inst.object;

        modelControls.push(modelFolder.add(model, 'visible').name('Visible'));

        const scaleProxy = {
          get value() { return model.scale.x; },
          set value(v) { model.scale.setScalar(v); },
        };
        modelControls.push(
          modelFolder.add(scaleProxy, 'value', 0.05, 5, 0.01).name('Scale')
        );

        modelControls.push(
          modelFolder.add(model.rotation, 'x', -Math.PI, Math.PI, 0.05).name('Rot X')
        );
        modelControls.push(
          modelFolder.add(model.rotation, 'y', -Math.PI, Math.PI, 0.05).name('Rot Y')
        );
        modelControls.push(
          modelFolder.add(model.rotation, 'z', -Math.PI, Math.PI, 0.05).name('Rot Z')
        );

        modelControls.push(
          modelFolder.add(model.position, 'x', -1, 1, 0.01).name('Offset X')
        );
        modelControls.push(
          modelFolder.add(model.position, 'y', -1, 1, 0.01).name('Offset Y')
        );
        modelControls.push(
          modelFolder.add(model.position, 'z', -1, 1, 0.01).name('Offset Z')
        );

        const copyProxy = {
          copySettings() {
            const lines = instances.map((it) => {
              const o = it.object;
              const base = {
                type: it.type,
                path: it.config.path,
                scale: +o.scale.x.toFixed(2),
                rotation: {
                  x: +o.rotation.x.toFixed(2),
                  y: +o.rotation.y.toFixed(2),
                  z: +o.rotation.z.toFixed(2),
                },
                offset: {
                  x: +o.position.x.toFixed(2),
                  y: +o.position.y.toFixed(2),
                  z: +o.position.z.toFixed(2),
                },
                animation: it.config.animation || 'none',
              };
              return '    ' + JSON.stringify(base);
            });
            const code = `  models: [\n${lines.join(',\n')}\n  ],`;
            navigator.clipboard
              .writeText(code)
              .then(() => {
                console.log('[debug] Скопировано:\n' + code);
                copyProxy._btn.name('✓ Copied!');
                setTimeout(() => copyProxy._btn.name('Copy models'), 1500);
              })
              .catch((err) => console.error('[debug] Не удалось скопировать:', err));
          },
        };
        copyProxy._btn = modelFolder.add(copyProxy, 'copySettings').name('Copy models');
        modelControls.push(copyProxy._btn);
      }

      rebuildModelControls();
    }
  },
  { timeout: 15000 }
);
