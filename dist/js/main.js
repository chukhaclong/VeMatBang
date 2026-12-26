/**
 * Điểm khởi chạy chính của Mặt Bằng Studio.
 * Kết nối các module nền tảng, hệ thống Canvas và từng tính năng độc lập.
 */

import { initCanvasInteraction } from './canvas/interaction.js';
import { initRenderer } from './canvas/renderer.js';
import { initViewport } from './canvas/viewport.js';
import { state, sync } from './core/state.js';
import { fetchPlanFromSupabase } from './core/supabaseClient.js';
import { initExport3d } from './features/export3d.js';
import { initExportDxf } from './features/exportDxf.js';
import { initExportPng } from './features/exportPng.js';
import { initNumPad } from './features/numPad.js';
import { initPlanActions } from './features/planActions.js';
import { initSaveMenu } from './features/saveMenu.js';
import { initSettings } from './features/settings.js';
import { initShortcuts } from './features/shortcuts.js';
import { initToolbar, setMode } from './features/toolbar.js';
import { initToolDock } from './features/toolDock.js';
import { initWallBuilder } from './features/wallBuilder.js';

function bootstrap() {
  initRenderer();
  initViewport();
  initToolbar();
  initCanvasInteraction();
  initWallBuilder();
  initExportPng();
  initExportDxf();
  initExport3d();
  initPlanActions();
  initSaveMenu();
  initSettings();
  initShortcuts();
  initNumPad();
  initToolDock();

  setMode('select');
  sync();

  // Đồng bộ dữ liệu bản vẽ từ Supabase khi khởi động (nếu đã lưu trên Cloud)
  fetchPlanFromSupabase()
    .then((cloud) => {
      if (!cloud) return;
      if (Array.isArray(cloud.items) && cloud.items.length) {
        state.items = cloud.items;
      }
      if (cloud.settings && typeof cloud.settings === 'object' && Object.keys(cloud.settings).length) {
        state.settings = { ...state.settings, ...cloud.settings };
      }
      sync();
    })
    .catch(() => {});
}

bootstrap();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
