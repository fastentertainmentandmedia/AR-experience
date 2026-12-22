// ============================================================
// [FILE: common/js/camera-manager.js]
// Работа с камерой через getUserMedia.
// Запускает основную камеру (facingMode: 'environment') и
// останавливает поток. Видео-элемент один и тот же —
// VideoTexture и фильтр не требуют пересоздания.
// ============================================================

const DEFAULT_FACING_MODE = 'environment';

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

  async _openStream(constraints) {
    return navigator.mediaDevices.getUserMedia(constraints);
  }

  async _startWithVideoConstraints(videoConstraints) {
    const constraints = { audio: false, video: videoConstraints };

    let stream;
    try {
      stream = await this._openStream(constraints);
    } catch (err) {
      // Fallback: совсем без ограничений (некоторые веб-камеры
      // не поддерживают facingMode).
      try {
        stream = await this._openStream({ audio: false, video: true });
      } catch (err2) {
        throw new Error('Не удалось получить доступ к камере: ' + err2.message);
      }
    }

    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');

    if (this.video.readyState < 2) {
      await new Promise((resolve) => {
        const onLoaded = () => {
          this.video.removeEventListener('loadedmetadata', onLoaded);
          resolve();
        };
        this.video.addEventListener('loadedmetadata', onLoaded);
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
  }

  async start() {
    if (this.running) await this.stop();

    // Всегда запускаем основную (заднюю) камеру — без выбора и переключения.
    await this._startWithVideoConstraints({
      facingMode: { ideal: this.facingMode },
    });

    return { width: this.cvWidth, height: this.cvHeight };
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
