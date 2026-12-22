// ============================================================
// [FILE: common/js/opencv-loader.js]
// Загрузчик slim-сборки OpenCV.js (WASM отдельным файлом).
// Вызывается лениво: shell (common/js/app.js) и AR-рантайм стартуют
// загрузку в фоне после отрисовки стартового экрана (или сразу в
// legacy-потоке), а перед запуском камеры дожидаются мемоизированного
// промиса loadOpenCV().
//
// - opencv.js и opencv_js.wasm лежат в common/vendor/opencv/<version>/
// - путь относительный, поэтому работает и на GitHub Pages в подпапке,
//   и на своём домене/S3+CDN;
// - wasm НЕ упакован в base64: Emscripten получает отдельный .wasm
//   и компилирует его через WebAssembly.instantiateStreaming (при
//   корректном Content-Type: application/wasm), с fetch-фолбэком;
// - после загрузки window.cv — это уже готовый модуль (не Promise),
//   поэтому весь существующий код с глобальным `cv` работает без правок.
// ============================================================

const OPENCV_VERSION = '4.10.0-slim-2';

const OPENCV_BASE = new URL(
  `../vendor/opencv/${OPENCV_VERSION}/`,
  import.meta.url
);
const SCRIPT_URL = new URL('opencv.js', OPENCV_BASE).href;
const WASM_URL = new URL('opencv_js.wasm', OPENCV_BASE).href;

let loadPromise = null;

function markReady(module) {
  window.cv = module;
  window.__cvModule = module;
  window.__cvReady = true;
  window.__OPENCV_SCRIPT_URL__ = SCRIPT_URL;
  window.__OPENCV_WASM_URL__ = WASM_URL;

  window.__resolveCvReady?.(module);
  window.dispatchEvent(new Event('cv-ready'));
  return module;
}

/**
 * Загрузить OpenCV.js и дождаться инициализации WASM.
 * Повторные вызовы возвращают один и тот же Promise.
 * @returns {Promise<any>} готовый модуль OpenCV
 */
export function loadOpenCV() {
  if (loadPromise) return loadPromise;

  loadPromise = new Promise((resolve, reject) => {
    // UMD-обёртка OpenCV читает глобальный Module и передаёт его в фабрику.
    // locateFile гарантирует, что .wasm будет взят из нашей папки, а не
    // относительно URL скрипта (важно для CDN/подпапок GitHub Pages).
    window.Module = {
      locateFile(path, prefix) {
        if (path.endsWith('.wasm')) return WASM_URL;
        return prefix + path;
      },
      onAbort(reason) {
        console.error('[opencv] runtime abort:', reason);
      },
    };

    // Если на странице уже есть готовый cv (например, тёплый bfcache) —
    // не загружаем второй экземпляр.
    if (window.cv && typeof window.cv.then !== 'function') {
      resolve(markReady(window.cv));
      return;
    }

    delete window.cv;

    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.dataset.opencvSlim = OPENCV_VERSION;

    script.onload = () => {
      // UMD-обёртка возвращает Promise: cv(Module). Ждём компиляцию wasm.
      Promise.resolve(window.cv)
        .then((module) => {
          if (!module || typeof module.findHomography !== 'function') {
            throw new Error(
              'OpenCV загрузился, но нужные функции недоступны. ' +
              'Проверьте whitelist сборки и Content-Type для .wasm.'
            );
          }
          resolve(markReady(module));
        })
        .catch((err) => {
          window.__cvLoadError = err;
          console.error('[opencv] init failed:', err);
          reject(err);
        });
    };

    script.onerror = () => {
      const err = new Error(`Не удалось загрузить ${SCRIPT_URL}`);
      window.__cvLoadError = err;
      console.error('[opencv] script load failed:', err);
      reject(err);
    };

    document.head.appendChild(script);
  });

  // Удобно для app.js/debug: единый промис на всю страницу.
  window.__cvReadyPromise = loadPromise;
  return loadPromise;
}

/** Диагностика для debug-оверлея. */
export function getOpenCvInfo() {
  return {
    version: OPENCV_VERSION,
    scriptUrl: SCRIPT_URL,
    wasmUrl: WASM_URL,
    ready: window.__cvReady === true,
    error: window.__cvLoadError?.message ?? null,
  };
}
