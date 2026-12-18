// ============================================================
// [FILE: custom/assets/html/carousel/content.js]
// Карусель как обычный HTML-пакет.
//
// Слайды берутся из data.slides (новый формат) или item.slides
// (старый формат carousel/slides):
//   [{ title, text, color, image }]
//
// Команды flow: next, prev, goTo (payload — номер слайда).
// При смене слайда отправляет событие change:<id> с { value, index }.
// ============================================================

function normalizeSlides(data, item) {
  const source = data.slides ?? item.slides ?? [];
  return Array.isArray(source) ? source : [];
}

export function createContent({ container, data = {}, item = {}, emit, trackGoal }) {
  const carousel = container.querySelector('.ar-carousel');
  const track = container.querySelector('.ar-carousel-track');
  const dots = container.querySelector('.ar-dots');

  const slides = normalizeSlides(data, item);
  let current = 0;
  let slideWidth = 0;

  if (carousel && track && dots) {
    for (const slideCfg of slides) {
      const slide = document.createElement('div');
      slide.className = 'ar-slide';

      const image = document.createElement('div');
      image.className = 'ar-slide-img';
      if (typeof slideCfg?.image === 'string' && slideCfg.image) {
        image.style.backgroundImage = `url("${slideCfg.image.replace(/"/g, '\\"')}")`;
        image.style.backgroundSize = 'cover';
        image.style.backgroundPosition = 'center';
      } else {
        image.style.background = slideCfg?.color || '#6d27df';
      }

      const body = document.createElement('div');
      body.className = 'ar-slide-body';
      const title = document.createElement('h3');
      title.textContent = String(slideCfg?.title ?? '');
      const text = document.createElement('p');
      text.textContent = String(slideCfg?.text ?? '');
      body.appendChild(title);
      body.appendChild(text);

      slide.appendChild(image);
      slide.appendChild(body);
      track.appendChild(slide);

      const dot = document.createElement('span');
      dot.className = `ar-dot${dots.children.length === 0 ? ' active' : ''}`;
      dot.dataset.index = String(dots.children.length);
      dots.appendChild(dot);
    }
  }

  function measureSlideWidth() {
    const first = track?.children?.[0];
    if (!first) {
      slideWidth = 0;
      return 0;
    }
    const cs = getComputedStyle(first);
    const rectWidth = first.getBoundingClientRect().width;
    const width = rectWidth > 0 ? rectWidth : (first.offsetWidth || 220);
    slideWidth = width + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
    return slideWidth;
  }

  function ensureWidth() {
    if (slideWidth <= 0) measureSlideWidth();
    return slideWidth;
  }

  function slideTo(index, { silent = false } = {}) {
    if (slides.length === 0) return current;
    ensureWidth();
    const next = Math.max(0, Math.min(slides.length - 1, Number(index) || 0));
    const changed = next !== current;
    current = next;

    if (track) {
      track.style.transform = `translateX(${-current * slideWidth}px)`;
    }
    if (dots) {
      [...dots.children].forEach((dot, i) => dot.classList.toggle('active', i === current));
    }
    if (track) {
      [...track.children].forEach((slide, i) => {
        slide.classList.toggle('active-slide', i === current);
      });
    }

    if (!silent) {
      trackGoal?.('slide_view', { number: current });
      if (changed) {
        emit?.('change', { value: current, index: current });
      }
    }
    return current;
  }

  // === Свайп / перетаскивание ===
  let drag = null;
  const stopDrag = () => {
    if (!drag) return;
    const active = drag;
    drag = null;
    try {
      if (active.pointerId !== undefined) carousel.releasePointerCapture?.(active.pointerId);
    } catch (err) {
      /* pointer capture мог уже освободиться */
    }
    if (track) track.style.transition = 'transform 0.25s ease';
    return active;
  };

  if (carousel && track) {
    carousel.addEventListener('pointerdown', (event) => {
      if (event.target?.closest?.('.ar-dot')) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      ensureWidth();
      drag = { pointerId: event.pointerId, startX: event.clientX };
      track.style.transition = 'none';
      try {
        carousel.setPointerCapture?.(event.pointerId);
      } catch (err) {
        /* необязательно */
      }
    });

    carousel.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      track.style.transform = `translateX(${-current * slideWidth + dx}px)`;
    });

    const finishDrag = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const active = stopDrag();
      if (!active) return;
      const threshold = Math.max(1, slideWidth * 0.25);
      if (dx < -threshold) slideTo(current + 1);
      else if (dx > threshold) slideTo(current - 1);
      else slideTo(current, { silent: true });
    };

    carousel.addEventListener('pointerup', finishDrag);
    carousel.addEventListener('pointercancel', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      stopDrag();
      slideTo(current, { silent: true });
    });
  }

  // === Точки-индикаторы ===
  if (dots && track) {
    [...dots.children].forEach((dot, index) => {
      dot.addEventListener('click', () => {
        if (track) track.style.transition = 'transform 0.25s ease';
        slideTo(index);
      });
    });
  }

  // === Resize ===
  const onResize = () => {
    measureSlideWidth();
    slideTo(current, { silent: true });
  };
  window.addEventListener('resize', onResize);

  function goTo(index) {
    if (index && typeof index === 'object') {
      index = index.index ?? index.to ?? index.value ?? 0;
    }
    if (track) track.style.transition = 'transform 0.25s ease';
    ensureWidth();
    return slideTo(Number(index) || 0);
  }

  return {
    show() {
      measureSlideWidth();
      slideTo(current, { silent: true });
    },

    command(name, payload) {
      switch (name) {
        case 'next':
          if (track) track.style.transition = 'transform 0.25s ease';
          slideTo(current + 1);
          return true;
        case 'prev':
          if (track) track.style.transition = 'transform 0.25s ease';
          slideTo(current - 1);
          return true;
        case 'goTo':
          goTo(payload);
          return true;
        default:
          console.warn(`[html] карусель "${item.id}" не поддерживает команду "${name}"`);
          return false;
      }
    },

    dispose() {
      window.removeEventListener('resize', onResize);
      stopDrag();
    },
  };
}
