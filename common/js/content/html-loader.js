// ============================================================
// [FILE: common/js/content/html-loader.js]
// Загрузчик HTML-пакетов заказчика.
//
// Пакет — папка custom/assets/html/<name>/:
//   template.html  — разметка (обязательно; для JS-шаблона может быть пустой контейнер)
//   style.css      — стили (опционально, подключаются рядом с разметкой)
//   content.js     — логика (опционально), экспортирует createContent(ctx) или default
//   *              — любые ассеты рядом; в JS доступны через ctx.asset('file.png')
//
// Старый формат custom/js/content/<name>.js тоже поддерживается.
// Явный путь можно указать в template:
//   './custom/assets/html/my-block'      — папка пакета;
//   './custom/assets/html/my-block/x.html' — конкретный HTML-файл;
//   './custom/content/custom.js'         — JS-модуль без пакета.
// ============================================================

const PROJECT_ROOT = new URL('../../../', import.meta.url);
const PACKAGE_ROOT = new URL('custom/assets/html/', PROJECT_ROOT);
const LEGACY_ROOT = new URL('custom/js/content/', PROJECT_ROOT);

// Мемоизация загруженных пакетов: один и тот же template (например,
// 'promo', общий для сценария 1 и AR-сценария) запрашивается один раз,
// а повторный вызов возвращает уже готовый результат. Это же использует
// фоновая предзагрузка (preloadHtmlTemplates) после отрисовки старта.
const templateCache = new Map();

async function fetchText(url) {
  try {
    const response = await fetch(url);
    if (!response || !response.ok) return null;
    return await response.text();
  } catch (err) {
    return null;
  }
}

function shouldResolveUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return false;
  if (raw.startsWith('#')) return false;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return false;
  return true;
}

function resolveSrcset(value, baseUrl) {
  return String(value)
    .split(',')
    .map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return '';
      const pieces = trimmed.split(/\s+/);
      const url = pieces.shift();
      if (!shouldResolveUrl(url)) return trimmed;
      try {
        pieces.unshift(new URL(url, baseUrl).href);
      } catch (err) {
        pieces.unshift(url);
      }
      return pieces.join(' ');
    })
    .filter(Boolean)
    .join(', ');
}

function resolveCssUrls(css, baseUrl) {
  return String(css).replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    (match, quote, url) => {
      if (!shouldResolveUrl(url)) return match;
      try {
        return `url(${quote}${new URL(url.trim(), baseUrl).href}${quote})`;
      } catch (err) {
        return match;
      }
    }
  );
}

/**
 * Относительные пути в template.html разрешаем от самого файла шаблона,
 * чтобы картинки/ссылки в пакете работали так же, как в CSS рядом с ним.
 */
function resolveTemplateUrls(html, templateUrl) {
  if (!html || typeof document === 'undefined') return html;
  try {
    const template = document.createElement('template');
    template.innerHTML = html;

    const urlAttrs = ['src', 'href', 'poster', 'data'];
    for (const el of template.content.querySelectorAll('*')) {
      for (const attr of urlAttrs) {
        if (!el.hasAttribute(attr)) continue;
        const value = el.getAttribute(attr);
        if (!shouldResolveUrl(value)) continue;
        try {
          el.setAttribute(attr, new URL(value, templateUrl).href);
        } catch (err) {
          /* оставляем исходное значение */
        }
      }

      for (const attr of ['srcset', 'imagesrcset']) {
        if (!el.hasAttribute(attr)) continue;
        el.setAttribute(attr, resolveSrcset(el.getAttribute(attr), templateUrl));
      }

      if (el.hasAttribute('style')) {
        el.setAttribute('style', resolveCssUrls(el.getAttribute('style'), templateUrl));
      }
      if (el.tagName.toLowerCase() === 'style') {
        el.textContent = resolveCssUrls(el.textContent, templateUrl);
      }
    }

    return template.innerHTML;
  } catch (err) {
    return html;
  }
}

async function loadPackage({ baseUrl, templateUrl }) {
  const htmlUrl = templateUrl || new URL('template.html', baseUrl).href;
  const resolvedBase = new URL('./', htmlUrl);
  const styleUrl = new URL('style.css', resolvedBase).href;
  const scriptUrl = new URL('content.js', resolvedBase).href;

  // Шаблон, стили и скрипт запрашиваем одной волной (раньше style/script
  // ждали ответа по template.html — лишний RTT на старте).
  const [html, styleText, scriptText] = await Promise.all([
    fetchText(htmlUrl),
    fetchText(styleUrl),
    fetchText(scriptUrl),
  ]);
  if (html === null) return null;

  const hasStyle = styleText !== null;
  const hasScript = scriptText !== null;

  let module = null;
  if (hasScript) {
    try {
      module = await import(scriptUrl);
    } catch (err) {
      console.warn(`[content] content.js пакета не загружен (${scriptUrl}):`, err);
    }
  }

  return {
    kind: 'package',
    html: resolveTemplateUrls(html, htmlUrl),
    styles: hasStyle ? [styleUrl] : [],
    module,
    baseUrl: resolvedBase.href,
    source: htmlUrl,
  };
}

async function loadLegacyModule(url) {
  const module = await import(url);
  return {
    kind: 'legacy',
    html: '',
    styles: [],
    module,
    baseUrl: document.baseURI,
    source: url,
  };
}

/**
 * Загрузить HTML-шаблон по имени или пути.
 * Возвращает:
 *   {
 *     kind: 'package' | 'legacy',
 *     html, styles, module, baseUrl, source
 *   }
 */
export function loadHtmlTemplate(template) {
  const raw = String(template ?? '').trim();
  if (!raw) return Promise.reject(new Error('не задано имя HTML-шаблона'));

  const cached = templateCache.get(raw);
  if (cached) return cached;

  const promise = loadHtmlTemplateUncached(raw);
  templateCache.set(raw, promise);
  promise.catch(() => {
    if (templateCache.get(raw) === promise) templateCache.delete(raw);
  });
  return promise;
}

async function loadHtmlTemplateUncached(raw) {
  const lower = raw.toLowerCase();

  if (lower.endsWith('.js')) {
    return loadLegacyModule(new URL(raw, document.baseURI).href);
  }

  if (lower.endsWith('.html')) {
    const htmlUrl = new URL(raw, document.baseURI).href;
    const loaded = await loadPackage({ baseUrl: new URL('./', htmlUrl), templateUrl: htmlUrl });
    if (!loaded) throw new Error(`HTML-файл не найден: ${htmlUrl}`);
    return loaded;
  }

  if (raw.includes('/') || raw.startsWith('.') || raw.endsWith('/')) {
    const baseRaw = raw.startsWith('.') || raw.startsWith('/')
      ? raw
      : `./${raw}`;
    const baseUrl = new URL(baseRaw.endsWith('/') ? baseRaw : `${baseRaw}/`, document.baseURI);
    const loaded = await loadPackage({ baseUrl });
    if (!loaded) {
      throw new Error(`HTML-пакет не найден: ${new URL('template.html', baseUrl).href}`);
    }
    return loaded;
  }

  const packageBase = new URL(`${encodeURIComponent(raw)}/`, PACKAGE_ROOT);
  const packageLoaded = await loadPackage({ baseUrl: packageBase });
  if (packageLoaded) return packageLoaded;

  const legacyUrl = new URL(`${encodeURIComponent(raw)}.js`, LEGACY_ROOT).href;
  try {
    return await loadLegacyModule(legacyUrl);
  } catch (err) {
    throw new Error(
      `HTML-шаблон "${raw}" не найден: нет custom/assets/html/${raw}/template.html ` +
      `и рабочего custom/js/content/${raw}.js`
    );
  }
}

/**
 * Фоновая предзагрузка нескольких HTML-пакетов.
 * Ошибки не пробрасываются: предзагрузка не должна ломать приложение,
 * при реальном монтировании ошибка всплывёт в адаптере.
 */
export async function preloadHtmlTemplates(templates = []) {
  const unique = [];
  for (const value of templates) {
    if (typeof value !== 'string') continue;
    const raw = value.trim();
    if (!raw || unique.includes(raw)) continue;
    unique.push(raw);
  }
  await Promise.all(
    unique.map((raw) =>
      loadHtmlTemplate(raw).catch((err) => {
        console.warn(`[content] предзагрузка шаблона "${raw}" не удалась:`, err);
        return null;
      })
    )
  );
}

const documentStyles = new Map();

/**
 * Подключить CSS пакета в документ (для isolate: false).
 * Возвращает функцию освобождения — стиль удаляется после последнего элемента.
 */
export function acquireDocumentStyles(urls = []) {
  const acquired = [];
  for (const url of urls) {
    let entry = documentStyles.get(url);
    if (!entry) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = url;
      link.dataset.arHtmlStyle = url;
      document.head.appendChild(link);
      entry = { link, count: 0 };
      documentStyles.set(url, entry);
    }
    entry.count += 1;
    acquired.push(url);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const url of acquired) {
      const entry = documentStyles.get(url);
      if (!entry) continue;
      entry.count -= 1;
      if (entry.count <= 0) {
        entry.link.remove();
        documentStyles.delete(url);
      }
    }
  };
}
