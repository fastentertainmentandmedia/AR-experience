// ============================================================
// [FILE: custom/js/content-carousel.js]
// Носитель контента: обычная карусель.
// ============================================================

export function initContent({ overlay, config, trackGoal, onEvent }) {
  const slides = config.slides || [];

  const carousel = document.createElement('div');
  carousel.className = 'ar-carousel';
  carousel.id = 'arCarousel';

  const track = document.createElement('div');
  track.className = 'ar-carousel-track';
  track.id = 'arTrack';

  const dots = document.createElement('div');
  dots.className = 'ar-dots';
  dots.id = 'arDots';

  slides.forEach((s) => {
    const slide = document.createElement('div');
    slide.className = 'ar-slide';
    slide.innerHTML = `
      <div class="ar-slide-img" style="background:${s.color}"></div>
      <div class="ar-slide-body">
        <h3>${s.title}</h3>
        <p>${s.text}</p>
      </div>
    `;
    track.appendChild(slide);
  });

  slides.forEach((_, i) => {
    const d = document.createElement('span');
    d.className = 'ar-dot' + (i === 0 ? ' active' : '');
    dots.appendChild(d);
  });

  track.children[0]?.classList.add('active-slide');

  carousel.appendChild(track);
  carousel.appendChild(dots);
  overlay.appendChild(carousel);

  let current = 0;
  let frozenX = null;
  let frozenY = null;
  let SLIDE_WIDTH = 0;

  function measureSlideWidth() {
    const first = track.children[0];
    if (!first) return 0;
    const cs = getComputedStyle(first);
    const w = first.getBoundingClientRect().width;
    const ml = parseFloat(cs.marginLeft) || 0;
    const mr = parseFloat(cs.marginRight) || 0;
    SLIDE_WIDTH = w + ml + mr;
    return SLIDE_WIDTH;
  }

  // Меряем после отрисовки; если 0 — пробуем ещё раз
  function ensureWidth() {
    if (SLIDE_WIDTH > 0) return;
    measureSlideWidth();
  }
  requestAnimationFrame(() => {
    measureSlideWidth();
    slideTo(current); // выставим позицию, когда ширина известна
  });

  function slideTo(index) {
    // страховка: если ширина ещё не измерена — меряем сейчас
    if (SLIDE_WIDTH <= 0) measureSlideWidth();
    // и если всё ещё 0 (элемент скрыт) — не двигаем, но обновим состояние
    const next = Math.max(0, Math.min(slides.length - 1, index));
    const changed = next !== current;
    current = next;
    const offset = -current * SLIDE_WIDTH;
    track.style.transform = `translateX(${offset}px)`;
    [...dots.children].forEach((d, i) => {
      d.classList.toggle('active', i === current);
    });
    [...track.children].forEach((slide, i) => {
      slide.classList.toggle('active-slide', i === current);
    });
    trackGoal?.('slide_view', { number: current });
    if (changed) {
      onEvent?.('change', { value: current, index: current });
    }
  }

  // === Свайп ===
  let startX = 0;
  let dragging = false;

  function onStart(x) {
    ensureWidth();
    dragging = true;
    startX = x;
    track.style.transition = 'none';
  }
  function onMove(x) {
    if (!dragging) return;
    track.style.transform = `translateX(${-current * SLIDE_WIDTH + (x - startX)}px)`;
  }
  function onEnd(x) {
    if (!dragging) return;
    dragging = false;
    track.style.transition = 'transform 0.25s ease';
    const dx = x - startX;
    const th = SLIDE_WIDTH * 0.25;
    if (dx < -th) slideTo(current + 1);
    else if (dx > th) slideTo(current - 1);
    else slideTo(current);
  }

  carousel.addEventListener('touchstart', e => onStart(e.touches[0].clientX), { passive: true });
  carousel.addEventListener('touchmove', e => {
    if (dragging && e.cancelable) e.preventDefault();
    onMove(e.touches[0].clientX);
  }, { passive: false });
  carousel.addEventListener('touchend', e => onEnd(e.changedTouches[0].clientX));
  carousel.addEventListener('mousedown', e => onStart(e.clientX));
  window.addEventListener('mousemove', e => { if (dragging) onMove(e.clientX); });
  window.addEventListener('mouseup', e => { if (dragging) onEnd(e.clientX); });

  // === Точки ===
  [...dots.children].forEach((d, i) => {
    d.addEventListener('click', () => {
      track.style.transition = 'transform 0.25s ease';
      slideTo(i);
    });
  });

  // === Resize ===
  window.addEventListener('resize', () => {
    measureSlideWidth();
    slideTo(current);
  });

  // Держим карточку в пределах экрана (с учётом статус-бара сверху
  // и transform: translate(-50%, -100%), т.е. якорь — нижний центр).
  const SAFE_TOP = 56;
  function clampPosition(x, y) {
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const w = carousel.offsetWidth || 220;
    const h = carousel.offsetHeight || 320;
    const minX = w / 2 + 10;
    const maxX = Math.max(minX, vw - w / 2 - 10);
    const minY = Math.min(h + SAFE_TOP, vh - 10);
    const maxY = Math.max(minY, vh - 10);
    return {
      x: Math.max(minX, Math.min(maxX, x)),
      y: Math.max(minY, Math.min(maxY, y)),
    };
  }

  return {
    // DOM-корень карусели (нужен адаптеру для show/hide и data-item-id)
    element: carousel,

    // Пересчитать ширину слайдов и текущую позицию (после показа элемента)
    refresh() {
      measureSlideWidth();
      slideTo(current);
    },

    setScreenPosition(x, y) {
      if (frozenX !== null) return;
      const p = clampPosition(x, y);
      carousel.style.left = `${p.x}px`;
      carousel.style.top = `${p.y}px`;
    },
    setFixedPosition(x, y) {
      const p = clampPosition(x, y);
      frozenX = p.x;
      frozenY = p.y;
      carousel.style.left = `${p.x}px`;
      carousel.style.top = `${p.y}px`;
    },
    reposition() {
      if (frozenX !== null) {
        const p = clampPosition(frozenX, frozenY);
        carousel.style.left = `${p.x}px`;
        carousel.style.top = `${p.y}px`;
      }
    },
    // === Управление слайдами (для тапа по 3D-объектам) ===
    next() {
      track.style.transition = 'transform 0.25s ease';
      slideTo(current + 1);
    },
    prev() {
      track.style.transition = 'transform 0.25s ease';
      slideTo(current - 1);
    },
    goTo(index) {
      track.style.transition = 'transform 0.25s ease';
      ensureWidth();
      slideTo(index);
    },
    getCurrent() {
      return current;
    },
    getCount() {
      return slides.length;
    },
  };
}