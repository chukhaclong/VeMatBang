/**
 * Quản lý phím tắt bàn phím: Esc, Delete, Ctrl/Cmd + Z/Y, phím mũi tên khóa hướng và nhập nhanh kích thước.
 */

import { DIRECTION_KEYS } from '../core/config.js';
import { getFreeDimGeometry } from '../core/geometry.js';
import { $ } from '../core/dom.js';
import { commitChange, redo, undo } from '../core/history.js';
import { setNotice, state, sync } from '../core/state.js';
import { draw } from '../canvas/renderer.js';
import { openDimDeleteDialog, removeSelected, rotateSelectedClockwise, setMode, stepDimOffset, toggleDimEdit, toggleDimInput } from './toolbar.js';
import { cancelBlockDraft } from './wallBlock.js';
import {
  applySizeKey,
  submitSizeInput,
  syncDirectionButtons,
  toggleDirection,
  toggleWallAlign,
} from './wallBuilder.js';

function isSizeShortcutKey(key) {
  return /^[\d.,xX*]$/.test(key) || key === 'Backspace';
}

function handleDrawingShortcuts(event) {
  const canUseDirectionalInput =
    Boolean(state.start) || (state.mode === 'move' && state.selected >= 0);
  if (!canUseDirectionalInput) return false;

  const distanceField = $('distance');
  const inDistanceField = event.target === distanceField;

  if (Object.hasOwn(DIRECTION_KEYS, event.key)) {
    const isVertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    if (!inDistanceField || isVertical) {
      event.preventDefault();
      toggleDirection(DIRECTION_KEYS[event.key]);
      return true;
    }
    return false;
  }

  if (
    event.key === 'Enter' &&
    !inDistanceField &&
    (!event.target.matches('button, input, textarea') || event.target.closest?.('#directions'))
  ) {
    event.preventDefault();
    submitSizeInput();
    return true;
  }

  if (
    !inDistanceField &&
    !event.target.matches('input, textarea') &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    isSizeShortcutKey(event.key)
  ) {
    event.preventDefault();
    applySizeKey(event.key === 'Backspace' ? '⌫' : event.key);
    distanceField?.focus();
    return true;
  }

  return false;
}

function handleKeyDown(event) {
  // Gõ trong menu Lưu (ô tên bản vẽ) không kích hoạt phím tắt bản vẽ
  if (event.target.closest?.('#save-menu')) return;
  const plainTab = event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
  const drawingSize = event.target === $('distance') && ['wall', 'door', 'stairs', 'column'].includes(state.mode);
  if (event.key === 'Tab' && (!plainTab || (!drawingSize && event.target.matches?.('input, textarea, select, [contenteditable]')) ||
    ['settings-modal', 'new-plan-modal', 'dim-delete-modal', 'dim-edit-popover'].some((id) => $(id)?.hidden === false))) return;

  // Chế độ Sửa dim
  if (state.dimEditMode && !event.target.matches?.('input, textarea, select')) {
    const idx = state.dimEditWall;
    const wall = idx >= 0 ? state.items[idx] : null;
    if (event.key === 'Escape' && state.dimDraft) {
      event.preventDefault();
      state.dimDraft = null;
      sync();
      return;
    }
    if ((event.key === '+' || event.key === '=' || event.key === '-') && wall) {
      event.preventDefault();
      stepDimOffset(event.key === '-' ? -1 : 1);
      return;
    }
    if (event.key === 'Tab' && wall?.type === 'dimension') {
      event.preventDefault();
      const gm = getFreeDimGeometry(wall);
      const near = gm.side > 0 ? Math.max(gm.o1, gm.o2) : Math.min(gm.o1, gm.o2);
      const other = gm.side > 0 ? Math.min(gm.o1, gm.o2) : Math.max(gm.o1, gm.o2);
      const lc = other - gm.side * Math.abs(gm.lc - near);
      commitChange(state.items.map((it, i) => (i === idx ? { ...it, dx: gm.ux, dy: gm.uy, lc } : it)), { keepSelected: true });
      setNotice('Đã đảo dim sang bên kia.');
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      if (wall?.type === 'wall') {
        // Đảo bên giữ nguyên khoảng dim đang hiển thị
        commitChange(state.items.map((it, i) => (i === idx ? { ...it, dimFlip: !it.dimFlip } : it)), { keepSelected: true });
        setNotice('Đã đảo dim sang bên kia tường.');
      }
      return;
    }
    const delModal = $('dim-delete-modal');
    if (event.key === 'Escape' && delModal && !delModal.hidden) {
      event.preventDefault();
      delModal.hidden = true;
      return;
    }
    if (delModal && !delModal.hidden) return;
    if ((event.key === 'Delete' || event.key === 'Backspace') && (wall?.type === 'wall' || wall?.type === 'dimension')) {
      event.preventDefault();
      openDimDeleteDialog();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      toggleDimEdit();
      return;
    }
  }
  if (plainTab && state.viewMode === 'plan' && state.mode === 'door') {
    event.preventDefault();
    state.doorSwingIndex = ((state.doorSwingIndex || 0) + 1) % 4;
    const labels = [
      'Cửa đi: Mở vào trong (bản lề trái) — Tab đổi 4 góc mở cánh.',
      'Cửa đi: Mở vào trong (bản lề phải) — Tab đổi 4 góc mở cánh.',
      'Cửa đi: Mở ra ngoài (bản lề trái) — Tab đổi 4 góc mở cánh.',
      'Cửa đi: Mở ra ngoài (bản lề phải) — Tab đổi 4 góc mở cánh.',
    ];
    setNotice(labels[state.doorSwingIndex]);
    draw();
    return;
  }
  if (plainTab && state.viewMode === 'plan' && ['stairs', 'column'].includes(state.mode)) {
    event.preventDefault();
    setMode(state.mode === 'stairs' ? 'column' : 'stairs');
    return;
  }
  if (
    event.key === 'Tab' &&
    (state.mode === 'wall' ||
      (state.mode === 'select' &&
        state.selected >= 0 &&
        state.items[state.selected]?.type === 'wall'))
  ) {
    event.preventDefault();
    toggleWallAlign();
    return;
  }

  if (plainTab && (state.mode === 'select' || state.mode === 'move') && rotateSelectedClockwise()) {
    event.preventDefault();
    return;
  }

  if (event.key === 'Escape' && cancelBlockDraft()) {
    event.preventDefault();
    return;
  }

  if (event.key === 'Escape') {
    for (const modalId of ['dim-edit-popover', 'settings-modal', 'new-plan-modal']) {
      const modal = $(modalId);
      if (modal && !modal.hidden) {
        modal.hidden = true;
        return;
      }
    }
    if (state.dimInputMode) {
      toggleDimInput();
      return;
    }
    state.start = undefined;
    state.lockedDir = null;
    state.hasTypedSize = false;
    state.selected = -1;
    syncDirectionButtons();
    setMode('select');
    sync();
    return;
  }

  if (event.target.matches('select, textarea')) return;

  if (handleDrawingShortcuts(event)) return;

  if (event.target.matches('input')) return;

  if (event.key === 'Delete') {
    removeSelected();
    return;
  }

  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
    event.preventDefault();
    if (event.shiftKey || key === 'y') redo();
    else undo();
  }
}

/** Đăng ký lắng nghe phím tắt toàn cục. */
export function initShortcuts() {
  document.addEventListener('keydown', handleKeyDown);
}
