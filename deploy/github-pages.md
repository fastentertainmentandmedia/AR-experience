# Демо на GitHub Pages

GitHub Pages не позволяет задавать свои HTTP-заголовки (`Cache-Control`,
`Content-Encoding`), поэтому для демо:

- `.wasm` отдаётся GitHub Pages с `Content-Type: application/wasm`
  (современные Pages) и с gzip-сжатием, если клиент его поддерживает;
- `immutable`-кэш на год недоступен — зато `service-worker.js` кэширует
  `opencv.js` и `opencv_js.wasm` в Cache Storage: повторные заходы
  берут их локально и не зависят от CDN;
- pre-compressed `.br` на GitHub Pages не используются (Pages не умеет
  выставлять `Content-Encoding: br` для произвольных файлов);
- в репозитории лежит `.nojekyll`, чтобы Pages не обрабатывал файлы
  через Jekyll и отдавал `common/` как есть.

## Публикация

1. Запушьте репозиторий в GitHub.
2. Settings → Pages → Deploy from a branch: ветка `main`, папка `/ (root)`.
3. Сайт будет доступен по адресу
   `https://<user>.github.io/<repo>/`.
4. Все пути в приложении относительные (`./common/...`), а
   `opencv-loader.js` и `sw-register.js` используют `import.meta.url`,
   поэтому подпапка `/repo/` работает без правок.

## Проверка

- `opencv.js` и `opencv_js.wasm` запрашиваются с того же origin;
- Network → `opencv_js.wasm` → `Content-Type: application/wasm`;
- после первого захода в Application → Service Workers воркер активен,
  а в Cache Storage появились `opencv.js` и `opencv_js.wasm`;
- второй заход (даже в офлайн-режиме после первой загрузки) должен
  поднимать приложение из кэша.

## Ограничения GitHub Pages

- Нет управления `Cache-Control`/`Content-Encoding` и нет custom headers.
- Нет Brotli-контроля: Pages сам решает, сжимать ли ответ (обычно gzip).
- Для продакшена с гарантированным brotli, `application/wasm` и
  immutable-кэшем используйте S3 Cloud.ru + CDN VK Cloud —
  см. `deploy/cloud-ru-s3.md`.
