// ============================================================
// [FILE: common/js/camera-controls.js]
// Фото (sharable photo) + переключение камеры.
// Камера — собственная (CameraManager), поэтому видео-элемент
// не заменяется — меняется только его srcObject.
// ============================================================

export function initCameraControls({
  cameraManager,
  renderer,
  scene,
  camera,
  container,
  button,
  switchButton,
  snapshotCanvas,
  onCameraSwitched,
  onSnapshot,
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
      }
    });
  }

  // -------------------------
  // Снимок экрана (sharable photo)
  // Холст уже содержит видео/фильтр (фон) + 3D-объекты,
  // поэтому снимок = рендер WebGL-сцены.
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

        renderer.render(scene, camera);

        const width = container.clientWidth;
        const height = container.clientHeight;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        snapshotCanvas.width = Math.round(width * dpr);
        snapshotCanvas.height = Math.round(height * dpr);

        const ctx = snapshotCanvas.getContext('2d');
        if (!ctx) throw new Error('Не удалось получить 2D context');

        ctx.drawImage(
          renderer.domElement,
          0, 0,
          snapshotCanvas.width,
          snapshotCanvas.height
        );

        const blob = await new Promise(resolve => {
          snapshotCanvas.toBlob(resolve, 'image/png');
        });

        if (!blob) throw new Error('Не удалось сформировать PNG');

        const file = new File([blob], 'ar-photo.png', { type: 'image/png' });

        if (navigator.canShare?.({ files: [file] }) && navigator.share) {
          try {
            await navigator.share({ files: [file], title: 'AR photo' });
          } catch (shareError) {
            if (shareError?.name !== 'AbortError') throw shareError;
          }
        } else {
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'ar-photo.png';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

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
