// ============================================================
// [FILE: common/js/camera-controls.js]
// Фото (sharable photo), запись видео + переключение камеры.
// Камера — собственная (CameraManager), поэтому видео-элемент
// не заменяется — меняется только его srcObject.
//
// Кадр для фото и записи собирает frame-compositor: WebGL-сцена
// (камера/фильтр + 3D + картинки/эффекты) + DOM-видео с трансформами,
// прозрачностью и растушёвкой. Кнопки доступны для любой камеры
// (основной и фронтальной).
// ============================================================

import { composeFrame, sizeCompositeCanvas } from './frame-compositor.js';

const RECORD_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
];

// Максимальная длинная сторона видео (px) — ограничивает нагрузку на CPU/память.
const RECORD_MAX_SIDE = 1920;
const RECORD_FPS = 30;

// Первый поддерживаемый браузером формат записи; null — MediaRecorder недоступен.
function pickRecorderMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const mime of RECORD_MIME_CANDIDATES) {
    try {
      if (
        typeof MediaRecorder.isTypeSupported !== 'function'
        || MediaRecorder.isTypeSupported(mime)
      ) {
        return mime;
      }
    } catch {
      // проверка не удалась — пробуем следующий
    }
  }
  return '';
}

function canCaptureCanvas() {
  return typeof document !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

// Поделиться файлом (Web Share) или скачать — как для фото, так и для видео.
async function deliverFile(file, title) {
  if (navigator.canShare?.({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({ files: [file], title });
    } catch (shareError) {
      if (shareError?.name !== 'AbortError') throw shareError;
    }
    return;
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function initCameraControls({
  cameraManager,
  renderer,
  scene,
  camera,
  container,
  overlay,
  button,
  switchButton,
  recordButton,
  recordIndicator,
  recordTimer,
  snapshotCanvas,
  onCameraSwitched,
  onSnapshot,
  onRecordingStart,
  onRecorded,
  onError,
  onHint,
}) {
  const log = (...args) => console.log('[camera]', ...args);
  const error = (...args) => console.error('[camera]', ...args);

  // -------------------------
  // Переключение камеры
  // -------------------------
  if (switchButton) {
    let switching = false;

    switchButton.addEventListener('click', async () => {
      if (switching) return;
      switching = true;
      switchButton.disabled = true;
      switchButton.setAttribute('aria-busy', 'true');
      if (button) button.disabled = true;
      if (recordButton) recordButton.disabled = true;

      // Активная запись завершается и сохраняется перед сменой камеры
      // (фронтальная камера поддерживается так же, как основная).
      if (recording || recPending) stopRecordingInternal(false);

      try {
        const result = await cameraManager.switchCamera();
        log('switchCamera() result:', result);

        if (!result?.switched) {
          onHint?.('Других камер не найдено', 2200);
          return;
        }

        // Дожидаемся валидных размеров нового видео
        const video = cameraManager.video;
        if (!video.videoWidth) {
          await new Promise(resolve => {
            video.addEventListener('loadedmetadata', resolve, { once: true });
            setTimeout(resolve, 1500);
          });
        }

        await onCameraSwitched?.(video, result);
        log('Camera switch completed', result);
      } catch (err) {
        error('Не удалось переключить камеру:', err);
        onError?.(err);
        onHint?.('Ошибка переключения камеры', 2500);
      } finally {
        switching = false;
        switchButton.disabled = false;
        switchButton.removeAttribute('aria-busy');
        if (button) button.disabled = false;
        if (recordButton) recordButton.disabled = false;
      }
    });
  }

  // -------------------------
  // Снимок экрана (sharable photo)
  // Кадр = WebGL-сцена (фон камеры/фильтр + 3D) + DOM-видео
  // с трансформами/прозрачностью/растушёвкой (frame-compositor).
  // -------------------------
  if (button && snapshotCanvas && renderer && container) {
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;

      try {
        const video = cameraManager.video;
        if (!video || !video.videoWidth || !video.videoHeight) {
          throw new Error('Видео ещё не готово для снимка');
        }

        if (!sizeCompositeCanvas(snapshotCanvas, container)) {
          throw new Error('Контейнер ещё не готов для снимка');
        }

        composeFrame({
          renderer,
          scene,
          camera,
          container,
          overlay,
          targetCanvas: snapshotCanvas,
          render: true,
        });

        const blob = await new Promise(resolve => {
          snapshotCanvas.toBlob(resolve, 'image/png');
        });

        if (!blob) throw new Error('Не удалось сформировать PNG');

        const file = new File([blob], 'ar-photo.png', { type: 'image/png' });
        await deliverFile(file, 'AR photo');

        onSnapshot?.();
      } catch (err) {
        error('Ошибка создания снимка:', err);
        onError?.(err);
        onHint?.('Не удалось сделать снимок', 2200);
      } finally {
        button.disabled = false;
      }
    });
  }

  // -------------------------
  // Запись видео: каждый кадр главного цикла собирается тем же
  // композитором, что и фото, и отдаётся в MediaRecorder через
  // canvas.captureStream(). Без звука (камера открыта с audio: false).
  // -------------------------
  const recorderMime = recordButton ? pickRecorderMimeType() : null;
  const canRecord = !!recordButton
    && recorderMime !== null
    && canCaptureCanvas()
    && !!renderer
    && !!container;

  let recording = false;
  let recPending = false;
  let recDiscard = false;
  let recorder = null;
  let recStream = null;
  let recChunks = [];
  let recCanvas = null;
  let recMime = '';
  let recStartTime = 0;
  let recTimerHandle = 0;

  function updateTimerText() {
    if (recordTimer) recordTimer.textContent = formatTime(performance.now() - recStartTime);
  }

  function startTimer() {
    stopTimer();
    recStartTime = performance.now();
    updateTimerText();
    recTimerHandle = setInterval(updateTimerText, 250);
  }

  function stopTimer() {
    if (recTimerHandle) {
      clearInterval(recTimerHandle);
      recTimerHandle = 0;
    }
  }

  function stopRecStream() {
    if (!recStream) return;
    for (const track of recStream.getTracks?.() ?? []) {
      try {
        track.stop();
      } catch {
        // трек уже остановлен
      }
    }
    recStream = null;
  }

  function updateRecordUi() {
    if (!recordButton) return;
    recordButton.classList.toggle('recording', recording);
    recordButton.classList.toggle('saving', recPending && !recording);
    const label = recording ? 'Остановить запись видео' : 'Начать запись видео';
    recordButton.setAttribute('aria-label', label);
    recordButton.title = label;
    if (recordIndicator) recordIndicator.hidden = !recording;
    if (!recording && recordTimer) recordTimer.textContent = '00:00';
  }

  async function finalizeRecording() {
    const mime = recMime || 'video/webm';
    const chunks = recChunks;
    recChunks = [];
    const discard = recDiscard;
    recDiscard = false;
    recorder = null;
    stopRecStream();
    stopTimer();

    try {
      if (!discard && chunks.length > 0) {
        const type = String(mime).split(';')[0].trim() || 'video/webm';
        const blob = new Blob(chunks, { type });
        if (blob.size > 0) {
          const ext = type.includes('mp4') ? 'mp4' : 'webm';
          const file = new File([blob], `ar-video.${ext}`, { type });
          await deliverFile(file, 'AR video');
          onRecorded?.();
        }
      }
    } catch (err) {
      error('Не удалось сохранить видео:', err);
      onError?.(err);
      onHint?.('Не удалось сохранить видео', 2500);
    } finally {
      recPending = false;
      updateRecordUi();
    }
  }

  function stopRecordingInternal(discard) {
    if (!recording && !recorder) return;
    // Запись уже останавливается — её onstop сам сохранит/отбросит ролик.
    if (recPending) return;
    recording = false;
    stopTimer();
    if (discard) recDiscard = true;

    if (recorder && recorder.state !== 'inactive') {
      recPending = true;
      try {
        recorder.stop();
      } catch (err) {
        error('Не удалось остановить запись:', err);
        recPending = false;
        finalizeRecording();
      }
    } else {
      recPending = false;
      recDiscard = false;
      recorder = null;
      stopRecStream();
    }
    updateRecordUi();
  }

  function startRecording() {
    if (!canRecord || recording || recPending) return;

    const video = cameraManager.video;
    if (!video || !video.videoWidth || !video.videoHeight) {
      onHint?.('Камера ещё не готова к записи', 2000);
      return;
    }

    try {
      if (!recCanvas) recCanvas = document.createElement('canvas');
      const width = container.clientWidth;
      const height = container.clientHeight;
      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      const longSide = Math.max(width, height) * dpr;
      if (longSide > RECORD_MAX_SIDE) dpr *= RECORD_MAX_SIDE / longSide;
      if (!sizeCompositeCanvas(recCanvas, container, dpr)) {
        throw new Error('Контейнер ещё не готов к записи');
      }

      // Первый кадр — сразу, чтобы не было пустого начала ролика.
      composeFrame({
        renderer,
        scene,
        camera,
        container,
        overlay,
        targetCanvas: recCanvas,
        render: true,
      });

      recStream = recCanvas.captureStream(RECORD_FPS);
      const mime = recorderMime || '';
      try {
        recorder = new MediaRecorder(recStream, mime ? { mimeType: mime } : undefined);
      } catch (err) {
        // Браузер не принял заявленный mimeType — пробуем формат по умолчанию.
        console.warn(
          `[camera] MediaRecorder с mimeType "${mime}" не создан, пробую по умолчанию:`,
          err
        );
        recorder = new MediaRecorder(recStream);
      }
      recMime = recorder.mimeType || mime || 'video/webm';
      recChunks = [];
      recDiscard = false;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) recChunks.push(event.data);
      };
      recorder.onerror = (event) => {
        error('Ошибка записи видео:', event?.error || event);
        onHint?.('Ошибка записи видео', 2500);
        stopRecordingInternal(true);
      };
      recorder.onstop = () => {
        finalizeRecording();
      };

      recorder.start(1000);
      recording = true;
      recPending = false;
      startTimer();
      updateRecordUi();
      onRecordingStart?.();
    } catch (err) {
      error('Не удалось начать запись видео:', err);
      stopTimer();
      stopRecStream();
      recorder = null;
      recording = false;
      recPending = false;
      updateRecordUi();
      onHint?.('Не удалось начать запись видео', 2500);
    }
  }

  function stopRecording() {
    if (!recording || recPending) return;
    stopRecordingInternal(false);
  }

  /** Вызывается из главного цикла после scene.render() — кадр в запись. */
  function captureRecordingFrame() {
    if (!recording || recPending || !recCanvas) return;
    composeFrame({
      renderer,
      scene,
      camera,
      container,
      overlay,
      targetCanvas: recCanvas,
      render: false,
    });
  }

  if (recordButton) {
    if (!canRecord) {
      recordButton.hidden = true;
    } else {
      recordButton.addEventListener('click', () => {
        if (recPending) return;
        if (recording) stopRecording();
        else startRecording();
      });
      updateRecordUi();
    }
  }

  // Уход со страницы/сворачивание: завершаем запись и сохраняем ролик.
  if (recordButton && canRecord) {
    window.addEventListener('pagehide', () => {
      if (recording || recPending) stopRecordingInternal(false);
    });
  }

  return {
    canRecord,
    captureRecordingFrame,
    isRecording: () => recording,

    getCameraState() {
      const video = cameraManager.video;
      const stream = video?.srcObject;
      return {
        running: cameraManager.isRunning(),
        videoWidth: video?.videoWidth ?? null,
        videoHeight: video?.videoHeight ?? null,
        streamActive: stream?.active ?? null,
        cvWidth: cameraManager.cvWidth,
        cvHeight: cameraManager.cvHeight,
        recording,
        tracks: (stream?.getVideoTracks?.() ?? []).map(t => ({
          label: t.label,
          enabled: t.enabled,
          muted: t.muted,
          readyState: t.readyState,
          settings: t.getSettings?.() ?? {},
        })),
      };
    },
  };
}
