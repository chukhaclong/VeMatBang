/**
 * Quản lý trạng thái tập trung của ứng dụng và cơ chế thông báo đồng bộ UI.
 */

import { DEFAULT_SETTINGS, SAMPLE_PLAN, VIEWPORT_CONFIG } from './config.js';
import { $ } from './dom.js';
import { loadPlan, loadSettings, savePlan } from './storage.js';
import { formatCoords } from './units.js';

const syncListeners = new Set();

export const state = {
  items: loadPlan() ?? structuredClone(SAMPLE_PLAN),
  settings: { ...DEFAULT_SETTINGS, ...(loadSettings() ?? {}) },
  mode: 'select',
  selected: -1,
  start: undefined,
  hover: undefined,
  drag: undefined,
  lockedDir: null,
  hasTypedSize: false,
  snappedVertex: null,
  wallAlign: 'outer',
  doorSwingIndex: 0, // 0..3: 4 góc mở cánh cửa đi khi nhấn Tab lúc đặt cửa
  // Chế độ "Cột" khi vẽ tường (Tab xoay vòng Ng → Tr → Cột): click lên tường để đánh dấu cột
  // Chế độ vẽ tay: kéo nét tự do, thả ra thành đoạn tường thẳng
  freehandMode: false,
  freehandOrthoLock: true, // Gộp khoá trục vuông góc / song song cạnh màn hình (mặc định bật)
  wallEraserMode: false, // Cục tẩy xoá đoạn tường thừa giữa 2 góc gần nhất
  wallAutoSnap: true, // Tự động bắt dính vào tường có sẵn (mặc định bật)
  wallMoveMode: 'keep_length',
  viewMode: 'plan', // 'plan' (Mặt bằng) | 'wall' (Mặt đứng tường) | '3d' (Xem 3D từ trên)
  view3d: { yaw: -30, pitch: 45, tool: 'orbit' }, // tool: 'orbit' (xoay quanh) | 'pan' (dời khung nhìn)
  moveGroupMode: false,
  activeWallIndex: -1,
  activeWallView: null,
  hoveredWallFace: null,
  standingPoint: null,
  standingDirIndex: 0, // 0: Lên (1), 1: Phải (2), 2: Xuống (3), 3: Trái (4)
  elevationDimHitboxes: [],
  moveDrag: null,
  rotatePivotIndex: 4,
  viewport: {
    scale: VIEWPORT_CONFIG.defaultScale,
    origin: [0, 0],
    width: 0,
    height: 0,
  },
};

/** Hiển thị thông báo hướng dẫn hoặc kết quả ở thanh trạng thái. */
export function setNotice(message) {
  $('hint').textContent = message;
}

/** Cập nhật tọa độ con trỏ chuột theo đơn vị và số thập phân đang chọn. */
export function setCoords(point) {
  const coordsEl = $('coords');
  if (coordsEl) coordsEl.textContent = formatCoords(point, state.settings);
}

/** Đăng ký hàm lắng nghe mỗi khi dữ liệu hoặc lựa chọn thay đổi. */
export function onSync(listener) {
  syncListeners.add(listener);
}

/** Lưu bản vẽ và thông báo cho các module giao diện cập nhật lại. */
export function sync() {
  savePlan(state.items);
  for (const listener of syncListeners) {
    listener();
  }
}
