/**
 * Thanh công cụ 2 phần:
 * - Nhóm 1 (tác vụ chung + chuyển chế độ Mặt bằng / Tường): Chọn, Di chuyển, Xoay, Xóa, Hoàn tác, Làm lại, Mặt bằng/Tường.
 * - Nhóm 2 (vẽ): Tường, Cửa, Cầu thang, Nội thất, Xây dựng (phân loại động theo tab Model 2D và chế độ xem).
 */

import { FURNITURE_CATEGORIES, MODES } from '../core/config.js';
import { $, createButton } from '../core/dom.js';
import {
  getCardinalDirectionLetter,
  getDefaultStandingPoint,
  getItemSize,
  getSymbolRotatePivots,
  rotateItemAroundPivot,
  getOutwardWallSign,
  getFreeDimGeometry,
  duplicateWallClusterDownward,
} from '../core/geometry.js';
import { canRedo, canUndo, commitChange, redo, undo } from '../core/history.js';
import { saveSettings } from '../core/storage.js';
import { isBlockTool, resetBlockDraft, syncBlockKeypad } from './wallBlock.js';
import { isTouchUI, onTouchUI } from '../core/touch.js';
import {
  getAllCatalogModels,
  getAllLayers,
  getModelConfig,
  isModelVisibleInView,
  setLayerVisible,
} from '../core/modelCatalog.js';
import { onSync, setNotice, state } from '../core/state.js';
import { formatLength } from '../core/units.js';
import { draw } from '../canvas/renderer.js';
import { fitToView } from '../canvas/viewport.js';
import { VIEW3D_DEFAULT } from '../canvas/view3d.js';
import {
  getAllConstructionLibraryItems,
  getConstructionItemMeta,
  getFirstConstructionMode,
  initConstructionDock,
  isConstructionMode,
  refreshConstructionDockSelection,
} from './constructionLibrary.js';
import { onModelCatalogChange } from './settings.js';
import {
  flipAllWallsAlign,
  syncSizeInputForMode,
  toggleFreehandOrthoLock,
  toggleFreehandWall,
  toggleWallAutoSnap,
  toggleWallEraser,
} from './wallBuilder.js';

const TOOL_ICONS = {
  pan: '<svg viewBox="0 0 24 24"><path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.5-2L4 14a1.5 1.5 0 0 1 2-2z"/></svg>',
  select: '<svg viewBox="0 0 24 24"><path d="M5 3l14 9-6 2-3 6z"/></svg>',
  move: '<svg viewBox="0 0 24 24"><path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/></svg>',
  delete: '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
  dimEdit: '<svg viewBox="0 0 24 24"><path d="M3 15v6M14 15v6M3 18h11"/><path d="M15 11l5-5-2-2-5 5-1 3z"/></svg>',
  dimFlip: '<svg viewBox="0 0 24 24"><path d="M4 12h16M4 10v4m16-4v4M12 9V3m-3 3 3-3 3 3m-3 9v6m-3-3 3 3 3-3"/></svg>',
  dims: '<svg viewBox="0 0 24 24"><path d="M3 8v8M21 8v8M3 12h18"/><path d="M6 9.5l-3 2.5 3 2.5M18 9.5l3 2.5-3 2.5"/></svg>',
  redo: '<svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/></svg>',
  viewPlan: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 12h9v9M15 3v6h6"/></svg>',
  viewWall: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14"/><path d="M2 20h20M8 10h4v8H8zM15 8h3v4h-3z"/></svg>',
  view3d: '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>',
  viewTop: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="1"/><rect x="7.5" y="7.5" width="9" height="9"/><path d="M3 3l4.5 4.5M21 3l-4.5 4.5M3 21l4.5-4.5M21 21l-4.5-4.5"/></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="M12 2L2 7l10 5 10-5z"/><path d="M2 12l10 5 10-5"/><path d="M2 17l10 5 10-5"/></svg>',
  wall: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12"/><path d="M3 12h18M9 6v6M15 12v6"/></svg>',
  door: '<svg viewBox="0 0 24 24"><path d="M5 20V4h10v16M3 20h18"/><circle cx="12" cy="12" r="1"/></svg>',
  stairs: '<svg viewBox="0 0 24 24"><path d="M4 20h4v-4h4v-4h4V8h4"/></svg>',
  furniture: '<svg viewBox="0 0 24 24"><path d="M5 12V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v5"/><path d="M3 12h18v5H3zM5 17v3M19 17v3"/></svg>',
  construction: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  copyCluster: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
};

function createIconButton(parent, iconSvg, title, onClick, id) {
  const btn = createButton(parent, '', onClick, id);
  btn.classList.add('tool-btn-icon');
  btn.innerHTML = iconSvg;
  btn.title = title;
  btn.setAttribute('aria-label', title);
  return btn;
}
let lastDoorMode = 'door';
let lastFurnitureMode = 'table';
let lastConstructionMode = null;

function getDockForGroup(group) {
  if (group === 'door') return 'door';
  if (group === 'living' || group === 'kitchen' || group === 'bedroom') return 'furniture';
  if (
    group === 'panel_board' ||
    group === 'outlet' ||
    group === 'plumbing' ||
    group === 'other_detail'
  ) {
    return 'construction';
  }
  return 'direct';
}

function getModeDisplayName(mode) {
  if (isConstructionMode(mode)) {
    return getConstructionItemMeta(mode)?.label || 'chi tiết xây dựng';
  }
  return MODES[mode] || 'đối tượng';
}

function getModeHint(mode) {
  if (state.viewMode === '3d') {
    return 'Chế độ 3D (chỉ xem): chọn Orbit / Pan ở cột bên trái rồi kéo; Shift đổi tạm công cụ, chuột phải để dời, lăn chuột để phóng, nháy đúp để đặt lại.';
  }
  if (state.viewMode === 'wall' && !state.activeWallView) {
    return 'Chạm mặt bằng để dời vị trí đứng, rồi di chuột tới mặt tường (hiện màu đỏ) và chạm để xem mặt đứng.';
  }
  if (mode === 'wall') {
    if (state.freehandMode) {
      return 'Vẽ tay: kéo một nét theo hướng tường rồi thả để tạo đoạn tường thẳng.';
    }
    const tag = state.wallAlign === 'inner' ? 'Trong (Tr)' : 'Ngoài (Ng)';
    return `Tường [${tag} · Tab đổi Ng / Tr]: chạm điểm đầu, chọn hướng, nhập chiều dài rồi Enter.`;
  }
  if ((mode === 'window' || mode === 'opening') && state.viewMode === 'plan') {
    return `${MODES[mode]}: chạm vào tường để đặt trực tiếp (tự nhận góc tường).`;
  }
  if (mode === 'door' && state.viewMode === 'plan') {
    const idx = state.doorSwingIndex || 0;
    const labels = ['Vào trong · Trái', 'Vào trong · Phải', 'Ra ngoài · Trái', 'Ra ngoài · Phải'];
    return `Cửa đi [${labels[idx]} · Tab đổi 4 góc mở cánh]: chạm vào tường để đặt trực tiếp.`;
  }
  if (mode === 'column') return 'Chạm vào tường để đánh dấu cột. Tab để vẽ cầu thang.';
  if (mode === 'stairs' && state.viewMode === 'plan') return 'Vẽ cầu thang. Tab để chuyển sang đánh dấu cột.';
  if (mode === 'select') return 'Chọn một đối tượng để thao tác hoặc xóa.';
  if (mode === 'pan') return 'Kéo để dời khung nhìn.';
  if (mode === 'move') {
    if (state.selected < 0) {
      return 'Chạm vào đối tượng để kéo, hoặc chọn hướng + nhập khoảng cách rồi Enter.';
    }
    return 'Kéo đối tượng, hoặc bấm phím hướng để khóa trục + nhập khoảng cách rồi nhấn Enter.';
  }
  return `Chạm điểm đầu để đặt ${getModeDisplayName(mode).toLowerCase()}, chọn hướng rồi nhập Dài x Rộng.`;
}

function getCursorForMode(mode) {
  if (mode === 'pan') return 'grab';
  if (mode === 'move') return 'move';
  if (mode === 'select' || mode === 'rotate') return 'default';
  return 'crosshair';
}

function getVisibleModelsForDock(dockType) {
  const catalog = getAllCatalogModels(getAllConstructionLibraryItems());
  return catalog.filter(
    (m) => getDockForGroup(m.group) === dockType && isModelVisibleInView(m.key, state.viewMode, m.group)
  );
}

function syncDockPanels(mode, pickedFromDock) {
  const cfg =
    ['select', 'move', 'pan', 'rotate', 'wall', 'column'].includes(mode)
      ? null
      : getModelConfig(mode);
  const dockType = cfg ? getDockForGroup(cfg.group) : null;

  const showDock = state.viewMode !== '3d' && !(pickedFromDock && isTouchUI());
  const isDoor = showDock && dockType === 'door' && getVisibleModelsForDock('door').length > 1;
  const isFurniture = showDock && dockType === 'furniture' && getVisibleModelsForDock('furniture').length > 1;
  const isConstruction =
    showDock && dockType === 'construction' && getVisibleModelsForDock('construction').length > 1;

  const doorDock = $('door-dock');
  const furnitureDock = $('furniture-dock');
  const constructionDock = $('construction-dock');
  const sheet = $('sheet');

  if (doorDock) doorDock.hidden = !isDoor;
  if (furnitureDock) furnitureDock.hidden = !isFurniture;
  if (constructionDock) constructionDock.hidden = !isConstruction;
  if (sheet) sheet.classList.toggle('has-dock', isDoor || isFurniture || isConstruction);
}

function selectDockModel(mode) {
  setMode(mode, { pickedFromDock: true });
}

export function renderLayerPanel() {
  const list = $('layer-list');
  if (!list) return;
  list.innerHTML = '';

  const layers = getAllLayers(getAllConstructionLibraryItems(), state.items);
  for (const layer of layers) {
    const row = document.createElement('div');
    row.className = 'layer-row';

    const label = document.createElement('label');
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = layer.visible;
    chk.onchange = () => {
      setLayerVisible(layer.name, chk.checked);
      draw();
    };
    const nameSpan = document.createElement('span');
    nameSpan.textContent = layer.name;
    label.append(chk, nameSpan);

    const countEl = document.createElement('span');
    countEl.className = 'layer-count';
    countEl.textContent = String(layer.count);

    row.append(label, countEl);
    list.append(row);
  }
}

export function syncWallViewBar() {
  const viewBtn = $('view-mode-btn');
  if (viewBtn) {
    const isWall = state.viewMode === 'wall';
    viewBtn.innerHTML = isWall ? TOOL_ICONS.viewWall : TOOL_ICONS.viewPlan;
    const label = isWall ? 'Chế độ: Tường' : 'Chế độ: Mặt bằng';
    viewBtn.title = label;
    viewBtn.setAttribute('aria-label', label);
    viewBtn.classList.toggle('active', isWall);
    viewBtn.setAttribute('aria-pressed', String(isWall));
  }

  const view3dBtn = $('view-3d-btn');
  if (view3dBtn) {
    const isTop = state.viewMode === 'top';
    const is3dLike = state.viewMode === '3d' || isTop;
    view3dBtn.innerHTML = isTop ? TOOL_ICONS.viewTop : TOOL_ICONS.view3d;
    const label = isTop
      ? 'Chế độ: Top View (nhấn để về 2D)'
      : state.viewMode === '3d'
        ? 'Chế độ: 3D (nhấn để chuyển Top View)'
        : 'Chế độ: 2D (nhấn để chuyển 3D)';
    view3dBtn.title = label;
    view3dBtn.setAttribute('aria-label', label);
    view3dBtn.classList.toggle('active', is3dLike);
    view3dBtn.setAttribute('aria-pressed', String(is3dLike));
  }

  const sheetTitle = $('sheet-title');
  if (sheetTitle) {
    if (state.viewMode === 'top') {
      sheetTitle.innerHTML = 'TOP VIEW <span>/ ĐIỂM TỤ TÂM</span>';
    } else if (state.viewMode === '3d') {
      sheetTitle.innerHTML = 'MẶT BẰNG 3D <span>/ CHỈ XEM</span>';
    } else if (state.viewMode === 'wall' && state.activeWallView) {
      const dirLetter = getCardinalDirectionLetter(state.activeWallView.v);
      sheetTitle.innerHTML = `MẶT ĐỨNG <span>/ HƯỚNG ${dirLetter}</span>`;
    } else {
      sheetTitle.innerHTML = 'MẶT BẰNG <span>/ 2D</span>';
    }
  }

  // 3D tự do ẩn cột edit-tools (vì đã có view3d-controls), nhưng vẫn giữ thanh vẽ model-tools
  const is3dView = state.viewMode === '3d';
  const editToolsEl = $('edit-tools');
  if (editToolsEl) editToolsEl.classList.toggle('tool-hidden-3d', is3dView);
  const modelToolsEl = $('model-tools');
  if (modelToolsEl) modelToolsEl.classList.remove('tool-hidden-3d');
  syncView3dControls();

  const wallDrawBtn = $('mode-wall');
  if (wallDrawBtn) wallDrawBtn.hidden = state.viewMode === 'wall';
  const stairsBtn = $('mode-stairs');
  if (stairsBtn) {
    stairsBtn.hidden = state.viewMode !== 'plan' && !isModelVisibleInView('stairs', state.viewMode, 'stairs');
    const label = state.mode === 'column' ? 'Cột · Tab để vẽ cầu thang' : 'Cầu thang · Tab để đánh dấu cột';
    stairsBtn.title = label;
    stairsBtn.setAttribute('aria-label', label);
  }
}

/** Đồng bộ cột điều hướng 3D (hiện/ẩn và nút đang chọn). */
function syncView3dControls() {
  const panel = $('view3d-controls');
  if (!panel) return;
  const is3d = state.viewMode === '3d';
  panel.hidden = !is3d;
  const blockTools = $('block-tools');
  if (blockTools) blockTools.hidden = !is3d;
  const tool = ['pan', 'bump', 'recess'].includes(state.view3d?.tool) ? state.view3d.tool : 'orbit';
  for (const [id, key] of [
    ['view3d-orbit', 'orbit'],
    ['view3d-pan', 'pan'],
    ['view3d-bump', 'bump'],
    ['view3d-recess', 'recess'],
  ]) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle('active', tool === key);
    btn.setAttribute('aria-pressed', String(tool === key));
  }
  const hideMode = state.view3d?.hideMode || 'walls';
  for (const [id, key] of [
    ['view3d-hide-models', 'models'],
    ['view3d-hide-none', 'none'],
  ]) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle('active', hideMode === key);
    btn.setAttribute('aria-pressed', String(hideMode === key));
  }
  if (is3d) $('plan').style.cursor = tool === 'pan' ? 'move' : isBlockTool() ? 'crosshair' : 'grab';
  syncBlockKeypad();
}

/** Đồng bộ nút bật / tắt dim trên thanh tiêu đề và ô "Hiện kích thước tường" trong Cài đặt. */
function syncDimsToggle() {
  const on = state.settings.showDims !== false;
  const btn = $('toggle-dims');
  if (btn) {
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Tắt dim (2D & 3D)' : 'Bật dim (2D & 3D)';
  }
  const chk = $('dims');
  if (chk) chk.checked = on;
  const offCtl = $('dim-offset-controls');
  if (offCtl) offCtl.hidden = !(state.dimEditMode && state.dimEditWall >= 0);
  const editBtn = $('dim-edit');
  if (editBtn) {
    editBtn.classList.toggle('active', Boolean(state.dimEditMode));
    editBtn.setAttribute('aria-pressed', String(Boolean(state.dimEditMode)));
  }
  const inputBtn = $('dim-input');
  if (inputBtn) {
    inputBtn.classList.toggle('active', Boolean(state.dimInputMode));
    inputBtn.setAttribute('aria-pressed', String(Boolean(state.dimInputMode)));
  }
}

export function toggleDimInput() {
  const on = !state.dimInputMode;
  if (on && state.dimEditMode) toggleDimEdit();
  if (on) setMode('select');
  state.dimInputMode = on;
  if (on && state.settings.showDims === false) toggleDims();
  syncDimsToggle();
  setNotice(on ? 'Chạm vào số đo để nhập kích thước.' : 'Đã thoát chế độ nhập kích thước dim.');
  draw();
}

const TIER_NAME = { seg: 'dim đoạn', total: 'dim tổng', single: 'dim' };

/** Hộp thoại xóa dim đang chọn: xóa dim đã chọn / xóa tất cả dim mé tường này / đặt lại chân dim / hủy. */
export function openDimDeleteDialog() {
  const idx = state.dimEditWall;
  const wall = idx >= 0 ? state.items[idx] : null;
  if (!wall || (wall.type !== 'wall' && wall.type !== 'dimension')) {
    setNotice('Chọn một dim trước khi xóa.');
    return;
  }
  const modal = $('dim-delete-modal');
  if (!modal) return;
  const tier = wall.type === 'dimension' ? 'single' : state.dimEditTier;
  const one = $('dim-del-one');
  one.hidden = !tier || tier === 'single';
  one.textContent = `Xóa ${TIER_NAME[tier] || 'dim'} đã chọn`;
  $('dim-del-all').textContent = tier === 'single' ? 'Xóa dim này' : 'Xóa tất cả dim mé tường này';
  $('dim-del-reset').hidden =
    wall.type === 'dimension' ||
    (!wall.dimRange?.[state.dimEditSide] && !Number.isFinite(wall.dimStart) && !Number.isFinite(wall.dimEnd));
  $('dim-delete-desc').textContent = 'Xóa dim nào?';
  modal.hidden = false;
  (one.hidden ? $('dim-del-all') : one).focus();
}

function closeDimDeleteDialog() {
  const modal = $('dim-delete-modal');
  if (modal) modal.hidden = true;
}

/** Áp lựa chọn xóa: 'one' (tầng dim đã chọn), 'all' (cả mé tường), 'reset' (chân dim về mặc định). */
function applyDimDelete(kind) {
  closeDimDeleteDialog();
  const idx = state.dimEditWall;
  const side = state.dimEditSide;
  const wall = state.items[idx];
  if (wall?.type === 'dimension') {
    state.dimEditWall = -1;
    commitChange(state.items.filter((_, i) => i !== idx));
    setNotice('Đã xóa dim.');
    return;
  }
  if (!wall || wall.type !== 'wall') return;
  let next = { ...wall };
  if (kind === 'reset') {
    const range = { ...(wall.dimRange || {}) };
    delete range[side];
    next.dimRange = range;
    const base = getOutwardWallSign(wall, state.items);
    if (side === (wall.dimFlip ? -base : base)) {
      delete next.dimStart;
      delete next.dimEnd;
    }
    setNotice('Đã đưa chân dim mé này về vị trí mặc định.');
  } else {
    const hide = { ...(wall.dimHide || {}) };
    const h = { ...(hide[side] || {}) };
    const tier = state.dimEditTier;
    if (kind === 'one' && (tier === 'seg' || tier === 'total')) h[tier] = true;
    else h.all = true;
    hide[side] = h;
    next.dimHide = hide;
    // Mé thêm bị xóa hết dim: bỏ luôn mé thêm
    const base = getOutwardWallSign(wall, state.items);
    const main = wall.dimFlip ? -base : base;
    if (side !== main && (h.all || (h.seg && h.total))) {
      next.dimExtraSide = false;
      delete hide[side];
    }
    setNotice(kind === 'one' ? `Đã xóa ${TIER_NAME[tier] || 'dim'}.` : 'Đã xóa dim mé tường này.');
    state.dimEditTier = null;
  }
  commitChange(state.items.map((it, i) => (i === idx ? next : it)), { keepSelected: true });
}

const DIM_OFFSET_STEP = 0.1;

/** Tăng / giảm khoảng cách đường dim tới tường (chiều dài chân dim) của dim đang chọn, từng nấc 0.1 m. */
export function stepDimOffset(dir) {
  const idx = state.dimEditWall;
  const item = idx >= 0 ? state.items[idx] : null;
  if (!item) {
    setNotice('Chọn một dim trước khi chỉnh chân dim.');
    return;
  }
  const step = DIM_OFFSET_STEP * (dir > 0 ? 1 : -1);
  let next;
  if (item.type === 'dimension') {
    const gm = getFreeDimGeometry(item);
    const far = gm.side > 0 ? Math.max(gm.o1, gm.o2) : Math.min(gm.o1, gm.o2);
    const dist = Math.max(0.1, Math.round((Math.abs(gm.lc - far) + step) * 1000) / 1000);
    next = { ...item, dx: gm.ux, dy: gm.uy, lc: far + gm.side * dist };
  } else if (item.type === 'wall') {
    const side = state.dimEditSide;
    const cur = item.dimOffsetAdj?.[side] ?? 0;
    let nextAdj = Math.max(-0.2, Math.round((cur + step) * 1000) / 1000);
    let snappedLevel = false;
    // Tự động bắt bằng mức dim của tường song song khác nếu khoảng cách đủ gần
    const len = Math.hypot(item.a - item.x, item.b - item.y);
    if (len > 1e-6) {
      const ux = (item.a - item.x) / len;
      const uy = (item.b - item.y) / len;
      const nx = -uy * side;
      const ny = ux * side;
      const t = item.thickness ?? state.settings.wallThickness;
      const isOpp = (item.align === 'outer' && side < 0) || (item.align === 'inner' && side > 0);
      const bodyOff = isOpp ? t : item.align === 'center' || !item.align ? t / 2 : 0;
      const gap = bodyOff + Math.max(0, state.settings.dimOffset ?? 0);
      const baseLine = item.x * nx + item.y * ny + gap + 0.25;
      const targetLine = baseLine + nextAdj;
      let bestDiff = 0.065;
      for (const other of state.items) {
        if (other === item || other.type !== 'wall') continue;
        const olen = Math.hypot(other.a - other.x, other.b - other.y);
        if (olen < 1e-6) continue;
        const oux = (other.a - other.x) / olen;
        const ouy = (other.b - other.y) / olen;
        if (Math.abs(oux * ux + ouy * uy) < 0.99) continue;
        const ot = other.thickness ?? state.settings.wallThickness;
        for (const ws of [-1, 1]) {
          const onx = -ouy * ws;
          const ony = oux * ws;
          if (onx * nx + ony * ny < 0.99) continue;
          const oOpp = (other.align === 'outer' && ws < 0) || (other.align === 'inner' && ws > 0);
          const oBody = oOpp ? ot : other.align === 'center' || !other.align ? ot / 2 : 0;
          const oGap = oBody + Math.max(0, state.settings.dimOffset ?? 0);
          const oAdj = other.dimOffsetAdj?.[ws] ?? 0;
          const oTier1 = other.x * nx + other.y * ny + oGap + 0.25 + oAdj;
          for (const lvl of [oTier1, oTier1 + 0.28]) {
            const diff = Math.abs(lvl - targetLine);
            const candAdj = Math.round((lvl - baseLine) * 1000) / 1000;
            if (diff < bestDiff && candAdj >= -0.2) {
              bestDiff = diff;
              nextAdj = candAdj;
              snappedLevel = true;
            }
          }
        }
      }
    }
    next = { ...item, dimOffsetAdj: { ...(item.dimOffsetAdj || {}), [side]: nextAdj } };
    if (snappedLevel) {
      commitChange(state.items.map((it, i) => (i === idx ? next : it)), { keepSelected: true });
      setNotice('Đã căn bằng mức dim với tường khác.');
      return;
    }
  } else return;
  commitChange(state.items.map((it, i) => (i === idx ? next : it)), { keepSelected: true });
  setNotice(dir > 0 ? 'Đã kéo dài chân dim.' : 'Đã rút ngắn chân dim.');
}

/** Bật / tắt chế độ Sửa dim (mặt bằng 2D): chọn dim, Tab đảo bên, kéo chân dim tới vị trí khác. */
export function toggleDimEdit() {
  state.dimInputMode = false;
  const on = !state.dimEditMode;
  if (on) {
    if (state.viewMode !== 'plan') setViewMode('plan');
    setMode('select');
    if (state.settings.showDims === false) toggleDims();
  }
  state.dimEditMode = on;
  syncTouchTab();
  state.dimEditWall = -1;
  state.dimDraft = null;
  state.dimSnap = null;
  state.dimDrag = null;
  syncDimsToggle();
  setNotice(
    on
      ? 'Sửa dim: click vào dim để chọn (Tab đảo bên, kéo chân dim, Delete xóa) — hoặc click 2 điểm để thêm dim mới. Esc để thoát.'
      : 'Đã thoát chế độ Sửa dim.'
  );
  draw();
}

/** Bật / tắt dim cho mọi chế độ xem (mặt bằng, mặt đứng, 3D) — dùng chung cài đặt "Hiện kích thước tường". */
export function toggleDims() {
  state.settings = { ...state.settings, showDims: state.settings.showDims === false };
  saveSettings(state.settings);
  syncDimsToggle();
  setNotice(state.settings.showDims ? 'Đã bật dim.' : 'Đã tắt dim.');
  draw();
}

/**
 * Chế độ ẩn khi xoay 3D: 'walls' (mặc định — chỉ làm mờ tường phía trước), 'models' (làm mờ cả model
 * phía trước như tường), 'none' (không ẩn gì). Bấm lại nút đang bật để về mặc định.
 */
export function setView3dHideMode(mode) {
  const current = state.view3d.hideMode || 'walls';
  state.view3d.hideMode = mode === current ? 'walls' : mode;
  syncView3dControls();
  setNotice(
    state.view3d.hideMode === 'models'
      ? 'Tự ẩn model phía trước khi xoay (giống tường).'
      : state.view3d.hideMode === 'none'
        ? 'Không ẩn gì khi xoay: hiện đầy đủ tường và model.'
        : 'Mặc định: chỉ làm mờ tường phía trước khi xoay.'
  );
  draw();
}

/** Chọn công cụ điều hướng 3D: 'orbit' (kéo để xoay) hoặc 'pan' (kéo để dời khung nhìn). */
export function setView3dTool(tool) {
  const isBlock = tool === 'bump' || tool === 'recess';
  // Bấm lại nút khối đang bật thì về Orbit
  const next = isBlock && state.view3d.tool === tool ? 'orbit' : isBlock || tool === 'pan' ? tool : 'orbit';
  state.view3d.tool = next;
  if (next === 'bump' || next === 'recess') state.selected = -1;
  if (state.viewMode === '3d' && state.mode !== 'select') {
    setMode('select');
  }
  resetBlockDraft();
  syncView3dControls();
  setNotice(
    next === 'pan'
      ? 'Pan: kéo để dời khung nhìn 3D (giữ Shift để tạm xoay).'
      : next === 'bump'
        ? 'Khối lồi: click điểm đầu trên mặt tường (chuột phải kéo để dời khung nhìn).'
        : next === 'recess'
          ? 'Khối lõm: click điểm đầu trên mặt tường (chuột phải kéo để dời khung nhìn).'
          : 'Orbit: kéo để xoay góc nhìn 3D (giữ Shift để tạm dời).'
  );
  draw();
}

/** Đặt lại góc nhìn 3D mặc định (giữ nguyên công cụ đang chọn) và căn vừa khung. */
export function resetView3d() {
  const base = state.viewMode === 'top' ? { yaw: 0, pitch: 0 } : VIEW3D_DEFAULT;
  state.view3d = { ...base, tool: state.view3d?.tool || 'orbit', hideMode: state.view3d?.hideMode || 'walls' };
  fitToView();
}

/** Dựng lại nội dung dock Cửa & Nội thất theo phân loại trong tab Model 2D và chế độ xem hiện tại. */
export function rebuildToolDocks() {
  const catalog = getAllCatalogModels(getAllConstructionLibraryItems());

  // 1. Dock Cửa
  const doorDock = $('door-dock');
  if (doorDock) {
    doorDock.innerHTML = '';
    const doorCat = document.createElement('div');
    doorCat.className = 'furniture-cat';
    const heading = document.createElement('h3');
    heading.textContent = 'Danh mục Cửa';
    doorCat.append(heading);

    const doorModels = catalog.filter(
      (m) => m.group === 'door' && isModelVisibleInView(m.key, state.viewMode, 'door')
    );
    for (const model of doorModels) {
      const btn = createButton(doorCat, model.label, () => selectDockModel(model.key), `mode-${model.key}`);
      btn.classList.toggle('active', state.mode === model.key);
    }
    doorDock.append(doorCat);
  }

  // 2. Dock Nội thất (3 phòng)
  const furnitureDock = $('furniture-dock');
  if (furnitureDock) {
    furnitureDock.innerHTML = '';
    for (const category of FURNITURE_CATEGORIES) {
      const catModels = catalog.filter(
        (m) => m.group === category.id && isModelVisibleInView(m.key, state.viewMode, category.id)
      );
      if (!catModels.length) continue;

      const col = document.createElement('div');
      col.className = 'furniture-cat';
      const heading = document.createElement('h3');
      heading.textContent = category.label;
      col.append(heading);

      const parents = catModels.filter((m) => !m.parentKey);
      for (const model of parents) {
        const btn = createButton(col, model.label, () => selectDockModel(model.key), `mode-${model.key}`);
        btn.classList.toggle('active', state.mode === model.key);
        const variants = catModels.filter((m) => m.parentKey === model.key);
        if (variants.length) {
          const vWrap = document.createElement('div');
          vWrap.className = 'furniture-variant-group';
          for (const v of variants) {
            const vBtn = createButton(vWrap, v.label, () => selectDockModel(v.key), `mode-${v.key}`);
            vBtn.classList.toggle('active', state.mode === v.key);
          }
          col.append(vWrap);
        }
      }
      furnitureDock.append(col);
    }
  }

  // 3. Dock Xây dựng
  refreshConstructionDockSelection();
  syncWallViewBar();
}

/** Chuyển đổi giữa chế độ Mặt bằng (`plan`), Tường (`wall`), `3d` và `top`. */
export function setViewMode(nextViewMode) {
  state.viewMode = nextViewMode;
  if (nextViewMode !== 'plan') {
    state.dimEditMode = false;
    state.dimEditWall = -1;
  }
  // Rời 3D / Top View: bỏ khung khối tường đang vẽ, công cụ khối về Orbit
  if (nextViewMode !== '3d' && nextViewMode !== 'top' && (state.view3d?.tool === 'bump' || state.view3d?.tool === 'recess')) {
    state.view3d.tool = 'orbit';
  }
  if (nextViewMode === 'top') {
    state.view3d = { ...state.view3d, yaw: 0, pitch: 0 };
  } else if (nextViewMode === '3d' && (state.view3d?.pitch ?? 0) === 0) {
    state.view3d = { ...state.view3d, ...VIEW3D_DEFAULT };
  }
  state.blockDraft = null;
  state.selected = -1;
  state.start = undefined;
  state.lockedDir = null;
  state.moveDrag = null;

  if (nextViewMode === 'plan' || nextViewMode === '3d' || nextViewMode === 'top') {
    state.activeWallIndex = -1;
    state.activeWallView = null;
    state.hoveredWallFace = null;
  } else {
    state.standingPoint = state.standingPoint || getDefaultStandingPoint(state.items);
    if (state.activeWallIndex >= 0 && state.items[state.activeWallIndex]?.type !== 'wall') {
      state.activeWallIndex = -1;
      state.activeWallView = null;
    }
  }

  rebuildToolDocks();
  setMode('select');
  fitToView();
}

/** Chuyển sang chế độ thao tác mới và cập nhật trạng thái thanh công cụ + dock cạnh phải. */
export function setMode(nextMode, { pickedFromDock = false } = {}) {
  state.dimInputMode = false;
  if (state.mode !== nextMode) {
    state.sizeFieldCleared = false;
    state.freehandMode = false;
    state.wallEraserMode = false;
    state.freeStroke = null;
    state.dimEditMode = false;
    state.dimEditWall = -1;
    state.start = undefined;
    state.lockedDir = null;
    state.hasTypedSize = false;
    state.moveDrag = null;
  }
  state.mode = nextMode;
  syncTouchTab();
  syncWallCopyControls();
  state.hover = undefined;

  const cfg =
    ['select', 'move', 'pan', 'rotate', 'wall', 'column'].includes(nextMode)
      ? null
      : getModelConfig(nextMode);
  const dockType = cfg ? getDockForGroup(cfg.group) : null;

  if (dockType === 'door') lastDoorMode = nextMode;
  if (dockType === 'furniture') lastFurnitureMode = nextMode;
  if (dockType === 'construction') lastConstructionMode = nextMode;

  if (state.viewMode === '3d' && !['select', 'move', 'pan', 'rotate'].includes(nextMode)) {
    if (state.view3d?.tool === 'bump' || state.view3d?.tool === 'recess') {
      state.view3d.tool = 'orbit';
      resetBlockDraft();
      syncView3dControls();
    }
    $('plan').style.cursor = 'crosshair';
  } else {
    $('plan').style.cursor = state.viewMode === '3d' ? 'grab' : getCursorForMode(nextMode);
  }

  for (const key of ['select', 'move', 'pan', 'wall', 'stairs']) {
    const btn = $(`mode-${key}`);
    if (!btn) continue;
    const active = key === nextMode || (key === 'stairs' && nextMode === 'column');
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  const doorBtn = $('menu-door-btn');
  if (doorBtn) {
    const isDoor = dockType === 'door';
    doorBtn.classList.toggle('active', isDoor);
    const doorTitle = isDoor ? `Cửa: ${getModeDisplayName(nextMode)}` : 'Cửa';
    doorBtn.title = doorTitle;
    doorBtn.setAttribute('aria-label', doorTitle);
  }

  const furnBtn = $('menu-furniture-btn');
  if (furnBtn) {
    const isFurn = dockType === 'furniture';
    furnBtn.classList.toggle('active', isFurn);
    const furnTitle = isFurn ? `Nội thất: ${getModeDisplayName(nextMode)}` : 'Nội thất';
    furnBtn.title = furnTitle;
    furnBtn.setAttribute('aria-label', furnTitle);
  }

  const conBtn = $('menu-construction-btn');
  if (conBtn) {
    const isCon = dockType === 'construction';
    conBtn.classList.toggle('active', isCon);
    const conTitle = isCon ? `Xây dựng: ${getModeDisplayName(nextMode)}` : 'Xây dựng';
    conBtn.title = conTitle;
    conBtn.setAttribute('aria-label', conTitle);
  }

  rebuildToolDocks();
  syncDockPanels(nextMode, pickedFromDock);
  syncWallViewBar();
  syncDimsToggle();
  syncSizeInputForMode(nextMode);
  setNotice(getModeHint(nextMode));
  draw();
}

/** Xoay đối tượng đang chọn 90° theo chiều kim đồng hồ quanh tâm. */
function canRotateSelection() {
  const item = state.items[state.selected];
  return Boolean(item && !['wall', 'dimension', 'column', 'wall_block'].includes(item.type) &&
    !(state.viewMode === 'wall' && item.type === 'window'));
}

function syncTouchTab() {
  const touch = isTouchUI();
  const selected = state.items[state.selected];
  const isPlanLike = state.viewMode === 'plan' || state.viewMode === 'top';
  const hideForWallSubmode = state.mode === 'wall' && state.viewMode === 'plan' && (state.freehandMode || state.wallEraserMode);
  const canUseTab = !hideForWallSubmode && (
    state.dimEditMode ||
    (['wall', 'door', 'stairs', 'column'].includes(state.mode) && isPlanLike) ||
    (state.mode === 'select' && selected?.type === 'wall' && isPlanLike) ||
    (['select', 'move'].includes(state.mode) && canRotateSelection())
  );
  $('touch-tab').hidden = !touch || !canUseTab;
  $('sheet').classList.toggle('touch-ui', touch);
  $('distance').tabIndex = touch ? 0 : -1;
  const pan = $('mode-pan');
  if (pan) pan.hidden = !touch;
}

export function rotateSelectedClockwise() {
  const index = state.selected;
  const item = state.items[index];
  if (!canRotateSelection() || item?.type === 'window') return false;
  if (item.type === 'door') {
    const next = { ...item, doorHingeRight: !item.doorHingeRight };
    if (item.doorHingeRight) {
      const angle = item.angle ?? 0;
      const radians = angle * Math.PI / 180;
      const [width] = getItemSize(item);
      next.x += Math.cos(radians) * width;
      next.y += Math.sin(radians) * width;
      next.angle = (angle + 180) % 360;
    }
    commitChange(state.items.map((entry, i) => i === index ? next : entry), { keepSelected: true });
    setNotice('Đã đổi bản lề hoặc hướng mở cửa.');
    return true;
  }
  const pivot = getSymbolRotatePivots(item)[4] ?? [item.x, item.y];
  const rotated = rotateItemAroundPivot({ ...item, angle: item.angle ?? 0 }, pivot, 90);

  const updated = state.items.map((entry, i) => (i === index ? rotated : entry));
  commitChange(updated, { keepSelected: true });
  const name = (MODES[item.type] || item.label || 'đối tượng').toLowerCase();
  setNotice(`Đã xoay ${name} 90° theo chiều kim đồng hồ.`);
  return true;
}

/** Xóa đối tượng đang được chọn. */
export function removeSelected() {
  // Chế độ Sửa dim: nút / phím Xóa dùng để xóa dim đang chọn
  if (state.dimEditMode) {
    openDimDeleteDialog();
    return;
  }
  if (state.selected < 0) return;
  commitChange(state.items.filter((_, i) => i !== state.selected));
}

function syncWallCopyControls() {
  const btn = $('wall-copy-cluster-btn');
  if (!btn) return;
  btn.hidden = state.viewMode === 'wall';
  const canCopy =
    state.viewMode !== 'wall' &&
    state.selected >= 0 &&
    state.items[state.selected]?.type === 'wall';
  btn.disabled = !canCopy;
}

function duplicateSelectedWallCluster() {
  if (state.selected < 0 || state.items[state.selected]?.type !== 'wall') {
    setNotice('Hãy chọn 1 đoạn tường bất kỳ trước khi copy cụm.');
    return;
  }
  const res = duplicateWallClusterDownward(
    state.items,
    state.selected,
    2.0,
    state.settings.wallThickness
  );
  if (!res) return;
  commitChange(res.items, { keepSelected: false });
  state.selected = res.newSelectedIndex;
  syncToolbarButtons();
  setNotice(
    `Đã copy ${res.copiedCount} đối tượng và dán xuống dưới ${formatLength(res.offsetY, state.settings)} (tổng ${formatLength(res.totalHeight, state.settings)} + 2000mm).`
  );
  draw();
}

function syncToolbarButtons() {
  const is3d = state.viewMode === '3d';
  $('undo').disabled = !canUndo();
  $('redo').disabled = !canRedo();
  $('delete').disabled = state.dimEditMode ? state.dimEditWall < 0 : state.selected < 0;
  syncWallViewBar();
  syncWallCopyControls();
  if (!is3d && state.mode === 'move') {
    syncSizeInputForMode('move');
  }
}

function activateDockButton(dockType, lastMode, fallback) {
  const visible = getVisibleModelsForDock(dockType);
  if (!visible.length) {
    setNotice('Không có model nào khả dụng ở chế độ hiện tại.');
    return;
  }
  if (visible.length === 1) {
    setMode(visible[0].key);
    return;
  }
  const target = visible.some((m) => m.key === lastMode) ? lastMode : visible[0]?.key || fallback;
  if (isTouchUI()) {
    setMode('select');
    syncDockPanels(target);
    return;
  }
  setMode(target);
}

const RAIL_GAP = 8;

/**
 * Bố trí hai cột nút nổi trong khung vẽ:
 * - Trái: cột Chọn / Di chuyển / Xoay (hoặc điều hướng 3D) căn giữa chiều cao; nếu bảng mũi tên khóa hướng
 *   (góc dưới trái) cao tới mức chạm vào thì dồn cột lên ngay phía trên bảng.
 * - Phải: khi bàn phím số hiện (góc dưới phải), cột nút model xoay ngang thành thanh nằm ngay trên bàn phím;
 *   khi không vẽ thì về cột dọc căn giữa chiều cao.
 */
function layoutSideRails() {
  // Kiểu bố cục theo kích thước khung vẽ (không theo loại máy): hẹp = điện thoại dọc (bàn phím số thành thanh
  // dưới đáy), thấp = điện thoại ngang (bàn phím số gọn bên phải, cột trái xếp thành 2 cột)
  const sheet = $('sheet');
  const keypadEl = $('draw-keypad-panel');
  if (!sheet) return;
  const landscape = window.matchMedia('(orientation: landscape)').matches;
  const compact = isTouchUI() || window.matchMedia('(max-width: 640px), (max-height: 620px)').matches;
  const narrow = compact && !landscape;
  const short = compact && landscape;
  document.body.classList.toggle('layout-portrait', narrow);
  document.body.classList.toggle('layout-landscape', short);
  if (sheet) {
    sheet.classList.toggle('is-narrow', narrow);
    sheet.classList.toggle('is-short', short);
    const kpOpen = Boolean(isTouchUI() && keypadEl && !keypadEl.hidden);
    sheet.classList.toggle('has-keypad', kpOpen);
    sheet.style.setProperty('--kp-h', kpOpen && narrow ? `${keypadEl.offsetHeight}px` : '0px');
  }

  // Điện thoại (dọc / ngang): CSS tự đặt chỗ từng cụm nút, bỏ căn lề bằng JS
  if (narrow || short) {
    document.querySelector('.left-rail')?.classList.remove('rail-wrap');
    for (const id of ['edit-tools', 'view3d-controls', 'model-tools', 'block-tools']) {
      const el = $(id);
      if (!el) continue;
      el.style.marginTop = '';
      el.classList.remove('horizontal');
    }
    for (const id of ['view-tools', 'edit-tools', 'view3d-controls', 'model-tools', 'block-tools']) {
      const horizontal = narrow || ['view-tools', 'model-tools', 'block-tools'].includes(id);
      const group = $(id);
      if (!group?.classList.contains('user-docked')) group?.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical');
    }
    return;
  }
  for (const id of ['view-tools', 'edit-tools', 'view3d-controls']) {
    const group = $(id);
    if (!group?.classList.contains('user-docked')) group?.setAttribute('aria-orientation', 'vertical');
  }

  const leftRail = document.querySelector('.left-rail');
  // Cột trái không đủ chỗ (VD điện thoại dọc nhỏ khi bàn phím số hiện): tự xếp thành 2 cột
  let crowded = short;
  if (leftRail && !short) {
    const gapsH = [...leftRail.children].filter((c) => c.offsetHeight && getComputedStyle(c).position !== 'absolute').reduce((sum, c) => sum + c.offsetHeight + RAIL_GAP, 0);
    crowded = gapsH > leftRail.clientHeight + RAIL_GAP;
  }
  leftRail?.classList.toggle('rail-wrap', crowded);
  if (leftRail && crowded) {
    // Thấp: cột trái tự xếp (CSS flex-wrap), bỏ căn giữa bằng margin
    for (const id of ['edit-tools', 'view3d-controls']) if ($(id)) $(id).style.marginTop = '';
  } else if (leftRail) {
    const railH = leftRail.clientHeight;
    const viewH = $('view-tools')?.offsetHeight || 0;
    const dirs = $('draw-directions-panel');
    // Bảng khóa hướng tách khỏi cột (điện thoại dọc: thanh ngang giữa đáy) thì không chiếm chỗ trong cột
    const dirsH = dirs && !dirs.hidden && getComputedStyle(dirs).position !== 'absolute' ? dirs.offsetHeight : 0;
    for (const id of ['edit-tools', 'view3d-controls']) {
      const el = $(id);
      if (!el || !el.offsetHeight) continue;
      const h = el.offsetHeight;
      let top = (railH - h) / 2;
      if (dirsH) top = Math.min(top, railH - dirsH - RAIL_GAP - h);
      top = Math.max(top, viewH + RAIL_GAP);
      el.style.marginTop = `${Math.round(top - viewH - RAIL_GAP)}px`;
    }
  }

  const rightRail = document.querySelector('.right-rail');
  // Cột phải: nút model (2D) hoặc nút vẽ khối tường (3D) — cột nào đang hiện
  const modelTools = ['model-tools', 'block-tools'].map($).find((el) => el && el.offsetHeight && !el.hidden);
  if (rightRail && modelTools) {
    const keypad = $('draw-keypad-panel');
    // Điện thoại (hẹp / thấp): cột nút model giữ dọc, bàn phím số nằm riêng (thanh đáy / bên cạnh)
    const horizontal = Boolean(isTouchUI() && keypad && !keypad.hidden) && !narrow && !short;
    modelTools.classList.toggle('horizontal', horizontal);
    if (!modelTools.classList.contains('user-docked')) {
      modelTools.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical');
    }
    if (horizontal || short) {
      modelTools.style.marginTop = '';
    } else {
      const minimap = $('elevation-minimap');
      const above = minimap && !minimap.hidden ? minimap.offsetHeight + RAIL_GAP : 0;
      const top = Math.max(above, (rightRail.clientHeight - modelTools.offsetHeight) / 2);
      modelTools.style.marginTop = `${Math.round(top - above)}px`;
    }
  }
}

/** Theo dõi bảng hiện / ẩn và khung đổi kích thước để bố trí lại hai cột nút. */
function watchSideRails() {
  const sheet = $('sheet');
  if (!sheet) return;
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      layoutSideRails();
    });
  };
  new MutationObserver(schedule).observe(sheet, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(schedule).observe(sheet);
  window.addEventListener('resize', schedule);
  onTouchUI(schedule);
  onSync(schedule);
  schedule();
}

/** Khởi tạo thanh công cụ 2 phần, nút chuyển Mặt bằng/Tường và các dock cạnh phải. */
export function initToolbar() {
  // Cột trái, trên cùng: nút 3D / 2D, tiếp theo là chế độ Mặt bằng / Tường (xếp dọc)
  const viewGroup = $('view-tools');
  createIconButton(
    viewGroup,
    TOOL_ICONS.view3d,
    'Chuyển 2D / 3D / Top View',
    () =>
      setViewMode(
        state.viewMode === 'plan'
          ? '3d'
          : state.viewMode === '3d'
            ? 'top'
            : state.viewMode === 'top'
              ? 'plan'
              : '3d'
      ),
    'view-3d-btn'
  );
  createIconButton(
    viewGroup,
    TOOL_ICONS.viewPlan,
    'Chế độ: Mặt bằng / Tường',
    () => setViewMode(state.viewMode === 'wall' ? 'plan' : 'wall'),
    'view-mode-btn'
  );

  // Cột trái (2D): Chọn / Di chuyển / Xoay — xếp dọc như cột điều hướng 3D
  const editGroup = $('edit-tools');
  createIconButton(editGroup, TOOL_ICONS.select, 'Chọn', () => setMode('select'), 'mode-select');
  createIconButton(editGroup, TOOL_ICONS.move, 'Di chuyển', () => setMode('move'), 'mode-move');
  createIconButton(editGroup, TOOL_ICONS.pan, 'Dời khung nhìn (Pan)', () => setMode('pan'), 'mode-pan');

  // Dòng dưới cùng bên trái: Xóa / Hoàn tác / Làm lại
  const historyGroup = $('history-tools');
  createIconButton(historyGroup, TOOL_ICONS.dims, 'Bật / tắt dim (2D & 3D)', toggleDims, 'toggle-dims');
  createIconButton(historyGroup, TOOL_ICONS.dimEdit, 'Sửa kích thước dim', toggleDimInput, 'dim-input');
  createIconButton(
    historyGroup,
    TOOL_ICONS.dimFlip,
    'Đảo hướng dim: chọn dim rồi nhấn Tab, hoặc kéo chân dim',
    toggleDimEdit,
    'dim-edit'
  );
  createIconButton(historyGroup, TOOL_ICONS.undo, 'Hoàn tác', undo, 'undo');
  createIconButton(historyGroup, TOOL_ICONS.redo, 'Làm lại', redo, 'redo');
  createIconButton(historyGroup, TOOL_ICONS.delete, 'Xóa', removeSelected, 'delete');

  // Cột phải: nút model (Tường, Cửa, Cầu thang, Nội thất, Xây dựng) xếp dọc
  const drawGroup = $('model-tools');
  createIconButton(drawGroup, TOOL_ICONS.wall, 'Tường', () => setMode('wall'), 'mode-wall');
  createIconButton(
    drawGroup,
    TOOL_ICONS.door,
    'Cửa',
    () => activateDockButton('door', lastDoorMode, 'door'),
    'menu-door-btn'
  );
  createIconButton(drawGroup, TOOL_ICONS.stairs, 'Cầu thang', () => setMode('stairs'), 'mode-stairs');
  createIconButton(
    drawGroup,
    TOOL_ICONS.furniture,
    'Nội thất',
    () => activateDockButton('furniture', lastFurnitureMode, 'table'),
    'menu-furniture-btn'
  );
  createIconButton(
    drawGroup,
    TOOL_ICONS.construction,
    'Xây dựng',
    () => activateDockButton('construction', lastConstructionMode, getFirstConstructionMode()),
    'menu-construction-btn'
  );
  createIconButton(
    drawGroup,
    TOOL_ICONS.copyCluster,
    'Copy cụm tường & model liên quan (+2000mm)',
    duplicateSelectedWallCluster,
    'wall-copy-cluster-btn'
  );


  initConstructionDock(selectDockModel);
  rebuildToolDocks();

  // Nút Tab cho cảm ứng: phát phím Tab như bàn phím
  const touchTab = $('touch-tab');
  syncTouchTab();
  onTouchUI(syncTouchTab);
  onSync(syncTouchTab);
  onTouchUI(() => {
    if (state.mode === 'wall') syncSizeInputForMode(state.mode);
  });
  $('toggle-freehand').onclick = () => {
    toggleFreehandWall();
    syncTouchTab();
  };
  const wallEraserBtn = $('wall-eraser-btn');
  const wallFlipAllBtn = $('wall-flip-align-all');
  const wallAutoSnapBtn = $('wall-auto-snap');
  const orthoLockBtn = $('freehand-ortho-lock');
  if (wallEraserBtn) {
    wallEraserBtn.onclick = () => {
      toggleWallEraser();
      syncTouchTab();
    };
  }
  if (wallFlipAllBtn) wallFlipAllBtn.onclick = flipAllWallsAlign;
  if (wallAutoSnapBtn) wallAutoSnapBtn.onclick = toggleWallAutoSnap;
  if (orthoLockBtn) orthoLockBtn.onclick = toggleFreehandOrthoLock;
  if (touchTab) {
    touchTab.onclick = () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
    };
  }

  $('dim-offset-minus').onclick = () => stepDimOffset(-1);
  $('dim-offset-plus').onclick = () => stepDimOffset(1);

  $('dim-del-one').onclick = () => applyDimDelete('one');
  $('dim-del-all').onclick = () => applyDimDelete('all');
  $('dim-del-reset').onclick = () => applyDimDelete('reset');
  $('dim-del-cancel').onclick = closeDimDeleteDialog;

  $('view3d-orbit').onclick = () => setView3dTool('orbit');
  $('view3d-pan').onclick = () => setView3dTool('pan');
  $('view3d-bump').onclick = () => setView3dTool('bump');
  $('view3d-recess').onclick = () => setView3dTool('recess');
  $('view3d-reset').onclick = resetView3d;
  $('view3d-hide-models').onclick = () => setView3dHideMode('models');
  $('view3d-hide-none').onclick = () => setView3dHideMode('none');


  $('wall-move-keep-length').onclick = () => {
    state.wallMoveMode = 'keep_length';
    syncWallMoveControls();
    setNotice('Di chuyển tường: giữ nguyên kích thước tường cũ, góc nối tự điều chỉnh.');
  };
  $('wall-move-keep-angle').onclick = () => {
    state.wallMoveMode = 'keep_angle';
    syncWallMoveControls();
    setNotice('Di chuyển tường: giữ nguyên góc tường nối, chiều dài tường tự co kéo.');
  };

  const pickBtn = $('pick-another-wall');
  if (pickBtn) {
    pickBtn.onclick = () => {
      state.activeWallIndex = -1;
      state.activeWallView = null;
      state.hoveredWallFace = null;
      state.selected = -1;
      setMode('select');
      fitToView();
    };
  }
  const backBtn = $('back-to-plan');
  if (backBtn) backBtn.onclick = () => setViewMode('plan');

  // Tab "Layer" ở góc dưới bên phải: bật / tắt bảng phụ Layer (kiểu tab khay của SketchUp)
  const setLayerPanelOpen = (open) => {
    const panel = $('layer-panel');
    const tab = $('layer-tab');
    if (!panel) return;
    panel.hidden = !open;
    if (tab) {
      tab.classList.toggle('active', open);
      tab.setAttribute('aria-expanded', String(open));
    }
    if (open) renderLayerPanel();
  };
  const layerTab = $('layer-tab');
  if (layerTab) layerTab.onclick = () => setLayerPanelOpen($('layer-panel')?.hidden ?? false);
  const layerCloseBtn = $('layer-panel-close');
  if (layerCloseBtn) layerCloseBtn.onclick = () => setLayerPanelOpen(false);
  const moveGroupToggle = $('move-group-toggle');
  if (moveGroupToggle) {
    moveGroupToggle.checked = state.moveGroupMode;
    moveGroupToggle.onchange = () => {
      state.moveGroupMode = moveGroupToggle.checked;
      setNotice(
        state.moveGroupMode
          ? 'Đã bật di chuyển cả Group theo Layer.'
          : 'Đã chuyển về di chuyển từng đối tượng riêng.'
      );
    };
  }

  watchSideRails();

  onModelCatalogChange(() => {
    rebuildToolDocks();
    renderLayerPanel();
  });
  syncDimsToggle();
  onSync(() => {
    syncToolbarButtons();
    syncDimsToggle();
    if (!$('layer-panel')?.hidden) renderLayerPanel();
  });
}
