// ============================================================
// [FILE: service-worker.js]
// Кэш для повторных заходов:
//   - opencv.js / opencv_js.wasm и Draco-декодер — cache-first
//     (immutable-путь с версией);
//   - остальная статика приложения (JS/CSS/модели/картинки) —
//     network-first с фолбэком в кэш: после деплоя пользователь
//     получает актуальные файлы, а не старые из кэша;
//   - index.html — network-first с офлайн-фолбэком.
//
// Работает и на GitHub Pages в подпапке (/AR-experience/), и на
// собственном домене за CDN: все URL разрешаются от scope воркера.
//
// ВАЖНО: при деплое новой версии поднимайте SW_VERSION — старые
// кэши удаляются на activate.
// ============================================================

const SW_VERSION = 'v18';
const CACHE_PREFIX = 'ar-experience';
const SHELL_CACHE = `${CACHE_PREFIX}-shell-${SW_VERSION}`;
const OPENCV_CACHE = `${CACHE_PREFIX}-opencv-${SW_VERSION}`;
const DRACO_CACHE = `${CACHE_PREFIX}-draco-${SW_VERSION}`;
const STATIC_CACHE = `${CACHE_PREFIX}-static-${SW_VERSION}`;

const PRECACHE_PATHS = ['./index.html', './privacy.html'];
const OPENCV_PRECACHE_PATHS = [
  './common/vendor/opencv/4.10.0-slim-2/opencv.js',
  './common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm',
];
const DRACO_PRECACHE_PATHS = [
  './common/vendor/draco/1.5.6/draco_decoder.js',
  './common/vendor/draco/1.5.6/draco_decoder.wasm',
  './common/vendor/draco/1.5.6/draco_wasm_wrapper.js',
];
const INDEX_URL = new URL('./index.html', self.registration.scope).href;

const OPENCV_RE = /\/common\/vendor\/opencv\/[^/]+\/(?:opencv\.js|opencv_js\.wasm)$/;
const DRACO_RE = /\/common\/vendor\/draco\/[^/]+\/(?:draco_decoder\.js|draco_decoder\.wasm|draco_wasm_wrapper\.js)$/;

async function precacheImmutable(cacheName, paths) {
  const cache = await caches.open(cacheName);
  await Promise.all(
    paths.map((p) => {
      const url = new URL(p, self.registration.scope).href;
      return cache.add(url).catch((err) => {
        console.warn(`[sw] precache failed (${cacheName}):`, url, err);
      });
    })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shell = await caches.open(SHELL_CACHE);
      await shell
        .addAll(PRECACHE_PATHS.map((p) => new URL(p, self.registration.scope).href))
        .catch((err) => console.warn('[sw] shell precache failed:', err));

      // OpenCV и Draco — отдельные immutable-кэши: повторный заход
      // (включая офлайн) не зависит от HTTP-кэша браузера и внешнего CDN.
      await precacheImmutable(OPENCV_CACHE, OPENCV_PRECACHE_PATHS);
      await precacheImmutable(DRACO_CACHE, DRACO_PRECACHE_PATHS);

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL_CACHE, OPENCV_CACHE, DRACO_CACHE, STATIC_CACHE]);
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

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    // no-cache = условная ревалидация с сервером (дешёвый 304),
    // чтобы после деплоя не отдавался старый файл из HTTP-кэша.
    // Для navigate-запросов init нельзя задавать: Chrome кидает TypeError
    // при попытке пересоздать Request с mode: 'navigate'.
    const response =
      request.mode === 'navigate'
        ? await fetch(request)
        : await fetch(request, { cache: 'no-cache' });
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

  // Immutable vendor: версия в пути, содержимое не меняется.
  if (OPENCV_RE.test(url.pathname)) {
    event.respondWith(cacheFirst(request, OPENCV_CACHE));
    return;
  }

  if (DRACO_RE.test(url.pathname)) {
    event.respondWith(cacheFirst(request, DRACO_CACHE));
    return;
  }

  // JS/CSS/модели/картинки/конфиг: сначала сеть, при офлайне — кэш.
  event.respondWith(networkFirst(request, STATIC_CACHE));
});
