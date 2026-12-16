// ============================================================
// [FILE: common/js/screen-mapping.js]
// Пересчёт координат между CSS-экраном (viewport контейнера)
// и кадром камеры (CV / video), с учётом object-fit: cover.
// Используется и для тапа (css -> cv), и для отрисовки
// HTML-оверлея/дебага (cv -> css).
// ============================================================

/**
 * CSS-точка внутри элемента (0..rect.width, 0..rect.height)
 * -> координаты в пикселях CV-кадра.
 */
export function cssToCv(cssX, cssY, rectW, rectH, cvW, cvH) {
  const u = cssX / rectW;
  const v = cssY / rectH;

  const screenAspect = rectW / rectH;
  const videoAspect = cvW / cvH;

  let cu;
  let cvv;

  if (screenAspect > videoAspect) {
    // Экран шире видео: видео обрезается сверху/снизу.
    const visible = videoAspect / screenAspect;
    cu = u;
    cvv = (1 - visible) / 2 + v * visible;
  } else {
    // Экран уже видео: видео обрезается слева/справа.
    const visible = screenAspect / videoAspect;
    cu = (1 - visible) / 2 + u * visible;
    cvv = v;
  }

  return {
    x: cu * cvW,
    y: cvv * cvH,
    inside: cu >= 0 && cu <= 1 && cvv >= 0 && cvv <= 1,
  };
}

/**
 * Точка в пикселях CV-кадра -> CSS-координаты внутри элемента.
 * Обратна cssToCv().
 */
export function cvToCss(cvX, cvY, cvW, cvH, rectW, rectH) {
  const cu = cvX / cvW;
  const cvv = cvY / cvH;

  const screenAspect = rectW / rectH;
  const videoAspect = cvW / cvH;

  let u;
  let v;

  if (screenAspect > videoAspect) {
    const visible = videoAspect / screenAspect;
    u = cu;
    v = (cvv - (1 - visible) / 2) / visible;
  } else {
    const visible = screenAspect / videoAspect;
    u = (cu - (1 - visible) / 2) / visible;
    v = cvv;
  }

  return {
    x: u * rectW,
    y: v * rectH,
  };
}
