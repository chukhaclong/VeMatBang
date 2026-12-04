/**
 * Quản lý lịch sử thay đổi để hỗ trợ Hoàn tác (Undo) và Làm lại (Redo).
 */

import { computeWallItemAnchor, followDimFeet } from './geometry.js';
import { state, sync } from './state.js';

const undoStack = [];
const redoStack = [];

export function canUndo() {
  return undoStack.length > 0;
}

export function canRedo() {
  return redoStack.length > 0;
}

/**
 * Khi đang xem mặt đứng: ghi neo vị trí thật (dọc tường, mặt tường, cao độ) cho các model gắn tường
 * vừa được thêm / sửa, để chế độ 3D và tệp xuất 3D đặt model đúng trên mặt tường.
 */
function anchorChangedWallItems(prevItems, nextItems) {
  if (state.viewMode !== 'wall' || !state.activeWallView) return nextItems;
  const prevSet = new Set(prevItems);
  let changed = false;
  const result = nextItems.map((item) => {
    if (item.type !== 'wall_item' || prevSet.has(item)) return item;
    const anchor = computeWallItemAnchor(
      item,
      nextItems,
      state.activeWallView,
      state.settings.wallHeight,
      state.settings.wallThickness
    );
    if (!anchor) return item;
    changed = true;
    return { ...item, anchor };
  });
  return changed ? result : nextItems;
}

/** Ghi nhận một trạng thái mới vào lịch sử và đồng bộ giao diện. */
export function commitChange(nextItems, { keepSelected = false } = {}) {
  undoStack.push(state.items);
  redoStack.length = 0;
  // Chân dim đã chỉnh / dim vẽ thêm chạy theo tường vừa thay đổi
  const withDims = followDimFeet(state.items, nextItems, state.settings.wallThickness);
  state.items = anchorChangedWallItems(state.items, withDims);
  if (!keepSelected) {
    state.selected = -1;
  }
  sync();
}

/** Chuyển đổi qua lại giữa hai ngăn xếp undo/redo. */
function stepHistory(from, to) {
  if (!from.length) return;
  to.push(state.items);
  state.items = from.pop();
  state.selected = -1;
  state.start = undefined;
  sync();
}

export function undo() {
  stepHistory(undoStack, redoStack);
}

export function redo() {
  stepHistory(redoStack, undoStack);
}
