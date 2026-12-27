/**
 * Quản lý khung nhìn (Viewport): thu phóng, căn vừa khung, chuyển đổi tọa độ và co giãn Canvas.
 */

import { VIEWPORT_CONFIG } from '../core/config.js';
import { $ } from '../core/dom.js';
import {
  findObjectSnapPoint,
  getPlanBounds,
  projectElevationScene,
  snapPoint,
} from '../core/geometry.js';
import { state } from '../core/state.js';
import { draw } from './renderer.js';

/** Chuyển tọa độ chuột trên màn hình sang tọa độ mét trên bản vẽ (ưu tiên bắt điểm đã vẽ). */
export function screenToWorld(clientX, clientY, snap = false) {
  const rect = $('plan').getBoundingClientRect();
  const { origin, scale } = state.viewport;
  const point = [
    (clientX - rect.left - origin[0]) / scale,
    (clientY - rect.top - origin[1]) / scale,
  ];

  if (!snap) return point;

  const allowObjectSnap = state.settings.objectSnap && !(state.mode === 'wall' && !state.wallAutoSnap);
  if (allowObjectSnap) {
    const vertex = findObjectSnapPoint(
      state.items,
      point,
      scale,
      state.settings.wallThickness
    );
    if (vertex) {
      state.snappedVertex = vertex;
      return vertex;
    }
  }

  state.snappedVertex = null;
  return snapPoint(point, state.settings.gridSnap, state.settings.gridSpacing);
}

/** Căn toàn bộ bản vẽ (hoặc mặt đứng tường đang chọn) vừa khít vào giữa khung nhìn. */
export function fitToView() {
  let bounds;
  if (state.viewMode === 'wall' && state.activeWallView) {
    const scene = projectElevationScene(
      state.items,
      state.activeWallView,
      state.settings.wallHeight,
      state.settings.wallThickness
    );
    bounds = [scene.minU, 0, scene.maxU, state.settings.wallHeight];
  }
  let [x, y, a, b] = bounds || getPlanBounds(state.items, state.settings.wallThickness);
  const { width, height } = state.viewport;

  // 2D (mặt bằng / mặt đứng): chừa chỗ cho dim nằm ngoài tường để dim cũng lọt trong khung.
  // Dim đặt cách tường: độ dày tường + khoảng hở chân dim + tầng 1 (0.25) + mỗi tầng thêm 0.28 + phần nhô 0.05;
  // chữ số nằm ngoài đường dim thêm một khoảng theo cỡ chữ (tính bằng pixel).
  let textPad = 0;
  const hasWalls = state.items.some((it) => it.type === 'wall');
  if (state.viewMode !== '3d' && state.viewMode !== 'top' && state.settings.showDims && hasWalls) {
    const gap = Math.max(0, state.settings.dimOffset || 0);
    if (state.viewMode === 'wall' && state.activeWallView) {
      const over = gap + 0.25 + 0.28 * 2 + 0.05;
      x -= gap + 0.25 + 0.05;
      a += gap + 0.25 + 0.05;
      y -= over;
    } else {
      const over = state.settings.wallThickness + gap + 0.25 + 0.28 + 0.05;
      x -= over;
      y -= over;
      a += over;
      b += over;
    }
    textPad = (state.settings.dimFontSize || 12) * 2;
  }

  let scale = Math.max(
    VIEWPORT_CONFIG.minScale,
    Math.min(
      VIEWPORT_CONFIG.fitMaxScale,
      (width - 64 - textPad * 2) / Math.max(a - x, 1),
      (height - 48 - textPad * 2) / Math.max(b - y, 1)
    )
  );

  // 3D / Top View: chừa lề cho chiều cao tường và hiệu ứng phối cảnh (phần gần camera to hơn)
  if (state.viewMode === '3d' || state.viewMode === 'top') {
    scale = Math.max(VIEWPORT_CONFIG.minScale, scale * 0.68);
  }

  state.viewport.scale = scale;
  state.viewport.origin = [
    width / 2 - ((x + a) * scale) / 2,
    height / 2 - ((y + b) * scale) / 2,
  ];
  draw();
}

/** Phóng to hoặc thu nhỏ quanh tâm (cx, cy) theo hệ số factor. */
export function zoomBy(factor, cx = state.viewport.width / 2, cy = state.viewport.height / 2) {
  const { viewport } = state;
  const nextScale = Math.max(
    VIEWPORT_CONFIG.minScale,
    Math.min(VIEWPORT_CONFIG.maxScale, viewport.scale * factor)
  );

  viewport.origin = [
    cx - ((cx - viewport.origin[0]) * nextScale) / viewport.scale,
    cy - ((cy - viewport.origin[1]) * nextScale) / viewport.scale,
  ];
  viewport.scale = nextScale;
  draw();
}

/** Khởi tạo theo dõi kích thước Canvas (HiDPI) và gắn sự kiện cho các nút thu phóng. */
export function initViewport() {
  const canvas = $('plan');

  new ResizeObserver(() => {
    const size = canvas.getBoundingClientRect();
    const { viewport } = state;
    const isFirstMeasure = !viewport.width;

    viewport.origin = [
      viewport.origin[0] + (size.width - viewport.width) / 2,
      viewport.origin[1] + (size.height - viewport.height) / 2,
    ];
    viewport.width = size.width;
    viewport.height = size.height;

    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(viewport.width * ratio);
    canvas.height = Math.round(viewport.height * ratio);
    canvas.getContext('2d').setTransform(ratio, 0, 0, ratio, 0, 0);

    if (isFirstMeasure) fitToView();
    else draw();
  }).observe(canvas);

  $('fit').onclick = fitToView;
  const plusBtn = $('plus');
  const minusBtn = $('minus');
  if (plusBtn) plusBtn.onclick = () => zoomBy(1.25);
  if (minusBtn) minusBtn.onclick = () => zoomBy(0.8);
}
