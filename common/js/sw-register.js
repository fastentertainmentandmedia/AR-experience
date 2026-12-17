// ============================================================
// [FILE: common/js/sw-register.js]
// Регистрация service worker относительно корня приложения.
// Работает в подпапке GitHub Pages и на корне своего домена.
// ============================================================

const isSecure =
  location.protocol === 'https:' ||
  location.hostname === 'localhost' ||
  location.hostname === '127.0.0.1';

if ('serviceWorker' in navigator && isSecure && !window.__DISABLE_SW__) {
  window.addEventListener('load', () => {
    const swUrl = new URL('../../service-worker.js', import.meta.url);
    const scope = new URL('../../', import.meta.url);

    // Если страницей уже управляет старый service worker, после установки
    // новой версии перезагрузим страницу один раз — иначе до перезагрузки
    // она продолжит получать старые файлы из старого кэша.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register(swUrl, { scope: scope.pathname })
      .then((registration) => {
        window.__swRegistration = registration;
        registration.update?.().catch(() => {});
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
              worker.postMessage('SKIP_WAITING');
            }
          });
        });
      })
      .catch((err) => {
        console.warn('[sw] registration failed:', err);
      });
  });
}
