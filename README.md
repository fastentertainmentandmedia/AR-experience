# COMBINE — WebAR-шаблон (AR-PROMO + Edge)

Единый переиспользуемый шаблон WebAR-приложения: размещение 3D-объекта на поверхности по тапу + удержание его в кадре при движении камеры (optical flow + гомография + ORB re-localization), плюс HTML-контент, фильтры камеры, переключение камер и шаринг фото.

Прототипы `AR-PROMO/` и `EDGE/` оставлены без изменений и служат референсами.

## Запуск

Нужен любой статический сервер (ES-модули + `fetch` не работают с `file://`), а для доступа к камере на телефоне — **HTTPS** или `localhost`.

```powershell
# из папки app/
python -m http.server 8765
# открыть http://localhost:8765
```

Внешние зависимости подключаются с CDN (нужна сеть):
- Three.js 0.160.0 (import map в `index.html`)
- OpenCV.js 4.10.0 (`docs.opencv.org`) — трекинг поверхности
- DRACO decoder (`gstatic.com`) — только если модели сжаты Draco
- `lil-gui` через `three/addons` — только при включённом `common/js/debug.js`

## Архитектура

```
app/
├─ index.html               — разметка, import map, подключение OpenCV и счётчиков
├─ config.json              — ID счётчиков аналитики (Яндекс.Метрика, GoatCounter)
├─ privacy.html             — политика конфиденциальности (ссылка из интро-модалки)
├─ common/                  — ОБЩАЯ логика (не меняется под клиента)
│  ├─ css/                  — base.css, layout.css, camera-buttons.css, hud.css
│  ├─ vendor/count.js       — локальный GoatCounter
│  └─ js/
│     ├─ app.js             — точка входа: связывает всё воедино, главный render-loop
│     ├─ camera-manager.js  — getUserMedia: start/stop/switchCamera (один <video>)
│     ├─ camera-controls.js — кнопка фото (share/download), кнопка смены камеры
│     ├─ ar-scene.js        — Three.js сцена, якорь поверхности, тень, перспектива
│     ├─ screen-mapping.js  — корректный cover-маппинг CSS ↔ CV ↔ NDC
│     ├─ tracking/
│     │  ├─ feature-tracker.js  — LK-трекинг точек, ORB re-localization
│     │  ├─ homography.js       — RANSAC-гомография, аффинное разложение
│     │  ├─ object-placement.js — состояние якоря в координатах CV-кадра
│     │  └─ surface-tracker.js  — конечный автомат: размещение/трекинг/потеря/возврат
│     ├─ camera-filters.js  — фабрика фона-камеры с шейдер-пресетом
│     ├─ model-factory.js   — загрузка GLB/GLTF/картинок + анимации
│     ├─ model-animation.js — фабрика процедурных анимаций
│     ├─ overlay-effects.js — фабрика шейдер-эффектов на поверхности
│     ├─ intro-modal.js     — интро-модалка + reopenIntro
│     ├─ analytics.js       — цели Яндекс.Метрики и GoatCounter
│     ├─ debug-overlay.js   — оверлей диагностики трекинга + Copy Debug
│     └─ debug.js           — опциональная панель lil-gui (подключение в index.html)
└─ custom/                  — КАСТОМИЗАЦИЯ ПОД КЛИЕНТА
   ├─ css/                  — theme.css, intro-modal.css, carousel.css
   ├─ js/
   │  ├─ config.js          — APP_CONFIG: весь конфиг клиента
   │  └─ content-carousel.js— HTML-объект (карусель) поверх AR-сцены
   └─ assets/
      ├─ models/            — GLB/GLTF (пример: gift.glb)
      ├─ images/            — PNG/JPG для type: 'image'
      ├─ filters/           — пресеты фильтра камеры
      ├─ overlays/          — шейдер-эффекты на поверхности
      └─ animations/        — процедурные анимации моделей
```

### Поток работы

1. Загружается `config.json` (счётчики) и `APP_CONFIG` из `custom/js/config.js`.
2. Интро-модалка (тексты из `APP_CONFIG.intro`) → по «ОК» запускается камера.
   Ссылка на `privacy.html` ставит `sessionStorage.reopenIntro=1`; при возврате модалка показывается снова.
3. `CameraManager.start()` открывает поток в единственный `<video id="ar-video">`.
4. Фон рендерится через `createCameraFilter` (шейдер-пресет из `custom/assets/filters/<preset>.js` либо fallback с чистым видео).
5. Тап по `#glcanvas`:
   - луч по плоскости стола (`y = 0`) должен попасть в поверхность;
   - `SurfaceTracker.placeAtCss` берёт grayscale-кадр в `#cvcanvas` (640×480), находит углы в радиусе 100 px, сохраняет ORB-эталон;
   - при успехе `ARScene.placeAtCss` ставит якорь, включаются модели, шейдер-оверлей и HTML-карточка.
6. Каждый кадр `setAnimationLoop`:
   - `tracker.processFrame()` — LK-трекинг → RANSAC-гомография → координата якоря в CV;
   - при потере точек/гомографии — попытки ORB re-localization раз в 300 мс;
   - `scene.updateAnchorFromCv()` — CV → CSS (cover) → NDC → луч → точка на столе;
   - `scene.updatePerspective()` — yaw/наклон по аффинной части гомографии;
   - обновление фильтра, оверлея, glTF-микшеров, процедурных анимаций;
   - рендер; HTML-карусель следует за экранной позицией якоря (сглаживание 0.08);
   - отрисовка debug-оверлея (если включён).
7. Кнопки: затвор — снимок WebGL-канваса (фон+фильтр+объект), `navigator.share({files})` или скачивание `ar-photo.png`; смена камеры — `CameraManager.switchCamera()`, сброс трекинга и размещения, приглашение тапнуть заново.

## Кастомизация под нового клиента

Копируем папку `app/`, меняем только `custom/`, `config.json`, `privacy.html` (при необходимости) и `custom/js/config.js`.

### `custom/js/config.js` — поля `APP_CONFIG`

| Поле | Назначение |
|---|---|
| `name` | Заголовок страницы (`document.title`) |
| `skipIntro` | `true` — не показывать интро-модалку (для отладки; `reopenIntro` имеет приоритет) |
| `intro` | `{ title, text, button }` — тексты модалки |
| `camera` | `{ facingMode: 'environment'\|'user', cvWidth: 640, cvHeight: 480 }` |
| `carousel` | `false` — не подключать HTML-контент |
| `carouselFollow` | `true` — карточка следует за объектом; `false` — фиксируется по центру (как в AR-PROMO) |
| `contentOffset` | `{ x, y }` — смещение карточки относительно объекта, CSS px |
| `contentAnchorHeight` | Высота точки привязки карточки над поверхностью (мир. ед.) |
| `slides` | Массив слайдов карусели: `{ title, text, color }` |
| `filter.preset` | `'none'` или имя файла в `custom/assets/filters/<preset>.js` |
| `overlay` | `{ effect, color, size, offset:{x,y,z}, rotation }`; `effect: 'none'` — без эффекта |
| `model` / `models` | Один объект или массив (см. ниже) |
| `shadow` | `{ enabled, size }` — контактная тень под объектом |
| `debugTools` | `false` — скрыть кнопки Debug / Copy Debug (в продакшене рекомендуется `false`) |

Элемент `models`:

```js
{
  type: 'model',                  // 'model' (GLB/GLTF) | 'image' (PNG/JPG)
  path: './custom/assets/models/gift.glb',
  scale: 0.5,
  rotation: { x: 0, y: 0, z: 0 }, // радианы
  offset: { x: 0, y: 0, z: 0 },   // смещение от точки тапа
  animation: 'giftBox',           // 'none' | имя файла в custom/assets/animations/
  clip: '',                       // имя glTF-анимации (пусто — первая из файла)
  size: 0.5,                      // только для type:'image' — размер большей стороны
}
```

### Свои ассеты

- **Фильтр камеры** — `custom/assets/filters/<name>.js`:
  экспортирует `PRESET_ID` (число) и `FRAGMENT_SHADER`. Uniform-ы: `sampler2D uTexture`, `float uTime`, `float uPreset` (0 — выключен, `PRESET_ID` — включён), `vec2 uVideoAspect`, `vec2 uScreenAspect`; `varying vec2 vUv`. Образец с `coverUV` — `sepia.js` / `mono.js` / `neonAsia.js`. Если uPreset не проверять, фильтр будет применяться всегда.
- **Шейдер-оверлей на поверхности** — `custom/assets/overlays/<name>.js`:
  экспортирует `FRAGMENT_SHADER`, опционально `VERTEX_SHADER` и `PLANE_SIZE`; uniform-ы `uTime`, `uProgress` (0..1, плавное появление), `uColor`. Плоскость горизонтальна (XZ) и лежит в `anchorRoot`.
- **Процедурная анимация** — `custom/assets/animations/<name>.js`:
  `export function createAnimation({ model, basePosition, baseRotation }) { return { update(delta, time) {...}, reset?() {...} } }`. Перед каждым `update` фабрика восстанавливает `basePosition`/`baseRotation`, так что задавайте смещения относительно них. `model` — корневая группа инстанса (её `scale`/`position`/`rotation` заданы из конфига).
- **3D-модели** — `custom/assets/models/*.glb|gltf`. Поддерживаются встроенные glTF-анимации (`clip`), DRACO, несколько инстансов, SkeletonUtils-клонирование.
- **HTML-контент** — `custom/js/content-carousel.js`: `export function initContent({ overlay, config, trackGoal })`, возвращает `{ setScreenPosition(x, y), setFixedPosition(x, y), reposition() }`. Можно заменить на свою вёрстку, сохранив этот интерфейс.
- **Стили** — `custom/css/theme.css` (цвета, кнопки), `intro-modal.css`, `carousel.css`.

Отсутствующие модули не ломают приложение: фильтр откатывается на чистое видео, оверлей — на «ничего», модель пропускается с ошибкой в консоли, анимация — на статичный объект.

## Аналитика

`config.json`:

```json
{
  "yandexMetrikaId": 0,
  "goatcounterUrl": ""
}
```

- `yandexMetrikaId` > 0 — подключает Метрику (`analytics.js`).
- `goatcounterUrl` — endpoint; `count.js` подключён локально (`common/vendor/count.js`). Если на теге `data-goatcounter` endpoint не задан, он берётся из `config.json`.
- Цели: `intro_close`, `object_placed`, `photo_taken`, `camera_switched`, `slide_view` (с `{ number }`).

## Отладка

- Кнопка **Debug** — оверлей трекинга (точки LK, область поиска, якорь, статистика).
- Кнопка **Copy Debug** — копирует диагностику в буфер (трекинг, фильтр, оверлей, модели, состояние камеры).
- Публичные объекты: `window.__AR_APP__`, `window.__AR_MODELS__`, `window.__AR_CAMERA_FILTER__`, `window.__AR_OVERLAY_EFFECT__`.
- Панель **lil-gui**: раскомментировать в `index.html` строку
  `<script type="module" src="./common/js/debug.js"></script>` (клавиша `H` скрывает/показывает панель).
- В продакшене: `skipIntro: false`, `debugTools: false`, строка `debug.js` закомментирована.

## Примечания

- Все координаты тапов и отладочной отрисовки используют реальный viewport (CSS-поворот `body` для «форс-портрета» убран намеренно).
- При переключении камеры объект сбрасывается — нужно тапнуть по поверхности заново.
- Для съёмки фото на iOS Safari и шаринга файлов требуется HTTPS.
