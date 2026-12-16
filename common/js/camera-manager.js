// ============================================================
// [FILE: common/js/camera-manager.js]
// Работа с камерой через getUserMedia.
// Умеет запускать камеру, останавливать и переключать
// основную/фронтальную. Видео-элемент при этом один и тот же,
// поэтому VideoTexture и фильтр не требуют пересоздания —
// достаточно обновить аспекты и сбросить трекинг.
// ============================================================

export class CameraManager {
  constructor(videoEl, cvCanvas, options = {}) {
    this.video = videoEl;
    this.cvCanvas = cvCanvas;
    this.stream = null;
    this.devices = [];
    this.running = false;
    this.cvWidth = 640;
    this.cvHeight = 480;

    this.targetWidth = options.targetWidth ?? 640;
    this.targetHeight = options.targetHeight ?? 480;
    this.facingMode = options.facingMode ?? 'environment';
    this._fallbackFacingModes = ['environment', 'user'];
    this._deviceIndex = 0;
    this._activeDeviceId = null;
  }

  async listDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      this.devices = all.filter(d => d.kind === 'videoinput');
      return this.devices;
    } catch (e) {
      this.devices = [];
      return [];
    }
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
      // не поддерживают facingMode/deviceId).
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
      await new Promise(resolve => {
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
    this._activeDeviceId = settings.deviceId ?? null;

    await this.listDevices();
    console.log(
      '[Camera] started, video:', vw + 'x' + vh,
      '-> CV:', this.cvWidth + 'x' + this.cvHeight,
      'facing:', settings.facingMode ?? this.facingMode
    );

    return { width: this.cvWidth, height: this.cvHeight };
  }

  async start() {
    if (this.running) await this.stop();

    await this._startWithVideoConstraints({
      facingMode: { ideal: this.facingMode },
    });

    return { width: this.cvWidth, height: this.cvHeight };
  }

  async stop() {
    this.running = false;
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
  }

  /**
   * Переключение основной <-> фронтальная камера.
   * Сначала пробуем противоположный facingMode, при неудаче —
   * перебор videoinput-устройств. При ошибке возвращаем прежнюю камеру.
   * Возвращает { switched: boolean, reason?: string }.
   */
  async switchCamera() {
    if (!this.running) return { switched: false, reason: 'not-running' };

    const prevFacing = this.facingMode;
    const prevDeviceId = this._activeDeviceId;
    const nextFacing = prevFacing === 'environment' ? 'user' : 'environment';

    await this.stop();

    // 1) Пробуем противоположный facingMode
    try {
      this.facingMode = nextFacing;
      await this._startWithVideoConstraints({
        facingMode: { ideal: nextFacing },
      });
      return { switched: true, facingMode: nextFacing };
    } catch (err) {
      console.warn('[Camera] switch by facingMode failed:', err.message);
    }

    // 2) Пробуем перебрать устройства
    try {
      await this.listDevices();
      if (this.devices.length >= 2) {
        let idx = this.devices.findIndex(d => d.deviceId === prevDeviceId);
        if (idx < 0) idx = this._deviceIndex;
        const nextIdx = (idx + 1) % this.devices.length;
        const dev = this.devices[nextIdx];
        if (dev && dev.deviceId !== prevDeviceId) {
          await this._startWithVideoConstraints({
            deviceId: { exact: dev.deviceId },
          });
          this._deviceIndex = nextIdx;
          return { switched: true, deviceId: dev.deviceId };
        }
      }
    } catch (err) {
      console.warn('[Camera] switch by deviceId failed:', err.message);
    }

    // 3) Восстанавливаем прежнюю камеру
    try {
      this.facingMode = prevFacing;
      if (prevDeviceId) {
        await this._startWithVideoConstraints({
          deviceId: { exact: prevDeviceId },
        });
      } else {
        await this._startWithVideoConstraints({
          facingMode: { ideal: prevFacing },
        });
      }
    } catch (err) {
      console.error('[Camera] failed to restore previous camera:', err);
    }

    return { switched: false, reason: 'no-other-camera' };
  }

  isRunning() {
    return this.running;
  }
}
