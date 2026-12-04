/**
 * Quản lý tạo bản vẽ mới (có hỏi lưu bản vẽ cũ dạng DXF trước khi xóa trắng).
 */

import { $ } from '../core/dom.js';
import { commitChange } from '../core/history.js';
import { setProjectName } from '../core/projectName.js';
import { setNotice, state } from '../core/state.js';
import { fitToView } from '../canvas/viewport.js';
import { exportPlanAsDxf } from './exportDxf.js';
import { setMode } from './toolbar.js';

function resetToNewPlan(message) {
  commitChange([]);
  setProjectName('');
  setMode('wall');
  state.start = undefined;
  state.lockedDir = null;
  state.hasTypedSize = false;
  fitToView();
  setNotice(message);
}

function closeNewPlanModal() {
  const modal = $('new-plan-modal');
  if (modal) modal.hidden = true;
}

function handleNewPlanClick() {
  if (!state.items.length) {
    resetToNewPlan('Đã tạo bản vẽ mới.');
    return;
  }

  const modal = $('new-plan-modal');
  if (modal) {
    modal.hidden = false;
    $('modal-save-new')?.focus();
  } else {
    resetToNewPlan('Đã tạo bản vẽ mới. Có thể hoàn tác để khôi phục bản trước.');
  }
}

/** Gắn sự kiện cho nút "Bản vẽ mới" và hộp thoại xác nhận lưu bản vẽ cũ. */
export function initPlanActions() {
  $('new').onclick = handleNewPlanClick;

  $('modal-cancel').onclick = closeNewPlanModal;

  $('modal-discard').onclick = () => {
    closeNewPlanModal();
    resetToNewPlan('Đã tạo bản vẽ mới. Có thể hoàn tác để khôi phục bản trước.');
  };

  $('modal-save-new').onclick = () => {
    exportPlanAsDxf();
    closeNewPlanModal();
    resetToNewPlan('Đã lưu bản vẽ cũ (DXF) và tạo bản vẽ mới.');
  };
}
