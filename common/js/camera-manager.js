// ============================================================
// [FILE: common/js/camera-manager.js]
// Работа с камерой через getUserMedia.
// Запускает основную камеру (facingMode: 'environment') и
// останавливает поток. Видео-элемент один и тот же —
// VideoTexture и фильтр не требуют пересоздания.
//
// requestCameraStream() экспортируется отдельно: нативный запрос
// разрешения можно вызвать прямо из обработчика клика (жест
// пользователя), даже если AR-рантайм ещё догружается. Полученный
// поток затем передаётся в CameraManager.attachStream(stream).
// ============================================================

const DEFAULT_FACING_MODE = 'environment';

async function getUserMediaWithFallback(videoConstraints) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Камера недоступна: браузер не поддерживает getUserMedia');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints });
  } catch (err) {
    // Fallback: совсем без ограничений (некоторые веб-камеры
    // не поддерживают facingMode). Исходную ошибку сохраняем,
    // чтобы вызывающий код видел NotAllowedError/NotFoundError.
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    } catch (err2) {
      if (err2 && typeof err2 === 'object' && err2.name) throw err2;
      if (err && typeof err === 'object' && err.name) throw err;
      throw new Error('Не удалось получить доступ к камере: ' + (err2?.message || err?.message || err));
    }
  }
}

/**
 * Запросить поток основной камеры. Вызывать синхронно из клика/тапа,
 * чтобы нативный промпт браузера открылся в рамках пользовательского жеста.
 */
export function requestCameraStream({ facingMode = DEFAULT_FACING_MODE } = {}) {
  return getUserMediaWithFallback({ facingMode: { ideal: facingMode } });
}

export class CameraManager {
  constructor(videoEl, cvCanvas, options = {}) {
    this.video = videoEl;
    this.cvCanvas = cvCanvas;
    this.stream = null;
    this.running = false;
    this.cvWidth = 640;
    this.cvHeight = 480;

    this.targetWidth = options.targetWidth ?? 640;
    this.targetHeight = options.targetHeight ?? 480;
    this.facingMode = DEFAULT_FACING_MODE;
  }

  /**
   * Подключить уже полученный поток (например, из requestCameraStream())
   * к <video> и подготовить CV-канвас.
   */
  async attachStream(stream) {
    if (!stream) throw new Error('Не передан поток камеры');
    if (this.running) await this.stop();

    this.stream = stream;
    try {
      this.video.srcObject = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.setAttribute('playsinline', '');

      if (this.video.readyState < 2) {
        await new Promise((resolve) => {
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            this.video.removeEventListener('loadedmetadata', finish);
            this.video.removeEventListener('error', finish);
            resolve();
          };
          const timer = setTimeout(finish, 4000);
          this.video.addEventListener('loadedmetadata', finish);
          this.video.addEventListener('error', finish);
        });
      }

      try {
        await this.video.play();
      } catch (e) {
        // play() может отклоняться в фоне — не критично
      }

      this.running = true;

      // Приводим CV-канвас к целевому размеру, сохраняя аспект видео
      const vw = this.video.videoWidth || this.targetWidth;
      const vh = this.video.videoHeight || this.targetHeight;
      const scale = Math.min(1, this.targetWidth / vw, this.targetHeight / vh);
      this.cvWidth = Math.round(vw * scale);
      this.cvHeight = Math.round(vh * scale);
      this.cvCanvas.width = this.cvWidth;
      this.cvCanvas.height = this.cvHeight;

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() ?? {};
      console.log(
        '[Camera] started, video:', vw + 'x' + vh,
        '-> CV:', this.cvWidth + 'x' + this.cvHeight,
        'facing:', settings.facingMode ?? this.facingMode
      );

      return { width: this.cvWidth, height: this.cvHeight };
    } catch (err) {
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch (e) {
        /* noop */
      }
      if (this.stream === stream) this.stream = null;
      if (this.video.srcObject === stream) this.video.srcObject = null;
      this.running = false;
      throw err;
    }
  }

  async start() {
    if (this.running) await this.stop();

    // Всегда запускаем основную (заднюю) камеру — без выбора и переключения.
    const stream = await requestCameraStream({ facingMode: this.facingMode });
    return this.attachStream(stream);
  }

  async stop() {
    this.running = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
  }

  isRunning() {
    return this.running;
  }

  getCameraState() {
    const video = this.video;
    const stream = video?.srcObject;
    return {
      running: this.isRunning(),
      videoWidth: video?.videoWidth ?? null,
      videoHeight: video?.videoHeight ?? null,
      streamActive: stream?.active ?? null,
      cvWidth: this.cvWidth,
      cvHeight: this.cvHeight,
      tracks: (stream?.getVideoTracks?.() ?? []).map((t) => ({
        label: t.label,
        enabled: t.enabled,
        muted: t.muted,
        readyState: t.readyState,
        settings: t.getSettings?.() ?? {},
      })),
    };
  }
}
