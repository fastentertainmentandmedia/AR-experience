// ============================================================
// [FILE: service-worker.js]
// Кэш для повторных заходов:
//   - opencv.js / opencv_js.wasm — cache-first (immutable-путь с версией);
//   - статика приложения — stale-while-revalidate;
//   - index.html — network-first с офлайн-фолбэком;
//   - config.json и custom/js/config.js — network-first, чтобы конфиг
//     и счётчики не залипали в кэше.
//
// Работает и на GitHub Pages в подпапке (/AR-experience/), и на
// собственном домене за CDN: все URL разрешаются от scope воркера.
// ============================================================

const SW_VERSION = 'v11';
const CACHE_PREFIX = 'ar-experience';
const SHELL_CACHE = `${CACHE_PREFIX}-shell-${SW_VERSION}`;
const OPENCV_CACHE = `${CACHE_PREFIX}-opencv-${SW_VERSION}`;
const STATIC_CACHE = `${CACHE_PREFIX}-static-${SW_VERSION}`;

const PRECACHE_PATHS = ['./index.html', './privacy.html'];
const OPENCV_PRECACHE_PATHS = [
  './common/vendor/opencv/4.10.0-slim-2/opencv.js',
  './common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm',
];
const INDEX_URL = new URL('./index.html', self.registration.scope).href;

const OPENCV_RE = /\/common\/vendor\/opencv\/[^/]+\/(?:opencv\.js|opencv_js\.wasm)$/;
const CONFIG_RE = /\/config\.json$/;
const APP_CONFIG_RE = /\/custom\/js\/config\.js$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      await shell
        .addAll(PRECACHE_PATHS.map((p) => new URL(p, self.registration.scope).href))
        .catch((err) => console.warn('[sw] shell precache failed:', err));

      // OpenCV кладём в отдельный immutable-кэш, чтобы второй заход
      // (включая офлайн) не зависел от HTTP-кэша браузера.
      // На первом визите файлы обычно уже лежат в HTTP-кэше, поэтому
      // addAll забирает их оттуда без повторной загрузки по сети.
      const opencv = await caches.open(OPENCV_CACHE);
      await Promise.all(
        OPENCV_PRECACHE_PATHS.map((p) => {
          const url = new URL(p, self.registration.scope).href;
          return opencv.add(url).catch((err) => {
            console.warn('[sw] opencv precache failed:', url, err);
          });
        })
      );

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL_CACHE, OPENCV_CACHE, STATIC_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && !keep.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

async function putInCache(cache, request, response) {
  if (!response || !response.ok || response.status !== 200) return;
  try {
    await cache.put(request, response.clone());
  } catch (err) {
    // Например, частичный ответ (206) или переполнение квоты.
    // Ошибка кэширования не должна ломать сетевой ответ.
    console.warn('[sw] не удалось закэшировать:', request.url, err);
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  await putInCache(cache, request, response);
  return response;
}

async function staleWhileRevalidate(event, request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const network = fetch(request).then(async (response) => {
    await putInCache(cache, request, response);
    return response;
  });

  if (cached) {
    // Отдаём кэш сразу, обновление доделываем в фоне.
    event.waitUntil(network.catch(() => {}));
    return cached;
  }

  return network.catch(() => Response.error());
}

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok && response.status === 200) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Внешние CDN (Three.js, шрифты, аналитика) не трогаем.
  if (url.origin !== self.location.origin) return;

  // Видео/аудио и запросы с Range не перехватываем: браузерный <video>
  // запрашивает файл частями (206 Partial Content), которые Cache API
  // не умеет хранить, а ошибка кэширования приводила к ERR_FAILED.
  if (
    request.headers.has('range')
    || request.destination === 'video'
    || request.destination === 'audio'
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      networkFirst(request, SHELL_CACHE, INDEX_URL).catch(
        () => caches.match(INDEX_URL)
      )
    );
    return;
  }

  if (OPENCV_RE.test(url.pathname)) {
    event.respondWith(cacheFirst(request, OPENCV_CACHE));
    return;
  }

  if (CONFIG_RE.test(url.pathname) || APP_CONFIG_RE.test(url.pathname)) {
    event.respondWith(networkFirst(request, STATIC_CACHE));
    return;
  }

  // JS/CSS/модели/картинки: сначала из кэша, обновление — в фоне.
  event.respondWith(staleWhileRevalidate(event, request, STATIC_CACHE));
});
