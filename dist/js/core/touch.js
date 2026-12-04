/**
 * Nhận biết giao diện cảm ứng (điện thoại / máy tính bảng): con trỏ thô (ngón tay) hoặc đã chạm màn hình.
 * Thêm `?touch=1` vào địa chỉ trang để ép chế độ cảm ứng khi thử trên máy tính.
 */

let touchSeen = false;
const listeners = new Set();

function forced() {
  try {
    return new URLSearchParams(location.search).get('touch') === '1';
  } catch {
    return false;
  }
}

/** Đang dùng giao diện cảm ứng. */
export function isTouchUI() {
  if (forced() || touchSeen) return true;
  try {
    return window.matchMedia?.('(pointer: coarse)').matches === true;
  } catch {
    return false;
  }
}

/** Báo khi lần đầu phát hiện thao tác chạm (để bật bàn phím số / bút ảo). */
export function onTouchUI(fn) {
  listeners.add(fn);
}

window.addEventListener(
  'pointerdown',
  (event) => {
    if (event.pointerType === 'touch' && !touchSeen) {
      touchSeen = true;
      for (const fn of listeners) fn();
    }
  },
  { capture: true }
);
