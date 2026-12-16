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

    navigator.serviceWorker
      .register(swUrl, { scope: scope.pathname })
      .then((registration) => {
        window.__swRegistration = registration;
        registration.update?.().catch(() => {});
      })
      .catch((err) => {
        console.warn('[sw] registration failed:', err);
      });
  });
}
