// ============================================================
// [FILE: common/js/content-screen-runtime.js]
// Сценарий 1 (content): самостоятельный HTML-контент без камеры.
// Элементы content монтируются в page-режиме (обычный поток,
// внутренний скролл экрана #screen-content), с собственным
// FlowRuntime и flow из screens.content.flow.
//
// Те же элементы (тот же template/data) могут одновременно
// использоваться и в AR-сценарии: html-loader мемоизирует пакеты,
// поэтому повторное монтирование мгновенное.
// ============================================================

import { FlowRuntime } from './flow/flow-runtime.js';
import { createHtmlAdapter } from './content/html-adapter.js';
import { trackGoal } from './analytics.js';

export async function createContentRuntime({
  appConfig,
  contentConfig,
  screens = null,
  container,
  mountEl,
} = {}) {
  const cfg = contentConfig || { items: [], flow: {}, actions: {} };

  const runtime = new FlowRuntime({
    flow: cfg.flow,
    actions: cfg.actions,
    overlay: null,
    eventRoot: container,
    services: {
      appConfig,
      screens,
      contentEl: mountEl,
    },
  });
  window.__AR_CONTENT_FLOW__ = runtime;

  const emitFlow = (eventName, payload) => runtime.emit(eventName, payload);
  const services = {
    appConfig,
    screens,
    runtime,
    host: 'page',
  };

  for (const item of cfg.items || []) {
    try {
      const adapter = await createHtmlAdapter({
        item,
        overlay: null,
        pageContainer: mountEl,
        container,
        scene: null,
        host: 'page',
        services,
        emit: emitFlow,
        trackGoal,
      });
      runtime.registerItem(adapter);
    } catch (err) {
      console.error(`[content-screen] HTML-элемент "${item.id}" не подключён:`, err);
    }
  }

  return {
    runtime,
    /** Показать стартовые элементы сценария 1 (flow.enter). */
    enter() {
      return runtime.emit('enter', { source: 'screen' });
    },
  };
}
