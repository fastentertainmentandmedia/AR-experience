// ============================================================
// [FILE: common/js/camera-controls.js]
// Управление камерой: переключение основной/фронтальной.
// Камера — собственная (CameraManager), поэтому видео-элемент
// не заменяется — меняется только его srcObject.
// Фото и видеозапись удалены из приложения.
// ============================================================

export function initCameraControls({
  cameraManager,
  switchButton,
  onCameraSwitched,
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
      }
    });
  }

  return {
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
        tracks: (stream?.getVideoTracks?.() ?? []).map((t) => ({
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
