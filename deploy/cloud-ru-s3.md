# Продакшен: S3 Cloud.ru + CDN VK Cloud

Схема: пользователь → ваш домен → CDN VK Cloud → S3 Cloud.ru (origin).
Приложение и OpenCV лежат в одном бакете; `opencv.js`/`opencv_js.wasm` —
в версионированной папке `common/vendor/opencv/4.10.0-slim-2/`, поэтому для
них безопасно отдавать `Cache-Control: public, max-age=31536000, immutable`.

## 1. Загрузка файлов

```powershell
# один раз: AWS CLI v2 + профиль для S3 Cloud.ru
aws configure --profile cloudru

# из корня репозитория
.\scripts\deploy-s3.ps1 -Bucket <bucket> -Profile cloudru `
  -EndpointUrl https://storage.cloud.ru
```

Скрипт:

- загружает статику приложения;
- `index.html`, `privacy.html`, `config.json`, `service-worker.js`,
  `opencv-loader.js` — с `Cache-Control: no-cache`;
- `opencv.js` — `Content-Type: application/javascript; charset=utf-8`,
  `Cache-Control: public, max-age=31536000, immutable`;
- `opencv_js.wasm` — `Content-Type: application/wasm`,
  `Cache-Control: public, max-age=31536000, immutable`;
- по умолчанию загружает **заранее сжатые** `.br`-файлы под теми же
  ключами с `Content-Encoding: br` (гарантированный brotli ~0,8–1,5 МБ
  по сети независимо от настроек CDN).

Если CDN VK Cloud сам умеет сжимать `application/wasm`, используйте
`-NoPrecompress` — тогда в S3 лежит несжатый `.wasm`, а CDN отдаёт
`Content-Encoding: br` по `Accept-Encoding`. Не включайте сжатие в CDN
одновременно с precompress, иначе получится двойное кодирование.

## 2. Метаданные объектов (если загружаете вручную)

| Объект | Content-Type | Cache-Control | Content-Encoding |
|---|---|---|---|
| `opencv_js.wasm` | `application/wasm` | `public, max-age=31536000, immutable` | `br` (если precompress) |
| `opencv.js` | `application/javascript; charset=utf-8` | `public, max-age=31536000, immutable` | `br` (если precompress) |
| `index.html`, `privacy.html` | `text/html; charset=utf-8` | `no-cache` | — |
| `config.json` | `application/json; charset=utf-8` | `no-cache` | — |
| `service-worker.js` | `application/javascript; charset=utf-8` | `no-cache` | — |

В AWS CLI:

```powershell
aws s3 cp .\common\vendor\opencv\4.10.0-slim-2\opencv_js.wasm.br `
  s3://<bucket>/common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm `
  --content-type application/wasm `
  --content-encoding br `
  --cache-control "public, max-age=31536000, immutable" `
  --metadata-directive REPLACE `
  --profile cloudru --endpoint-url https://storage.cloud.ru
```

## 3. CDN VK Cloud

1. Origin — S3 Cloud.ru (bucket или website endpoint).
2. Включите сжатие Brotli для MIME-типов:
   `application/wasm`, `application/javascript`, `text/javascript`,
   `text/css`, `application/json`, `text/html`.
3. Для precompress-варианта сжатие в CDN для `application/wasm` не нужно:
   origin уже отдаёт `Content-Encoding: br`.
4. Проверьте, что CDN не перезаписывает `Content-Type`, `Cache-Control`,
   `Content-Encoding` и не кэширует `service-worker.js` на год.
5. Если приложение и CDN на **разных origin**, добавьте CORS для
   `https://<ваш-домен>` (GET/HEAD) — см. `deploy/s3-cors.json`.
   Обычно домен приложения проксируется через тот же CDN, и CORS не нужен.
6. Service worker лежит в корне (`/service-worker.js`) — его scope
   совпадает с корнем сайта; заголовок `Service-Worker-Allowed` не нужен.
   Если сайт развёрнут в подпапке, `common/js/sw-register.js` сам
   регистрирует воркер со scope этой подпапки.

## 4. Проверка после деплоя

```powershell
# WASM: тип, сжатие, immutable-кэш
curl.exe -sI -H "Accept-Encoding: br" `
  https://<ваш-домен>/common/vendor/opencv/4.10.0-slim-2/opencv_js.wasm

# Ожидаемо:
#   content-type: application/wasm
#   content-encoding: br
#   cache-control: public, max-age=31536000, immutable
#   content-length: ~0.8-1.5 МБ (для текущей сборки — см. README)
```

Откройте DevTools → Network: запрос `opencv_js.wasm` должен иметь
`Content-Type: application/wasm`, статус 200/206 и тип initiator
`WebAssembly.instantiateStreaming`; в консоли не должно быть предупреждений
`Incorrect response MIME type` и `falling back to ArrayBuffer`.

Повторный заход: `service-worker.js` отдаёт `opencv.js`/`opencv_js.wasm`
из `Cache Storage` (cache-first), а статику — по stale-while-revalidate.

## 5. Инвалидация при обновлении OpenCV

1. Пересоберите `scripts/build-opencv-slim.ps1` (или возьмите новую версию).
2. Поднимите версию в пути (`4.10.0-slim-2` → `4.10.0-slim-3`) и в
   `common/js/opencv-loader.js` (`OPENCV_VERSION`).
3. Поднимите `SW_VERSION` в `service-worker.js`.
4. Задеплойте. Старые immutable-файлы можно удалить из S3 и CDN-кэша
   после того, как HTML обновится на новую версию.
