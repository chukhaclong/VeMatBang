/**
 * Chức năng vẽ & di chuyển chính xác theo hướng và kích thước:
 * - Tường: chiều dài.
 * - Model (cửa, cầu thang, nội thất): Dài × Rộng.
 * - Di chuyển (`move`): khóa trục bằng phím mũi tên + nhập khoảng cách + Enter.
 */

import { KEYPAD_KEYS, MODES, SYMBOLS } from '../core/config.js';
import { submitBlockInput } from './wallBlock.js';
import { $, createButton } from '../core/dom.js';
import {
  clampMoveAgainstWalls,
  directionToAngle,
  getDirectionVector,
  getDoorSwingMode,
  moveWallWithConnected,
  parseDrawingSize,
  projectElevationScene,
  snapDoorToWall,
  snapWindowToWall,
} from '../core/geometry.js';
import { commitChange } from '../core/history.js';
import { getModelConfig, isCustomModelKey } from '../core/modelCatalog.js';
import { setNotice, state } from '../core/state.js';
import { isTouchUI } from '../core/touch.js';
import { formatLength, formatNumber } from '../core/units.js';
import { draw } from '../canvas/renderer.js';
import { getConstructionItemMeta, isConstructionMode } from './constructionLibrary.js';

/** Thêm một đoạn tường từ tọa độ `from` tới `to` theo chế độ Ngoài/Trong hiện tại. */
export function addWall(from, to, align = state.wallAlign) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  if (length < 0.001) {
    throw Error('Hai đầu tường phải khác nhau.');
  }

  commitChange([
    ...state.items,
    {
      type: 'wall',
      x: from[0],
      y: from[1],
      a: to[0],
      b: to[1],
      align,
      thickness: state.settings.wallThickness,
    },
  ]);
  const tag = align === 'inner' ? 'Tr' : 'Ng';
  setNotice(`Đã thêm tường (${tag}) ${formatLength(length, state.settings)}.`);
}

export function toggleFreehandWall() {
  if (state.mode !== 'wall' || state.viewMode !== 'plan') return;
  state.freehandMode = !state.freehandMode;
  state.columnMode = false;
  state.freeStroke = null;
  state.start = undefined;
  state.lockedDir = null;
  state.hasTypedSize = false;
  syncSizeInputForMode(state.mode);
  setNotice(state.freehandMode
    ? 'Vẽ tay: kéo một nét rồi thả để tạo đoạn tường.'
    : 'Đã tắt vẽ tay. Chạm để đặt điểm đầu hoặc bấm Tab để đổi Ng / Tr / Cột.');
  draw();
}

/** Chuyển đổi cách vẽ tường hoặc đảo vế dim của tường đang chọn. */
export function toggleWallAlign() {
  if (state.mode === 'select' && state.selected >= 0 && state.items[state.selected]?.type === 'wall') {
    const idx = state.selected;
    const updated = state.items.map((item, i) =>
      i === idx ? { ...item, dimFlip: !item.dimFlip } : item
    );
    commitChange(updated, { keepSelected: true });
    setNotice('Đã đảo vế đường dim của tường đang chọn (giữ nguyên vị trí chân dim).');
    return;
  }

  const touch = isTouchUI();
  // Trên cảm ứng, Vẽ tay có nút riêng. Bấm Tab khi đang vẽ tay sẽ chuyển về Ng.
  if (state.mode === 'wall') {
    if (state.freehandMode) {
      state.freehandMode = false;
      state.freeStroke = null;
      state.wallAlign = 'outer';
    } else if (state.columnMode) {
      state.columnMode = false;
      state.freehandMode = !touch;
      if (touch) state.wallAlign = 'outer';
      state.start = undefined;
      state.lockedDir = null;
    } else if (state.wallAlign === 'outer') {
      state.wallAlign = 'inner';
    } else {
      state.columnMode = true;
      state.start = undefined;
      state.lockedDir = null;
    }
  } else {
    state.wallAlign = state.wallAlign === 'outer' ? 'inner' : 'outer';
  }
  const msg = state.freehandMode
    ? 'Chế độ vẽ Tay: kéo một nét theo hướng tường, thả ra để tự nhận thành đoạn tường thẳng (Tab để về Ngoài).'
    : state.columnMode
    ? `Chế độ Cột: chọn vị trí trên tường để đánh dấu cột (Tab để sang ${touch ? 'Ngoài' : 'vẽ Tay'}).`
    : state.wallAlign === 'outer'
      ? 'Chế độ tường: Ngoài (Ng) — nhấn Tab để đổi sang Trong (Tr).'
      : 'Chế độ tường: Trong (Tr) — nhấn Tab để đổi sang chế độ Cột.';
  syncSizeInputForMode(state.mode);
  setNotice(msg);
  draw();
}

/** Đồng bộ trạng thái nút hướng đang khóa trên giao diện. */
export function syncDirectionButtons() {
  const buttons = $('directions')?.querySelectorAll('[data-dir]') || [];
  for (const button of buttons) {
    const [dx, dy] = button.dataset.dir.split(',').map(Number);
    const active = Boolean(
      state.lockedDir && state.lockedDir[0] === dx && state.lockedDir[1] === dy
    );
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

/** Cập nhật ẩn/hiện bảng điều hướng & bàn phím số cùng nhãn ô kích thước theo chế độ. */
export function syncSizeInputForMode(mode) {
  const conMeta = getConstructionItemMeta(mode);
  const isCustom = isCustomModelKey(mode);
  const isDrawingMode = mode === 'wall' || Boolean(SYMBOLS[mode]) || Boolean(conMeta) || isCustom;
  const isMoveActive = mode === 'move' && state.selected >= 0;
  const freehand = mode === 'wall' && state.viewMode === 'plan' && state.freehandMode;
  const visible = !freehand && (isDrawingMode || isMoveActive);
  const freehandButton = $('toggle-freehand');
  if (freehandButton) {
    freehandButton.hidden = !(isTouchUI() && mode === 'wall' && state.viewMode === 'plan');
    freehandButton.classList.toggle('active', freehand);
    freehandButton.setAttribute('aria-pressed', String(freehand));
  }

  const directionsPanel = $('draw-directions-panel');
  const keypadPanel = $('draw-keypad-panel');

  if (directionsPanel) directionsPanel.hidden = !visible;
  if (keypadPanel) keypadPanel.hidden = !visible;

  if (!visible) {
    syncDirectionButtons();
    return;
  }

  const label = $('size-label');
  const field = $('distance');
  if (!field) return;

  const { unit } = state.settings;
  const unitEl = $('size-unit');
  if (unitEl) unitEl.textContent = unit;
  const keepCleared = state.sizeFieldCleared && !state.hasTypedSize;

  if (isMoveActive) {
    const defaultMove = formatNumber(1, state.settings);
    if (label) label.textContent = `Khoảng cách dịch (${unit})`;
    field.placeholder = `VD: ${defaultMove}`;
    if (!state.hasTypedSize) field.value = keepCleared ? '' : defaultMove;
  } else if (SYMBOLS[mode] || conMeta || isCustom) {
    const cfg = getModelConfig(mode, conMeta?.category, conMeta?.label, conMeta ? [conMeta.w, conMeta.h] : undefined);
    const w = cfg.w ?? (conMeta ? conMeta.w : SYMBOLS[mode][0]);
    const h =
      state.viewMode === 'wall'
        ? cfg.c ?? cfg.h ?? (conMeta ? conMeta.h : SYMBOLS[mode][1])
        : cfg.h ?? (conMeta ? conMeta.h : SYMBOLS[mode][1]);
    const wText = formatNumber(w, state.settings);
    const hText = formatNumber(h, state.settings);
    if (label) label.textContent = state.viewMode === 'wall' ? `Kích thước Dài × Cao (${unit})` : `Kích thước Dài × Rộng (${unit})`;
    field.placeholder = `VD: ${wText}x${hText}`;
    if (!state.hasTypedSize) field.value = keepCleared ? '' : `${wText}x${hText}`;
  } else {
    const defaultLen = formatNumber(3, state.settings);
    if (label) label.textContent = `Chiều dài (${unit})`;
    field.placeholder = `VD: ${defaultLen}`;
    if (!state.hasTypedSize) field.value = keepCleared ? '' : defaultLen;
  }

  syncDirectionButtons();
}

/** Khóa trục & hướng theo vector [dx, dy]; bấm lại cùng hướng sẽ mở khóa theo chuột. */
export function toggleDirection(dir) {
  const isMoveActive = state.mode === 'move' && state.selected >= 0;
  const isDrawMode =
    state.mode === 'wall' || Boolean(SYMBOLS[state.mode]) || isConstructionMode(state.mode);

  if (!isDrawMode && !isMoveActive) {
    setNotice('Chọn công cụ vẽ hoặc chọn đối tượng để di chuyển.');
    return;
  }

  if (isDrawMode && !state.start) {
    setNotice('Chạm điểm đầu trên lưới trước khi chọn hướng.');
    return;
  }

  const isSame =
    state.lockedDir &&
    state.lockedDir[0] === dir[0] &&
    state.lockedDir[1] === dir[1];

  if (isSame) {
    state.lockedDir = null;
    setNotice('Đã mở khóa hướng: theo hướng chuột.');
  } else {
    state.lockedDir = [dir[0], dir[1]];
    setNotice(
      isMoveActive
        ? 'Đã khóa hướng di chuyển. Nhập khoảng cách rồi nhấn Enter.'
        : 'Đã khóa trục & hướng. Nhập kích thước rồi nhấn Enter.'
    );
  }

  syncDirectionButtons();
  draw();
}

function confirmMoveByInput() {
  const index = state.selected;
  if (index < 0) return false;

  let parsed;
  try {
    parsed = parseDrawingSize('wall', $('distance').value, state.settings.unit);
  } catch {
    setNotice('Nhập khoảng cách di chuyển là một số dương.');
    return false;
  }

  const item = state.items[index];
  const activeDir = state.lockedDir || getDirectionVector([item.x, item.y], state.hover);
  if (!activeDir) {
    setNotice('Bấm phím hướng hoặc di chuyển chuột để chọn hướng dịch chuyển.');
    return false;
  }

  let dx = activeDir[0] * parsed.length;
  let dy = activeDir[1] * parsed.length;

  if (item.type === 'wall') {
    const wdx = item.a - item.x;
    const wdy = item.b - item.y;
    const wlen = Math.hypot(wdx, wdy);
    if (wlen > 1e-6) {
      const nx = -wdy / wlen;
      const ny = wdx / wlen;
      const dot = activeDir[0] * nx + activeDir[1] * ny;
      if (Math.abs(dot) < 0.1) {
        setNotice('Tường chỉ di chuyển theo hướng vuông góc với tường đó.');
        return false;
      }
      const sign = dot >= 0 ? 1 : -1;
      dx = nx * sign * parsed.length;
      dy = ny * sign * parsed.length;
    }

    const updated = moveWallWithConnected(
      state.items,
      index,
      dx,
      dy,
      state.wallMoveMode,
      state.settings.wallThickness
    );
    commitChange(updated, { keepSelected: true });
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
    if (document.activeElement === $('distance')) $('distance').select?.();
    setNotice(`Đã di chuyển tường ${formatLength(parsed.length, state.settings)}.`);
    return true;
  }

  if (item.type === 'door') {
    const swing = getDoorSwingMode(item, state.items, state.settings.wallThickness);
    const movedDoor = snapDoorToWall(
      item,
      [item.x + dx, item.y + dy],
      state.items,
      swing,
      state.settings.wallThickness
    );
    commitChange(
      state.items.map((entry, i) => (i === index ? movedDoor : entry)),
      { keepSelected: true }
    );
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
    setNotice(`Đã di chuyển cửa đi bám tường.`);
    return true;
  }

  if (item.type === 'window') {
    const targetWin = { ...item, x: item.x + dx, y: item.y + dy };
    const movedWin = snapWindowToWall(
      targetWin,
      [targetWin.x, targetWin.y],
      state.items,
      state.settings.wallThickness,
      0.35
    );
    commitChange(
      state.items.map((entry, i) => (i === index ? movedWin : entry)),
      { keepSelected: true }
    );
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
    setNotice(`Đã di chuyển cửa sổ.`);
    return true;
  }

  const { dx: clampedDx, dy: clampedDy, clamped } = clampMoveAgainstWalls(
    item,
    dx,
    dy,
    state.items,
    state.settings.wallThickness,
    0
  );
  const actualDist = Math.hypot(clampedDx, clampedDy);

  if (clamped && actualDist < 0.0005) {
    setNotice('Đối tượng đã chạm sát tường, không thể di chuyển vào trong tường.');
    return false;
  }

  const updated = state.items.map((entry, i) =>
    i === index ? { ...entry, x: entry.x + clampedDx, y: entry.y + clampedDy } : entry
  );

  commitChange(updated, { keepSelected: true });
  state.lockedDir = null;
  state.hasTypedSize = false;
  syncDirectionButtons();
  if (document.activeElement === $('distance')) $('distance').select?.();
  const label = (MODES[item.type] || item.label || 'đối tượng').toLowerCase();
  setNotice(
    clamped
      ? `Đã di chuyển sát cạnh tường (${formatLength(actualDist, state.settings)}).`
      : `Đã di chuyển ${label} ${formatLength(actualDist, state.settings)}.`
  );
  return true;
}

/** Xác nhận vẽ tường/model hoặc thực hiện di chuyển theo hướng & khoảng cách đã nhập. */
export function confirmDrawing() {
  if (state.mode === 'move' && state.selected >= 0) {
    return confirmMoveByInput();
  }

  if (!state.start) {
    setNotice('Chạm điểm đầu trên lưới trước khi xác nhận.');
    return false;
  }

  let size;
  try {
    size = parseDrawingSize(state.mode, $('distance').value, state.settings.unit);
  } catch (error) {
    setNotice(error.message);
    return false;
  }

  const activeDir = state.lockedDir || getDirectionVector(state.start, state.hover);

  if (state.mode === 'wall') {
    if (!activeDir) {
      setNotice('Di chuyển chuột hoặc bấm phím hướng để xác định hướng tường.');
      return false;
    }

    const to = [
      state.start[0] + activeDir[0] * size.length,
      state.start[1] + activeDir[1] * size.length,
    ];
    addWall(state.start, to);
    state.start = to;
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
    if (document.activeElement === $('distance')) $('distance').select?.();
    draw();
    return true;
  }

  const conMeta = getConstructionItemMeta(state.mode);
  if (SYMBOLS[state.mode] || conMeta) {
    const angle = directionToAngle(activeDir);
    if (state.viewMode === 'wall' && state.activeWallView) {
      const wallH = state.settings.wallHeight;
      const scene = projectElevationScene(
        state.items,
        state.activeWallView,
        wallH,
        state.settings.wallThickness
      );
      const x = Math.max(scene.minU, Math.min(Math.max(scene.minU, scene.maxU - size.w), state.start[0]));
      const y = Math.max(0, Math.min(Math.max(0, wallH - size.h), state.start[1]));
      const wallItem = {
        type: 'wall_item',
        wallIndex: state.activeWallView.wallIndex,
        modelType: conMeta ? 'construction' : state.mode,
        category: conMeta?.category,
        label: conMeta?.label || MODES[state.mode],
        code: conMeta?.code,
        x,
        y,
        angle,
        w: size.w,
        h: size.h,
      };
      commitChange([...state.items, wallItem]);
      setNotice(`Đã đặt ${wallItem.label.toLowerCase()} lên tường.`);
      state.start = undefined;
      state.lockedDir = null;
      state.hasTypedSize = false;
      syncDirectionButtons();
      draw();
      return true;
    }

    let newItem = conMeta
      ? {
          type: 'construction',
          category: conMeta.category,
          label: conMeta.label,
          code: conMeta.code,
          x: state.start[0],
          y: state.start[1],
          angle,
          w: size.w,
          h: size.h,
        }
      : {
          type: state.mode,
          x: state.start[0],
          y: state.start[1],
          angle,
          w: size.w,
          h: size.h,
        };

    if (newItem.type === 'window') {
      newItem = snapWindowToWall(newItem, [newItem.x, newItem.y], state.items, state.settings.wallThickness, 0.35);
    } else if (newItem.type === 'door') {
      const swing = getDoorSwingMode(newItem, state.items, state.settings.wallThickness);
      newItem = snapDoorToWall(newItem, [newItem.x, newItem.y], state.items, swing, state.settings.wallThickness, 0.35);
    }

    commitChange([...state.items, newItem]);
    const wLabel = formatNumber(newItem.w, state.settings);
    const hLabel = formatLength(newItem.h, state.settings);
    const name = (conMeta?.label || MODES[state.mode]).toLowerCase();
    setNotice(`Đã đặt ${name} (${wLabel} × ${hLabel}).`);
    state.start = undefined;
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
    draw();
    return true;
  }

  return false;
}

const REUSE_ENTER_COUNT = 3;
let lastConfirmedSize = '';
let emptyEnterCount = 0;

/**
 * Xác nhận giá trị trong ô nhập (Enter / nút Xác nhận):
 * - Thành công thì xóa trống ô để lần sau nhập mới, tránh dùng nhầm giá trị cũ.
 * - Ô trống: nhấn Enter 3 lần liên tiếp (REUSE_ENTER_COUNT) để dùng lại giá trị vừa nhập lần trước.
 */
export function submitSizeInput() {
  if (state.viewMode === '3d') return submitBlockInput();
  const field = $('distance');
  if (!field) return confirmDrawing();
  if (!field.value.trim()) {
    if (!lastConfirmedSize) {
      setNotice('Nhập giá trị vào ô trước khi nhấn Enter.');
      return false;
    }
    emptyEnterCount += 1;
    if (emptyEnterCount < REUSE_ENTER_COUNT) {
      const left = REUSE_ENTER_COUNT - emptyEnterCount;
      setNotice(`Ô nhập đang trống — nhấn Enter thêm ${left} lần để dùng lại giá trị cũ ${lastConfirmedSize}, hoặc nhập giá trị mới.`);
      return false;
    }
    field.value = lastConfirmedSize;
  }
  emptyEnterCount = 0;
  const value = field.value.trim();
  const ok = confirmDrawing();
  if (ok) {
    lastConfirmedSize = value;
    field.value = '';
    state.hasTypedSize = false;
    state.sizeFieldCleared = true;
    draw();
  }
  return ok;
}

/** Chèn hoặc xóa ký tự vào ô kích thước (dùng chung cho bàn phím số và phím tắt). */
export function applySizeKey(key) {
  const field = $('distance');
  if (!field) return;
  emptyEnterCount = 0;

  if (key === '⌫') {
    field.value = field.value.slice(0, -1);
    state.hasTypedSize = true;
    draw();
    return;
  }

  if (key === '×' || key === 'x' || key === 'X' || key === '*') {
    const allowMultiply =
      Boolean(SYMBOLS[state.mode]) ||
      isConstructionMode(state.mode) ||
      (state.viewMode === '3d' && state.blockDraft?.stage === 'end');
    if (!allowMultiply || /[x*×]/i.test(field.value)) return;
    field.value = state.hasTypedSize ? `${field.value}x` : 'x';
    state.hasTypedSize = true;
    draw();
    return;
  }

  if (key === '.' || key === ',') {
    const base = state.hasTypedSize ? field.value : '';
    const lastPart = base.split(/[x*×]/i).pop() || '';
    if (/[.,]/.test(lastPart)) return;
    field.value = `${base}${key === ',' ? '.' : key}`;
    state.hasTypedSize = true;
    draw();
    return;
  }

  if (/^\d$/.test(key)) {
    field.value = state.hasTypedSize ? `${field.value}${key}` : key;
    state.hasTypedSize = true;
    draw();
  }
}

/** Khởi tạo bàn phím số, ô kích thước, cụm nút hướng và nút xác nhận. */
export function initWallBuilder() {
  const keypad = $('keys');
  // Nút xóa ký tự nằm cùng hàng với ô nhập, không nằm trong lưới phím số
  for (const key of KEYPAD_KEYS) {
    if (key === '⌫') continue;
    createButton(keypad, key, () => applySizeKey(key));
  }
  const backspaceBtn = $('size-backspace');
  if (backspaceBtn) backspaceBtn.onclick = () => applySizeKey('⌫');

  $('distance').addEventListener('input', () => {
    state.hasTypedSize = true;
    emptyEnterCount = 0;
    draw();
  });

  $('distance').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitSizeInput();
    }
  });

  $('directions').onclick = (event) => {
    const dirToken = event.target.closest('[data-dir]')?.dataset.dir;
    if (!dirToken) return;
    toggleDirection(dirToken.split(',').map(Number));
  };

  $('confirm-draw').onclick = submitSizeInput;
}
