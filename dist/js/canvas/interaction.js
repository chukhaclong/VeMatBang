/**
 * Xử lý tương tác chuột/chạm trực tiếp trên vùng vẽ Canvas:
 * - Chuột giữa hoặc chạm 2 ngón tay: trượt khung nhìn (pan).
 * - Chế độ Di chuyển (`move`): kéo thả đối tượng trên bản vẽ.
 * - Chế độ Xoay (`rotate`): chọn đối tượng & bấm chọn 1 trong 5 điểm xoay (4 góc, 1 tâm).
 * - Chế độ Vẽ: chạm điểm đầu / điểm tiếp theo cho tường và các model.
 */

import { MODES, SYMBOLS } from '../core/config.js';
import { $ } from '../core/dom.js';
import {
  clampElevationPlacement,
  clampMoveAgainstWalls,
  directionToAngle,
  findElevationSelectedIndex,
  findNearestWallFace,
  findSelectedIndex,
  findColumnAt,
  findWallFaceForDirection,
  findModelSnapTarget,
  getModelScaleHandles,
  getCardinalDirectionLetter,
  getWallLayersForDirection,
  getDefaultStandingPoint,
  getDirectionVector,
  getDoorSwingMode,
  getElevationItemBox,
  getItemSize,
  getMiteredWalls,
  connectFreehandWall,
  setWallSegmentByDim,
  setFreeDimValue,
  findDimSnapPoint,
  getWallDimTrimRange,
  setWallLengthByDim,
  recognizeFreehandWall,
  eraseWallSegmentAt,
  getWallBodyRange,
  getOutwardWallSign,
  getWallDimSides,
  getPreviewSize,
  getWallOpenings,
  makeWallBlock,
  getRotateStep,
  getSymbolRotatePivots,
  isWallFaceVisibleFromStanding,
  moveWallWithConnected,
  snapPoint,
  projectElevationScene,
  projectPointOnRay,
  snapDoorToWall,
  snapItemToWallFaces,
  snapMovedModelToObjects,
  snapWallTranslation,
  snapWindowToWall,
} from '../core/geometry.js';
import { commitChange } from '../core/history.js';
import { getItemLayer, getModelConfig, isCustomModelKey, isLayerVisible } from '../core/modelCatalog.js';
import { setCoords, setNotice, state, sync } from '../core/state.js';
import { formatLength, formatNumber, unitToMeters } from '../core/units.js';
import { getConstructionItemMeta, isConstructionMode } from '../features/constructionLibrary.js';
import { resetView3d, syncWallViewBar } from '../features/toolbar.js';
import { isTouchUI } from '../core/touch.js';
import { handleBlockPointerDown, handleBlockPointerMove, isBlockTool } from '../features/wallBlock.js';
import { addWall, syncDirectionButtons } from '../features/wallBuilder.js';
import { draw } from './renderer.js';
import { VIEW3D_LIMITS, findDimHit3D, getWallMount3D, pickItem3D, screenToGround3D } from './view3d.js';
import { fitToView, screenToWorld, zoomBy } from './viewport.js';

const activePointers = new Map();
let lastPinchMid = null;
let activeDimEdit = null;

function hideDimEditPopover() {
  activeDimEdit = null;
  const popover = $('dim-edit-popover');
  if (popover) popover.hidden = true;
}

function findElevationDimHitbox(clientX, clientY) {
  if (state.viewMode !== 'wall' || !state.activeWallView || !state.elevationDimHitboxes?.length) {
    return null;
  }
  const [px, py] = screenToWorld(clientX, clientY, false);
  const scale = state.viewport?.scale || 64;
  const tolX = 28 / scale;
  const tolY = 14 / scale;
  return (
    state.elevationDimHitboxes.find(
      (hb) => Math.abs(px - hb.x) <= tolX && Math.abs(py - hb.y) <= tolY
    ) || null
  );
}

function syncDimLockToggleBtn(locked) {
  const btn = $('dim-lock-toggle');
  if (!btn) return;
  btn.classList.toggle('active', Boolean(locked));
  btn.setAttribute('aria-pressed', String(Boolean(locked)));
  btn.title = locked
    ? 'Đang KHOÁ sau khi sửa (bấm để bỏ khoá)'
    : 'Không khoá sau khi sửa (bấm để khoá)';
  btn.innerHTML = locked
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/></svg>';
}

function computeSafeDimRect(sheet) {
  const rect = sheet.getBoundingClientRect();
  let safeTop = 14;
  let safeBottom = rect.height - 14;
  let safeLeft = 14;
  let safeRight = rect.width - 14;

  // Tránh các thanh công cụ / cụm nút đang hiển thị trên màn hình
  const obstacleIds = [
    'view-tools',
    'edit-tools',
    'view3d-controls',
    'model-tools',
    'block-tools',
    'wall-quick-controls',
    'dim-offset-controls',
    'wall-move-controls',
    'draw-keypad-panel',
    'draw-directions-panel',
    'elevation-minimap',
    'layer-panel',
    'touch-tab',
  ];
  for (const id of obstacleIds) {
    const el = $(id);
    if (!el || el.hidden || !el.offsetWidth || !el.offsetHeight) continue;
    const r = el.getBoundingClientRect();
    const relTop = r.top - rect.top;
    const relBottom = r.bottom - rect.top;
    const relLeft = r.left - rect.left;
    const relRight = r.right - rect.left;
    if (relBottom <= 0 || relTop >= rect.height) continue;

    // Nút nằm ở nửa trên -> đẩy safeTop xuống dưới nút
    if (relTop < rect.height * 0.35 && relBottom < rect.height * 0.55) {
      safeTop = Math.max(safeTop, relBottom + 10);
    } else if (relTop > rect.height * 0.55) {
      // Bàn phím số / nút nằm nửa dưới -> đẩy safeBottom lên trên
      safeBottom = Math.min(safeBottom, relTop - 10);
    } else if (relRight < rect.width * 0.32) {
      safeLeft = Math.max(safeLeft, relRight + 10);
    } else if (relLeft > rect.width * 0.68) {
      safeRight = Math.min(safeRight, relLeft - 10);
    }
  }

  // Tránh bàn phím ảo trên điện thoại (visualViewport)
  const vv = window.visualViewport;
  if (vv) {
    const vvBottom = vv.offsetTop + vv.height;
    const kbOverlap = rect.bottom - vvBottom;
    if (kbOverlap > 40) {
      safeBottom = Math.min(safeBottom, rect.height - kbOverlap - 12);
    } else if (sheet.classList.contains('touch-ui') || window.matchMedia?.('(pointer: coarse)')?.matches) {
      // Dự phòng trước khi bàn phím ảo trượt xong trên điện thoại
      safeBottom = Math.min(safeBottom, Math.round(rect.height * 0.56));
    }
  }

  if (safeBottom - safeTop < 96) {
    safeTop = Math.min(safeTop, Math.max(12, safeBottom - 96));
  }
  if (safeRight - safeLeft < 210) {
    safeLeft = 12;
    safeRight = Math.max(222, rect.width - 12);
  }
  return { safeLeft, safeTop, safeRight, safeBottom, rect };
}

function positionDimPopoverInSafeZone(hitbox, clientX, clientY) {
  const popover = $('dim-edit-popover');
  const sheet = $('sheet');
  if (!popover || !sheet) return;
  const { safeLeft, safeTop, safeRight, safeBottom, rect } = computeSafeDimRect(sheet);
  const popW = Math.max(196, popover.offsetWidth || 196);
  const popH = Math.max(42, popover.offsetHeight || 42);

  let anchorX = Number.isFinite(clientX) ? clientX - rect.left : (safeLeft + safeRight) / 2;
  let anchorY = Number.isFinite(clientY) ? clientY - rect.top : (safeTop + safeBottom) / 2;

  // Nếu là dim 2D (có worldPoint): tự pan khung nhìn đưa dim vào đúng tâm vùng nhìn rõ
  if (hitbox?.planWall && Array.isArray(hitbox.worldPoint) && (state.viewMode === 'plan' || state.viewMode === 'top')) {
    const [wx, wy] = hitbox.worldPoint;
    const scale = state.viewport.scale;
    const targetX = (safeLeft + safeRight) / 2;
    // Đặt dim ở khoảng 38% chiều cao vùng an toàn để ô nhập nằm gọn ngay bên dưới mà không che dim
    const targetY = safeTop + Math.min((safeBottom - safeTop) * 0.4, Math.max(28, safeBottom - safeTop - popH - 36));
    const curX = state.viewport.origin[0] + wx * scale;
    const curY = state.viewport.origin[1] + wy * scale;
    state.viewport.origin[0] += targetX - curX;
    state.viewport.origin[1] += targetY - curY;
    anchorX = targetX;
    anchorY = targetY;
    draw();
  }

  const left = Math.max(safeLeft, Math.min(safeRight - popW, anchorX - popW / 2));
  let top = anchorY + 26;
  if (top + popH > safeBottom) {
    top = Math.max(safeTop, anchorY - popH - 22);
  }
  top = Math.max(safeTop, Math.min(safeBottom - popH, top));
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

if (typeof window !== 'undefined' && window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => {
    if (activeDimEdit) {
      positionDimPopoverInSafeZone(activeDimEdit);
    }
  });
}

function openDimEditPopover(hitbox, clientX, clientY) {
  const popover = $('dim-edit-popover');
  const input = $('dim-edit-input');
  const sheet = $('sheet');
  if (!popover || !input || !sheet) return;

  activeDimEdit = hitbox;
  const lockBtn = $('dim-lock-toggle');
  if (lockBtn) {
    lockBtn.hidden = !hitbox.planWall;
    // Mặc định bật khoá sau khi sửa để các lần sửa dim khác không làm lệch kích thước này
    syncDimLockToggleBtn(true);
  }
  popover.hidden = false;
  positionDimPopoverInSafeZone(hitbox, clientX, clientY);

  input.value = formatNumber(hitbox.valueMeters, state.settings);
  input.focus();
  input.select();
}

function beginDrawingAt(point, message) {
  state.start = point;
  state.lockedDir = null;
  state.hasTypedSize = false;
  syncDirectionButtons();
  setNotice(message);
}

function handleWallClick(point) {
  if (!state.start) {
    beginDrawingAt(
      point,
      'Chọn hướng (tuỳ chọn), nhập chiều dài rồi nhấn Enter hoặc chạm điểm tiếp theo.'
    );
    return;
  }

  const end = state.lockedDir
    ? projectPointOnRay(state.start, point, state.lockedDir)
    : point;

  try {
    const placed = addWall(state.start, end);
    state.start = placed.end;
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
  } catch (error) {
    setNotice(error.message);
  }
}

function handleModelClick(point) {
  const conMeta = getConstructionItemMeta(state.mode);
  const isCustom = isCustomModelKey(state.mode);
  const modelCfg = getModelConfig(state.mode, conMeta?.category, conMeta?.label);
  const size = getPreviewSize(state.mode, $('distance')?.value, state.settings.unit) || {
    w: modelCfg.w || 0.6,
    h: state.viewMode === 'wall' ? modelCfg.c || modelCfg.h || 0.6 : modelCfg.h || 0.6,
  };

  // Ở chế độ Mặt đứng tường: đặt 1 lần ngay tại vị trí click, luôn nằm gọn trong tường và không xoay
  if (state.viewMode === 'wall' && state.activeWallView) {
    const wallH = state.settings.wallHeight;
    const scene = projectElevationScene(
      state.items,
      state.activeWallView,
      wallH,
      state.settings.wallThickness
    );
    const placeH =
      state.mode === 'door'
        ? Math.min(2.1, wallH)
        : state.mode === 'window'
          ? Math.min(1.2, wallH * 0.45)
          : size.h;
    const placed = clampElevationPlacement(
      point[0] - size.w / 2,
      point[1] - placeH / 2,
      size.w,
      placeH,
      state.mode,
      scene,
      wallH
    );

    if (state.mode === 'door' || state.mode === 'window') {
      const { origin, u, v } = state.activeWallView;
      const wall = state.items[placed.wallIndex >= 0 ? placed.wallIndex : state.activeWallView.wallIndex];
      const wallMid = wall ? [(wall.x + wall.a) / 2, (wall.y + wall.b) / 2] : origin;
      const depthAlongV = (wallMid[0] - origin[0]) * v[0] + (wallMid[1] - origin[1]) * v[1];
      const planPt = [origin[0] + u[0] * placed.x + v[0] * depthAlongV, origin[1] + u[1] * placed.x + v[1] * depthAlongV];
      const baseOpening = {
        type: state.mode,
        x: planPt[0],
        y: planPt[1],
        angle: 0,
        w: placed.w,
        h: state.mode === 'window' ? state.settings.wallThickness : size.h,
        elevH: placed.h,
        elevY: placed.y - placed.wallTopY,
      };
      const snapped =
        state.mode === 'window'
          ? snapWindowToWall(baseOpening, planPt, state.items, state.settings.wallThickness, 1.5)
          : snapDoorToWall(baseOpening, planPt, state.items, 'inward', state.settings.wallThickness, 1.5);
      commitChange([...state.items, snapped]);
      setNotice(`Đã đặt ${MODES[state.mode].toLowerCase()} lên tường.`);
    } else {
      const wallItem = {
        type: 'wall_item',
        wallIndex: placed.wallIndex >= 0 ? placed.wallIndex : state.activeWallView.wallIndex,
        modelType: conMeta ? 'construction' : state.mode,
        category: conMeta?.category || modelCfg?.group,
        label: conMeta?.label || modelCfg?.label || MODES[state.mode] || 'Model',
        code: conMeta?.code,
        x: placed.x,
        y: placed.y,
        angle: 0,
        w: placed.w,
        h: placed.h,
      };
      commitChange([...state.items, wallItem]);
      setNotice(`Đã đặt ${wallItem.label.toLowerCase()} lên tường.`);
    }

    state.start = undefined;
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
    return;
  }

  // Cửa sổ, Đục tường rỗng & Cửa đi trên mặt bằng: chạm vào tường để đặt ngay (tự nhận góc tường; cửa đi ấn Tab đổi 4 góc mở cánh)
  if (state.mode === 'window' || state.mode === 'opening' || state.mode === 'door') {
    let newItem = {
      type: state.mode,
      x: point[0],
      y: point[1],
      angle: 0,
      w: size.w,
      h: state.mode === 'window' || state.mode === 'opening' ? state.settings.wallThickness : size.h,
    };
    if (state.mode === 'window' || state.mode === 'opening') {
      newItem = snapWindowToWall(newItem, point, state.items, state.settings.wallThickness, 1.5);
    } else {
      const swIdx = state.doorSwingIndex || 0;
      const swing = swIdx >= 2 ? 'outward' : 'inward';
      const hingeRight = swIdx % 2 === 1;
      newItem = snapDoorToWall(newItem, point, state.items, swing, state.settings.wallThickness, 1.5, hingeRight);
    }
    commitChange([...state.items, newItem]);
    const wLabel = formatNumber(newItem.w, state.settings);
    const hLabel = formatLength(newItem.h, state.settings);
    const name = (MODES[state.mode] || 'cửa').toLowerCase();
    setNotice(`Đã đặt ${name} (${wLabel} × ${hLabel}).`);
    state.start = undefined;
    state.lockedDir = null;
    state.hasTypedSize = false;
    syncDirectionButtons();
    return;
  }

  if (!state.start) {
    beginDrawingAt(
      point,
      'Chọn hướng (tuỳ chọn), nhập Dài x Rộng rồi nhấn Enter hoặc chạm để đặt.'
    );
    return;
  }

  const activeDir = state.lockedDir || getDirectionVector(state.start, point);
  const angle = directionToAngle(activeDir);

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
    : isCustom
      ? {
          type: state.mode,
          label: modelCfg.label,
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
  const name = (conMeta?.label || modelCfg?.label || MODES[state.mode] || 'model').toLowerCase();
  setNotice(`Đã đặt ${name} (${wLabel} × ${hLabel}).`);
  state.start = undefined;
  state.lockedDir = null;
  state.hasTypedSize = false;
  syncDirectionButtons();
}

function getSelectionIndexAt(px, py) {
  let idx = -1;
  if (state.viewMode === 'wall' && state.activeWallView) {
    idx = findElevationSelectedIndex(
      state.items,
      state.activeWallView,
      px,
      py,
      state.viewport.scale,
      state.settings.wallHeight,
      state.settings.wallThickness
    );
  } else {
    idx = findSelectedIndex(state.items, px, py, state.viewport.scale, -1);
  }
  if (idx >= 0 && !isLayerVisible(getItemLayer(state.items[idx]))) {
    return -1;
  }
  return idx;
}

function getScaleHandleCursor(item, handle) {
  const baseDeg = ((item.angle || 0) + (handle.axis === 'h' ? 90 : 0)) % 180;
  const deg = (baseDeg + 180) % 180;
  if (deg < 22.5 || deg >= 157.5) return 'ew-resize';
  if (deg < 67.5) return 'nwse-resize';
  if (deg < 112.5) return 'ns-resize';
  return 'nesw-resize';
}

function findScaleHandleAt(clientX, clientY) {
  if (state.viewMode !== 'plan' && state.viewMode !== 'top') return null;
  if (state.mode === 'rotate' || state.selected < 0) return null;
  const selItem = state.items[state.selected];
  if (!selItem) return null;
  const [px, py] = screenToWorld(clientX, clientY, false);
  const tol = 10 / state.viewport.scale;
  const handle = getModelScaleHandles(selItem).find(
    (hd) => Math.hypot(hd.x - px, hd.y - py) <= tol
  );
  return handle ? { item: selItem, handle } : null;
}

function findScaleHandle3DAt(sx, sy) {
  if (state.viewMode !== '3d' || state.selected < 0) return null;
  const selItem = state.items[state.selected];
  if (!selItem) return null;
  const handle = (state.view3dScaleHandles || []).find(
    (hd) => Math.hypot(hd.sx - sx, hd.sy - sy) <= 11
  );
  return handle ? { item: selItem, handle } : null;
}

function applyModelScaleDrag(orig, handleKey, targetPt) {
  const [w0, h0] = getItemSize(orig);
  const rad = ((orig.angle || 0) * Math.PI) / 180;
  const ux = Math.cos(rad), uy = Math.sin(rad);
  const vx = -Math.sin(rad), vy = Math.cos(rad);
  let anchor, ax;
  if (handleKey === 'right') {
    anchor = [orig.x, orig.y];
    ax = [ux, uy];
  } else if (handleKey === 'left') {
    anchor = [orig.x + ux * w0, orig.y + uy * w0];
    ax = [-ux, -uy];
  } else if (handleKey === 'bottom') {
    anchor = [orig.x, orig.y];
    ax = [vx, vy];
  } else {
    anchor = [orig.x + vx * h0, orig.y + vy * h0];
    ax = [-vx, -vy];
  }
  const proj = (targetPt[0] - anchor[0]) * ax[0] + (targetPt[1] - anchor[1]) * ax[1];
  const newSize = Math.max(0.05, Math.round(proj * 1000) / 1000);
  const next = { ...orig };
  if (handleKey === 'right') {
    next.w = newSize;
  } else if (handleKey === 'left') {
    next.x = orig.x + ux * (w0 - newSize);
    next.y = orig.y + uy * (w0 - newSize);
    next.w = newSize;
  } else if (handleKey === 'bottom') {
    next.h = newSize;
  } else {
    next.x = orig.x + vx * (h0 - newSize);
    next.y = orig.y + vy * (h0 - newSize);
    next.h = newSize;
  }
  return next;
}

function handleSelection(event) {
  const [px, py] = screenToWorld(event.clientX, event.clientY, false);
  state.selected = getSelectionIndexAt(px, py);

  setNotice(
    state.selected < 0
      ? 'Chọn một đối tượng để thao tác hoặc xóa.'
      : `Đã chọn ${(MODES[state.items[state.selected].type] || state.items[state.selected].label || 'đối tượng').toLowerCase()}.`
  );
  sync();
}

function handleMoveStart(event) {
  const [px, py] = screenToWorld(event.clientX, event.clientY, false);
  const index = getSelectionIndexAt(px, py);
  state.selected = index;

  if (index < 0) {
    setNotice('Chạm vào đối tượng cần di chuyển rồi kéo đến vị trí mới.');
    sync();
    return;
  }

  const item = state.items[index];
  state.moveDrag = {
    pointerId: event.pointerId,
    index,
    startWorld: [px, py],
    origItem: structuredClone(item),
    origItems: structuredClone(state.items),
    doorSwingMode:
      item.type === 'door'
        ? getDoorSwingMode(item, state.items, state.settings.wallThickness)
        : null,
    hasMoved: false,
  };
  $('plan').setPointerCapture(event.pointerId);
  const name = (MODES[item.type] || item.label || 'đối tượng').toLowerCase();
  setNotice(`Đang di chuyển ${name}...`);
  sync();
}

function handleRotateClick(event) {
  const [px, py] = screenToWorld(event.clientX, event.clientY, false);
  const scale = state.viewport.scale;

  // 1. Kiểm tra nếu người dùng bấm chọn 1 trong 5 điểm xoay của đối tượng đang chọn
  if (state.selected >= 0) {
    const current = state.items[state.selected];
    if (current && getRotateStep(current.type) > 0) {
      const pivots = getSymbolRotatePivots(current);
      const hitThreshold = 12 / scale;
      const pivotIdx = pivots.findIndex(
        ([vx, vy]) => Math.hypot(vx - px, vy - py) <= hitThreshold
      );
      if (pivotIdx >= 0) {
        state.rotatePivotIndex = pivotIdx;
        setNotice(
          pivotIdx === 4
            ? 'Đã chọn điểm xoay: Tâm. Bấm Xoay trái hoặc Xoay phải.'
            : `Đã chọn điểm xoay: Góc ${pivotIdx + 1}. Bấm Xoay trái hoặc Xoay phải.`
        );
        draw();
        return;
      }
    }
  }

  // 2. Chọn đối tượng mới để xoay
  const index = getSelectionIndexAt(px, py);
  state.selected = index;
  state.rotatePivotIndex = 4;

  if (index < 0) {
    setNotice('Chạm vào cửa hoặc đồ nội thất để hiện 5 điểm xoay (4 góc, 1 tâm).');
  } else if (
    state.viewMode === 'wall' &&
    (state.items[index].type === 'door' || state.items[index].type === 'window')
  ) {
    setNotice('Cửa đi / cửa sổ đã khóa xoay ở chế độ mặt đứng.');
  } else if (getRotateStep(state.items[index].type) === 0) {
    setNotice('Tường không hỗ trợ xoay (0°). Hãy chọn cửa hoặc nội thất.');
  } else {
    setNotice('Chọn 1 trong 5 điểm xoay (4 góc hoặc tâm) rồi bấm Xoay trái / Xoay phải.');
  }
  sync();
}

function getTwoFingerMidpoint() {
  const pts = [...activePointers.values()];
  return [(pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2];
}

function getTwoFingerDistance() {
  const pts = [...activePointers.values()];
  if (pts.length < 2) return 0;
  return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
}

let lastPinchDist = 0;

function onPointerDown(event) {
  const canvas = $('plan');
  const canEditDim = state.dimInputMode || !isTouchUI();
  activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (state.dimEditMode && state.viewMode === 'plan' && event.button === 0 && activePointers.size === 1) {
    handleDimEditDown(event, canvas);
    return;
  }

  // Chạm 2 ngón tay để thu phóng (pinch-to-zoom) và trượt khung nhìn (pan) cho cả 2D và 3D
  if (activePointers.size === 2) {
    state.moveDrag = null;
    state.moveDrag3d = null;
    state.drag = undefined;
    state.start = undefined;
    lastPinchMid = getTwoFingerMidpoint();
    lastPinchDist = getTwoFingerDistance();
    return;
  }

  // Chế độ 3D (chỉ xem): chuột trái theo công cụ Orbit / Pan đang chọn (Shift đảo tạm thời),
  // chuột giữa / chuột phải luôn dời khung nhìn. Không cho chỉnh sửa.
  if (state.viewMode === '3d') {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    const rect = canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    let picked = -1;
    if (event.button === 0 && isBlockTool() && event.pointerType !== 'touch') {
      // Công cụ khối lồi / lõm: click chọn điểm đầu / điểm cuối trên mặt tường (không xoay khung nhìn).
      // Trên cảm ứng dùng bút ảo để chọn điểm, ngón tay trên khung vẽ vẫn xoay / dời khung nhìn.
      hideDimEditPopover();
      const dimHitBlock = canEditDim ? findDimHit3D(sx, sy) : null;
      if (dimHitBlock) {
        openDimEditPopover(dimHitBlock, event.clientX, event.clientY);
        event.preventDefault();
        return;
      }
      handleBlockPointerDown(sx, sy);
      event.preventDefault();
      return;
    }
    const isDrawMode3d =
      event.button === 0 &&
      (state.mode === 'wall' ||
        Boolean(SYMBOLS[state.mode] || isConstructionMode(state.mode) || isCustomModelKey(state.mode)));
    if (event.button === 0 && !isDrawMode3d) {
      hideDimEditPopover();
      // Click vào tay nắm scale của model đang chọn trong 3D
      const hitScale3d = findScaleHandle3DAt(sx, sy);
      if (hitScale3d) {
        state.scaleDrag3d = {
          id: event.pointerId,
          index: state.selected,
          handleKey: hitScale3d.handle.key,
          origItem: structuredClone(hitScale3d.item),
          origItems: structuredClone(state.items),
          hasMoved: false,
        };
        canvas.style.cursor = getScaleHandleCursor(hitScale3d.item, hitScale3d.handle);
        canvas.setPointerCapture(event.pointerId);
        setNotice('Kéo để thay đổi kích thước model trong 3D.');
        event.preventDefault();
        draw();
        return;
      }
      // Click vào số dim của model gắn tường đang chọn: mở ô nhập giá trị
      const dimHit = canEditDim ? findDimHit3D(sx, sy) : null;
      if (dimHit) {
        openDimEditPopover(dimHit, event.clientX, event.clientY);
        event.preventDefault();
        return;
      }
      picked = pickItem3D(sx, sy);
      if (picked >= 0) {
        state.selected = picked;
        const item = state.items[picked];
        const name = (MODES[item.type] || item.label || 'model').toLowerCase();
        if (!getWallMount3D(picked)) {
          // Model đặt tự do: kéo để di chuyển trên mặt sàn
          const ground = screenToGround3D(sx, sy);
          if (ground) {
            state.moveDrag3d = {
              id: event.pointerId,
              index: picked,
              startGround: ground,
              origItems: state.items,
              origItem: item,
              hasMoved: false,
            };
            canvas.setPointerCapture(event.pointerId);
            setNotice(`Đã chọn ${name}: kéo để di chuyển trên mặt sàn.`);
            event.preventDefault();
            sync();
            return;
          }
        } else {
          setNotice(`Đã chọn ${name} (gắn tường): click vào số dim để nhập khoảng cách / kích thước mới.`);
        }
        sync();
      }
    }
    let orbit = (state.view3d.tool || 'orbit') === 'orbit';
    if (event.shiftKey) orbit = !orbit;
    if (event.button !== 0) orbit = false;
    state.drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      downX: event.clientX,
      downY: event.clientY,
      orbit3d: orbit,
      clickedEmpty: event.button === 0 && picked < 0,
      placeOnClick3d: isDrawMode3d,
    };
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }

  // Chuột giữa hoặc công cụ Pan để dời khung nhìn.
  if (event.button === 1 || (event.button === 0 && state.mode === 'pan')) {
    state.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }

  if (event.button !== 0) return;

  // Khi đang ở chế độ Tường nhưng chưa mở mặt đứng: dời vị trí đứng hoặc chạm mặt tường hợp lệ để xem mặt đứng
  if (state.viewMode === 'wall' && !state.activeWallView) {
    const [px, py] = screenToWorld(event.clientX, event.clientY, false);
    const scale = state.viewport.scale;
    const standing = state.standingPoint || getDefaultStandingPoint(state.items);

    const face =
      state.hoveredWallFace ||
      findNearestWallFace(state.items, [px, py], scale, state.settings.wallThickness);
    if (face) {
      if (!isWallFaceVisibleFromStanding(face, standing)) {
        setNotice('Hướng từ vị trí đứng tới mặt tường này bị ngược với mũi tên — hãy dời vị trí đứng hoặc chọn mặt đối diện.');
        return;
      }

      state.activeWallIndex = face.wallIndex;
      state.activeWallView = {
        wallIndex: face.wallIndex,
        u: face.u,
        v: face.v,
        origin: [...standing],
        p0: face.p1,
        p1: face.p2,
        face: face.faceIndex,
        standingPoint: [...standing],
      };
      state.hoveredWallFace = null;
      state.selected = -1;
      syncWallViewBar();
      fitToView();
      setNotice('Đang xem mặt đứng tường. Có thể chọn, di chuyển, xoay, xóa hoặc đặt model.');
      return;
    }

    state.standingPoint = [px, py];
    setNotice('Đã đặt vị trí đứng. Di chuột tới mặt tường (hiện màu đỏ) rồi chạm để mở mặt đứng.');
    draw();
    return;
  }

  hideDimEditPopover();
  const dimHit = canEditDim ? findElevationDimHitbox(event.clientX, event.clientY) : null;
  if (dimHit) {
    openDimEditPopover(dimHit, event.clientX, event.clientY);
    return;
  }

  if (event.button === 0) {
    const hitScale = findScaleHandleAt(event.clientX, event.clientY);
    if (hitScale) {
      state.scaleDrag = {
        pointerId: event.pointerId,
        index: state.selected,
        handleKey: hitScale.handle.key,
        origItem: structuredClone(hitScale.item),
        origItems: structuredClone(state.items),
        hasMoved: false,
      };
      canvas.style.cursor = getScaleHandleCursor(hitScale.item, hitScale.handle);
      canvas.setPointerCapture?.(event.pointerId);
      setNotice('Kéo để thay đổi kích thước (bắt điểm vào tường / khung model khác).');
      event.preventDefault();
      draw();
      return;
    }
  }

  if (state.mode === 'move' || state.dimInputMode) {
    if (canEditDim && state.viewMode === 'plan' && event.button === 0) {
      const dimHit = findPlanWallLengthDim(event);
      if (dimHit) {
        openDimEditPopover(dimHit, event.clientX, event.clientY);
        event.preventDefault();
        return;
      }
    }
    if (state.mode === 'move') {
      handleMoveStart(event);
      return;
    }
  }

  if (state.mode === 'rotate') {
    handleRotateClick(event);
    return;
  }

  if (state.mode === 'wall' && state.wallEraserMode && state.viewMode === 'plan' && event.button === 0) {
    const rawPt = screenToWorld(event.clientX, event.clientY, false);
    const erased = eraseWallSegmentAt(
      state.items,
      rawPt,
      state.viewport.scale,
      state.settings.wallThickness
    );
    if (erased) {
      commitChange(erased.items);
      setNotice(
        erased.partial
          ? `Đã tẩy đoạn tường thừa ${formatLength(erased.erasedLength, state.settings)} giữa 2 góc gần nhất.`
          : `Đã tẩy đoạn tường ${formatLength(erased.erasedLength, state.settings)}.`
      );
    } else {
      setNotice('Chạm trực tiếp vào đoạn tường thừa cần tẩy.');
    }
    event.preventDefault();
    draw();
    return;
  }

  if (state.mode === 'wall' && state.freehandMode && state.viewMode === 'plan' && event.button === 0) {
    const rect = canvas.getBoundingClientRect();
    const startPt = screenToWorld(event.clientX, event.clientY, true);
    state.freeStroke = {
      id: event.pointerId,
      start: startPt,
      startSnapped: Boolean(state.wallAutoSnap && state.snappedVertex),
      pts: [screenToWorld(event.clientX, event.clientY, false)],
      pointer: [event.clientX - rect.left, event.clientY - rect.top],
    };
    canvas.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    draw();
    return;
  }

  if (state.mode === 'column' && state.viewMode === 'plan') {
    placeColumnAt(screenToWorld(event.clientX, event.clientY, false));
    draw();
    return;
  }

  const point = screenToWorld(event.clientX, event.clientY, true);
  if (state.mode === 'wall') {
    handleWallClick(point);
  } else if (SYMBOLS[state.mode] || isConstructionMode(state.mode) || isCustomModelKey(state.mode)) {
    handleModelClick(point);
  } else {
    handleSelection(event);
  }

  draw();
}

function onPointerMove(event) {
  if (activePointers.has(event.pointerId)) {
    activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }
  if (state.dimDrag?.id === event.pointerId) {
    moveDimHandle(event);
    return;
  }
  if (state.dimEditMode && state.viewMode === 'plan') {
    const raw = screenToWorld(event.clientX, event.clientY, false);
    state.dimSnap = findDimSnapPoint(state.items, raw, state.viewport.scale, state.settings.wallThickness);
    state.hover = state.dimSnap ? state.dimSnap.p : raw;
    draw();
    return;
  }
  if (state.freeStroke?.id === event.pointerId) {
    const rect = $('plan').getBoundingClientRect();
    state.freeStroke.pointer = [event.clientX - rect.left, event.clientY - rect.top];
    state.freeStroke.pts.push(screenToWorld(event.clientX, event.clientY, false));
    // Điểm cuối bắt vào đỉnh tường gần đó (chỉ khi bật tự động bắt điểm)
    const snapped = screenToWorld(event.clientX, event.clientY, true);
    state.freeStroke.endSnap = state.wallAutoSnap && state.snappedVertex ? snapped : null;
    state.hover = snapped;
    draw();
    return;
  }

  // 2 ngón tay: tách/chụm để thu phóng + cùng di để pan khung nhìn (cả 2D và 3D)
  if (activePointers.size === 2 && lastPinchMid) {
    const mid = getTwoFingerMidpoint();
    const dist = getTwoFingerDistance();
    state.viewport.origin[0] += mid[0] - lastPinchMid[0];
    state.viewport.origin[1] += mid[1] - lastPinchMid[1];
    if (lastPinchDist > 8 && dist > 8) {
      const rect = $('plan').getBoundingClientRect();
      zoomBy(dist / lastPinchDist, mid[0] - rect.left, mid[1] - rect.top);
    }
    lastPinchMid = mid;
    lastPinchDist = dist;
    draw();
    return;
  }

  // Pan bằng chuột giữa hoặc xoay góc nhìn 3D bằng chuột trái
  if (state.drag?.id === event.pointerId) {
    const dxPx = event.clientX - state.drag.x;
    const dyPx = event.clientY - state.drag.y;
    if (state.drag.orbit3d && state.viewMode === '3d') {
      // Cơ chế orbit giống SketchUp (ngược chiều kéo trước đó)
      state.view3d.yaw = (state.view3d.yaw - dxPx * 0.45) % 360;
      state.view3d.pitch = Math.max(
        VIEW3D_LIMITS.minPitch,
        Math.min(VIEW3D_LIMITS.maxPitch, state.view3d.pitch - dyPx * 0.35)
      );
      state.drag.x = event.clientX;
      state.drag.y = event.clientY;
      draw();
      return;
    }
    state.viewport.origin[0] += dxPx;
    state.viewport.origin[1] += dyPx;
    state.drag.x = event.clientX;
    state.drag.y = event.clientY;
  }

  if (state.viewMode === '3d') {
    if (state.scaleDrag3d?.id === event.pointerId) {
      const sd = state.scaleDrag3d;
      const rect = $('plan').getBoundingClientRect();
      const ground = screenToGround3D(event.clientX - rect.left, event.clientY - rect.top);
      if (!ground) return;
      const snapPt =
        state.settings.objectSnap !== false
          ? findModelSnapTarget(sd.origItems, sd.index, ground, state.viewport.scale, state.settings.wallThickness)
          : null;
      const next = applyModelScaleDrag(sd.origItem, sd.handleKey, snapPt || ground);
      sd.hasMoved = true;
      state.items = sd.origItems.map((it, i) => (i === sd.index ? next : it));
      draw();
      return;
    }
    if (isBlockTool() && !state.drag && event.pointerType !== 'touch') {
      const r = $('plan').getBoundingClientRect();
      if (handleBlockPointerMove(event.clientX - r.left, event.clientY - r.top)) draw();
    }
    const md = state.moveDrag3d;
    if (md?.id === event.pointerId) {
      const rect = $('plan').getBoundingClientRect();
      const ground = screenToGround3D(event.clientX - rect.left, event.clientY - rect.top);
      if (!ground) return;
      const roundMm = (v) => Math.round(v * 1000) / 1000;
      // Không cho model xuyên qua tường (giống di chuyển trên mặt bằng)
      const thickness = state.settings.wallThickness;
      const resX = clampMoveAgainstWalls(md.origItem, roundMm(ground[0] - md.startGround[0]), 0, md.origItems, thickness, 0, true);
      const resY = clampMoveAgainstWalls(
        { ...md.origItem, x: md.origItem.x + resX.dx },
        0,
        roundMm(ground[1] - md.startGround[1]),
        md.origItems,
        thickness,
        0,
        true
      );
      const dx = resX.dx;
      const dy = resY.dy;
      if (Math.hypot(dx, dy) > 0.0005) md.hasMoved = true;
      const moved = { ...md.origItem, x: md.origItem.x + dx, y: md.origItem.y + dy };
      state.items = md.origItems.map((it, i) => (i === md.index ? moved : it));
      draw();
      return;
    }
    if (state.drag?.id === event.pointerId) {
      draw();
      return;
    }
    const canvasEl = $('plan');
    if (canvasEl && !state.drag && event.pointerType !== 'touch') {
      const r = canvasEl.getBoundingClientRect();
      const hitScale3d = findScaleHandle3DAt(event.clientX - r.left, event.clientY - r.top);
      canvasEl.style.cursor = hitScale3d ? getScaleHandleCursor(hitScale3d.item, hitScale3d.handle) : '';
    }
    return;
  }

  // Scale model bằng 2 cặp điểm kiểu SketchUp
  if (state.scaleDrag?.pointerId === event.pointerId) {
    const sd = state.scaleDrag;
    const raw = screenToWorld(event.clientX, event.clientY, false);
    const snapPt =
      state.settings.objectSnap !== false
        ? findModelSnapTarget(sd.origItems, sd.index, raw, state.viewport.scale, state.settings.wallThickness)
        : null;
    state.snappedVertex = snapPt;
    const next = applyModelScaleDrag(sd.origItem, sd.handleKey, snapPt || raw);
    sd.hasMoved = true;
    state.items = sd.origItems.map((it, i) => (i === sd.index ? next : it));
    draw();
    return;
  }

  // Di chuyển đối tượng trong chế độ `move` (bước kéo 1 mm)
  if (state.moveDrag?.pointerId === event.pointerId) {
    const [wx, wy] = screenToWorld(event.clientX, event.clientY, false);
    const { origItem, origItems, startWorld, index, doorSwingMode } = state.moveDrag;
    const roundMm = (v) => Math.round(v * 1000) / 1000;
    let dx = roundMm(wx - startWorld[0]);
    let dy = roundMm(wy - startWorld[1]);
    const wallThickness = state.settings.wallThickness;

    if (origItem.type === 'wall') {
      if (state.lockedDir) {
        const proj = roundMm(dx * state.lockedDir[0] + dy * state.lockedDir[1]);
        dx = state.lockedDir[0] * proj;
        dy = state.lockedDir[1] * proj;
      }
      if (state.settings.objectSnap) {
        const snapRes = snapWallTranslation(origItems, index, dx, dy, state.viewport.scale, wallThickness);
        dx = snapRes.dx;
        dy = snapRes.dy;
        state.wallSnapGuides = snapRes.guides;
      } else {
        state.wallSnapGuides = null;
      }
      if (Math.hypot(dx, dy) > 0.0005) {
        state.moveDrag.hasMoved = true;
      }
      state.items = moveWallWithConnected(origItems, index, dx, dy, state.wallMoveMode, wallThickness);
      draw();
      return;
    }

    if (origItem.type === 'door') {
      if (state.viewMode === 'wall' && state.activeWallView) {
        const [ux, uy] = state.activeWallView.u;
        const deltaU = state.lockedDir ? roundMm(dx * state.lockedDir[0]) : dx;
        const movedDoor = snapDoorToWall(
          origItem,
          [origItem.x + ux * deltaU, origItem.y + uy * deltaU],
          origItems,
          doorSwingMode || 'inward',
          wallThickness
        );
        if (Math.hypot(movedDoor.x - origItem.x, movedDoor.y - origItem.y) > 0.0005 || movedDoor.angle !== origItem.angle) {
          state.moveDrag.hasMoved = true;
        }
        state.items = origItems.map((item, i) => (i === index ? movedDoor : item));
        draw();
        return;
      }
      if (state.lockedDir) {
        const proj = roundMm(dx * state.lockedDir[0] + dy * state.lockedDir[1]);
        dx = state.lockedDir[0] * proj;
        dy = state.lockedDir[1] * proj;
      }
      const movedDoor = snapDoorToWall(
        origItem,
        [origItem.x + dx, origItem.y + dy],
        origItems,
        doorSwingMode || 'inward',
        wallThickness
      );
      if (Math.hypot(movedDoor.x - origItem.x, movedDoor.y - origItem.y) > 0.0005 || movedDoor.angle !== origItem.angle) {
        state.moveDrag.hasMoved = true;
      }
      state.items = origItems.map((item, i) => (i === index ? movedDoor : item));
      draw();
      return;
    }

    if (origItem.type === 'window' || origItem.type === 'opening') {
      if (state.viewMode === 'wall' && state.activeWallView) {
        // Ở chế độ mặt đứng, cửa sổ chỉ di chuyển lên/xuống theo cao độ tường, khóa di chuyển ngang
        const wallH = state.settings.wallHeight;
        const curH = Math.max(0.2, Math.min(wallH, origItem.elevH ?? Math.min(1.2, wallH * 0.45)));
        const startY = origItem.elevY ?? Math.max(0.2, wallH - 2.1);
        const ny = Math.max(0, Math.min(Math.max(0, wallH - curH), roundMm(startY + dy)));
        const movedWin = { ...origItem, elevY: ny, elevH: curH };
        if (Math.abs(ny - startY) > 0.0005) {
          state.moveDrag.hasMoved = true;
        }
        state.items = origItems.map((item, i) => (i === index ? movedWin : item));
        draw();
        return;
      }
      if (state.lockedDir) {
        const proj = roundMm(dx * state.lockedDir[0] + dy * state.lockedDir[1]);
        dx = state.lockedDir[0] * proj;
        dy = state.lockedDir[1] * proj;
      }
      const targetWin = { ...origItem, x: origItem.x + dx, y: origItem.y + dy };
      const movedWin = snapWindowToWall(
        targetWin,
        [targetWin.x, targetWin.y],
        origItems,
        wallThickness,
        0.35
      );
      if (Math.hypot(movedWin.x - origItem.x, movedWin.y - origItem.y) > 0.0005) {
        state.moveDrag.hasMoved = true;
      }
      state.items = origItems.map((item, i) => (i === index ? movedWin : item));
      draw();
      return;
    }

    if (origItem.type === 'wall_item') {
      if (state.lockedDir) {
        const proj = roundMm(dx * state.lockedDir[0] + dy * state.lockedDir[1]);
        dx = state.lockedDir[0] * proj;
        dy = state.lockedDir[1] * proj;
      }
      const wallH = state.settings.wallHeight;
      const scene = projectElevationScene(
        origItems,
        state.activeWallView,
        wallH,
        wallThickness
      );
      const placed = clampElevationPlacement(
        origItem.x + dx,
        origItem.y + dy,
        origItem.w ?? 0.4,
        origItem.h ?? 0.4,
        origItem.modelType || 'wall_item',
        scene,
        wallH
      );
      const movedWallItem = {
        ...origItem,
        x: placed.x,
        y: placed.y,
        wallIndex: placed.wallIndex >= 0 ? placed.wallIndex : origItem.wallIndex,
      };
      if (Math.hypot(movedWallItem.x - origItem.x, movedWallItem.y - origItem.y) > 0.0005) {
        state.moveDrag.hasMoved = true;
      }
      state.items = origItems.map((item, i) => (i === index ? movedWallItem : item));
      draw();
      return;
    }

    const snapRadius = state.settings.objectSnap ? 12 / state.viewport.scale : 0;

    if (state.lockedDir) {
      const proj = roundMm(dx * state.lockedDir[0] + dy * state.lockedDir[1]);
      const res = clampMoveAgainstWalls(
        origItem,
        state.lockedDir[0] * proj,
        state.lockedDir[1] * proj,
        state.items,
        wallThickness,
        snapRadius,
        true
      );
      dx = res.dx;
      dy = res.dy;
    } else {
      const resX1 = clampMoveAgainstWalls(origItem, dx, 0, state.items, wallThickness, snapRadius, true);
      const resY1 = clampMoveAgainstWalls(
        { ...origItem, x: origItem.x + resX1.dx },
        0,
        dy,
        state.items,
        wallThickness,
        snapRadius,
        true
      );

      const resY2 = clampMoveAgainstWalls(origItem, 0, dy, state.items, wallThickness, snapRadius, true);
      const resX2 = clampMoveAgainstWalls(
        { ...origItem, y: origItem.y + resY2.dy },
        dx,
        0,
        state.items,
        wallThickness,
        snapRadius,
        true
      );

      const err1 = Math.hypot(dx - resX1.dx, dy - resY1.dy);
      const err2 = Math.hypot(dx - resX2.dx, dy - resY2.dy);

      if (err2 < err1) {
        dx = resX2.dx;
        dy = resY2.dy;
      } else {
        dx = resX1.dx;
        dy = resY1.dy;
      }
    }

    let moved = { ...origItem, x: origItem.x + dx, y: origItem.y + dy };
    if (!state.lockedDir && state.settings.objectSnap) {
      moved = snapItemToWallFaces(moved, state.items, wallThickness, snapRadius);
      const snappedObj = snapMovedModelToObjects(moved, origItems, index, state.viewport.scale, wallThickness);
      moved = snappedObj.item;
      state.snappedVertex = snappedObj.snapPt;
    } else {
      state.snappedVertex = null;
    }

    if (Math.hypot(moved.x - origItem.x, moved.y - origItem.y) > 0.0005) {
      state.moveDrag.hasMoved = true;
    }

    if (state.moveGroupMode) {
      const stepDx = moved.x - origItem.x;
      const stepDy = moved.y - origItem.y;
      const targetLayer = getItemLayer(origItem);
      state.items = origItems.map((item) => {
        if (item.type === 'wall' || getItemLayer(item) !== targetLayer) return item;
        return { ...item, x: item.x + stepDx, y: item.y + stepDy };
      });
    } else {
      state.items = state.items.map((item, i) => (i === index ? moved : item));
    }
    draw();
    return;
  }

  if (state.viewMode === 'wall' && !state.activeWallView) {
    const rawPt = screenToWorld(event.clientX, event.clientY, false);
    const face = findNearestWallFace(
      state.items,
      rawPt,
      state.viewport.scale,
      state.settings.wallThickness
    );
    if (face) {
      const standing = state.standingPoint || getDefaultStandingPoint(state.items);
      face.valid = isWallFaceVisibleFromStanding(face, standing);
    }
    state.hoveredWallFace = face;
  } else {
    state.hoveredWallFace = null;
  }

  state.hover = screenToWorld(event.clientX, event.clientY, true);
  state.hoverRaw = screenToWorld(event.clientX, event.clientY, false);
  const canvas = $('plan');
  if (canvas) {
    const hitScale = findScaleHandleAt(event.clientX, event.clientY);
    canvas.style.cursor = hitScale ? getScaleHandleCursor(hitScale.item, hitScale.handle) : '';
  }
  setCoords(state.hover);
  draw();
}

function finishMoveOrPan(event) {
  activePointers.delete(event.pointerId);
  if (activePointers.size < 2) lastPinchMid = null;
  const fs0 = state.freeStroke;
  if (fs0?.id === event.pointerId) {
    if (event.type === 'lostpointercapture') return;
    state.freeStroke = null;
    const useSnap = Boolean(state.wallAutoSnap);
    const pts = useSnap && fs0.endSnap ? [...fs0.pts, fs0.endSnap] : fs0.pts;
    const ortho = Boolean(state.freehandOrthoLock);
    const axisLock = { lockX: ortho, lockY: ortho };
    const seg = recognizeFreehandWall(pts, fs0.start, axisLock);
    if (!seg) {
      setNotice('Nét vẽ quá ngắn — kéo dài hơn để vẽ tường.');
      draw();
      return;
    }
    // Điểm cuối bắt vào đỉnh tường có sẵn nếu đang bật tự động bắt điểm
    let end = seg.end;
    if (useSnap && fs0.endSnap && Math.hypot(fs0.endSnap[0] - end[0], fs0.endSnap[1] - end[1]) < 0.15) {
      if (ortho) {
        const segLen = Math.hypot(seg.end[0] - seg.start[0], seg.end[1] - seg.start[1]);
        if (segLen > 1e-6) {
          const ux = (seg.end[0] - seg.start[0]) / segLen;
          const uy = (seg.end[1] - seg.start[1]) / segLen;
          const proj = (fs0.endSnap[0] - seg.start[0]) * ux + (fs0.endSnap[1] - seg.start[1]) * uy;
          if (proj >= 0.1) end = [seg.start[0] + ux * proj, seg.start[1] + uy * proj];
        }
      } else {
        end = fs0.endSnap;
      }
    }
    // Nếu bật tự động bắt điểm: tự nối liền với tường có sẵn gần đó; ngược lại giữ đúng khoảng cách nét vẽ
    const joined = useSnap
      ? connectFreehandWall(state.items, seg.start, end)
      : { start: seg.start, end, items: state.items };
    const length = Math.hypot(joined.end[0] - joined.start[0], joined.end[1] - joined.start[1]);
    if (length < 0.05) {
      setNotice('Nét vẽ quá ngắn sau khi nối với tường có sẵn.');
      draw();
      return;
    }
    commitChange([
      ...joined.items,
      {
        type: 'wall',
        x: joined.start[0],
        y: joined.start[1],
        a: joined.end[0],
        b: joined.end[1],
        align: state.wallAlign,
        thickness: state.settings.wallThickness,
      },
    ]);
    setNotice(
      useSnap
        ? `Đã vẽ tường ${formatLength(length, state.settings)} (tự động bắt dính).`
        : `Đã vẽ tường ${formatLength(length, state.settings)}.`
    );
    draw();
    return;
  }

  const dd = state.dimDrag;
  if (dd?.id === event.pointerId) {
    // Kéo chân dim chỉ kết thúc khi thả chuột thật (bỏ qua mất giữ con trỏ giữa chừng)
    if (event.type === 'lostpointercapture') return;
    state.dimDrag = null;
    if (dd.moved) {
      const next = state.items;
      state.items = dd.origItems;
      commitChange(next, { keepSelected: true });
      setNotice('Đã đổi vị trí chân dim.');
    }
    draw();
    return;
  }
  if (state.drag?.id === event.pointerId) {
    // 3D: click (không kéo) để đặt model/tường khi đang chọn công cụ vẽ, hoặc bỏ chọn khi click chỗ trống
    const { clickedEmpty, placeOnClick3d, downX, downY } = state.drag;
    state.drag = undefined;
    if (state.viewMode === '3d' && Math.hypot(event.clientX - downX, event.clientY - downY) < 6) {
      if (placeOnClick3d) {
        const rect = $('plan').getBoundingClientRect();
        const ground = screenToGround3D(event.clientX - rect.left, event.clientY - rect.top);
        if (ground) {
          const pt = snapPoint(ground, state.settings.gridSnap, state.settings.gridSpacing);
          if (state.mode === 'wall') handleWallClick(pt);
          else handleModelClick(pt);
          draw();
        }
      } else if (clickedEmpty && state.selected >= 0) {
        state.selected = -1;
        hideDimEditPopover();
        sync();
      }
    }
  }

  const md = state.moveDrag3d;
  if (md?.id === event.pointerId) {
    state.moveDrag3d = null;
    if (md.hasMoved) {
      const movedItems = state.items;
      state.items = md.origItems;
      commitChange(movedItems, { keepSelected: true });
      const name = (MODES[md.origItem.type] || md.origItem.label || 'model').toLowerCase();
      setNotice(`Đã di chuyển ${name}.`);
    }
  }

  if (state.scaleDrag3d?.id === event.pointerId) {
    const { origItems, hasMoved } = state.scaleDrag3d;
    state.scaleDrag3d = null;
    const canvasEl = $('plan');
    if (canvasEl) canvasEl.style.cursor = '';
    if (hasMoved) {
      const nextItems = state.items;
      state.items = origItems;
      commitChange(nextItems, { keepSelected: true });
      setNotice('Đã thay đổi kích thước model trong 3D.');
    } else {
      draw();
    }
    return;
  }

  if (state.scaleDrag?.pointerId === event.pointerId) {
    const { origItems, hasMoved } = state.scaleDrag;
    state.scaleDrag = null;
    state.snappedVertex = null;
    const canvas = $('plan');
    if (canvas) canvas.style.cursor = '';
    if (hasMoved) {
      const nextItems = state.items;
      state.items = origItems;
      commitChange(nextItems, { keepSelected: true });
      setNotice('Đã thay đổi kích thước model.');
    } else {
      draw();
    }
    return;
  }

  if (state.moveDrag?.pointerId === event.pointerId) {
    const { origItem, origItems, hasMoved } = state.moveDrag;
    state.moveDrag = null;
    state.snappedVertex = null;
    state.wallSnapGuides = null;
    if (hasMoved) {
      const movedItems = state.items;
      // Khôi phục bản gốc trước khi commitChange để undo lưu đúng trạng thái trước khi kéo
      state.items = origItems;
      commitChange(movedItems, { keepSelected: true });
      const name = (MODES[origItem.type] || origItem.label || 'đối tượng').toLowerCase();
      setNotice(`Đã di chuyển ${name}.`);
    }
  }
}

function onWheel(event) {
  event.preventDefault();
  const rect = $('plan').getBoundingClientRect();
  zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15, event.clientX - rect.left, event.clientY - rect.top);
}

/**
 * Áp giá trị dim nhập ở chế độ 3D cho model gắn tường (cửa đi, cửa sổ, model mặt đứng, chi tiết xây dựng):
 * left / right = khoảng cách tới hai đầu mặt tường, bottom = cao độ đáy so với sàn, top = khoảng cách tới đỉnh tường,
 * width / height = kích thước model. Model gắn tường không kéo rê, chỉ đổi theo số nhập.
 */
function apply3dDimEdit(hit, meters) {
  const { kind, itemIndex, mount: m } = hit;
  const item = state.items[itemIndex];
  if (!item || !m) return;
  const { fa, fb, wallH, ux, uy } = m;
  const oldW = m.s1 - m.s0;
  let s0 = m.s0;
  let W = oldW;
  let zBot = m.zBot;
  let H = m.zTop - m.zBot;
  if (kind === 'left') s0 = fa + meters;
  else if (kind === 'right') s0 = fb - meters - W;
  else if (kind === 'gap_left' && m.gapL != null) s0 = m.gapL + meters;
  else if (kind === 'gap_right' && m.gapR != null) s0 = m.gapR - meters - W;
  else if (kind === 'bottom') zBot = meters;
  else if (kind === 'top') zBot = wallH - meters - H;
  else if (kind === 'width') W = Math.min(fb - fa, meters);
  else if (kind === 'height') H = Math.min(wallH, meters);
  W = Math.max(0.02, W);
  H = Math.max(0.02, H);
  s0 = Math.max(fa, Math.min(fb - W, s0));
  zBot = Math.max(0, Math.min(wallH - H, zBot));
  const s1 = s0 + W;
  const zTop = zBot + H;
  const thickness = state.settings.wallThickness;

  let next = { ...item };
  // Dời model dọc tường sao cho mép đầu trùng s0 (đo lại sau khi đổi kích thước)
  const shiftAlong = (obj, currentS0) => {
    const ds = s0 - currentS0;
    return { ...obj, x: obj.x + ux * ds, y: obj.y + uy * ds };
  };
  if (item.type === 'door' || item.type === 'window') {
    next.w = W;
    const seg = getWallOpenings(m.host, [next], thickness)[0];
    next = shiftAlong(next, seg ? seg.start : m.s0);
    next.elevY = wallH - zTop;
    next.elevH = H;
  } else if (item.type === 'wall_item') {
    const k = m.anchor?.k ?? 1;
    next.w = W;
    next.h = H;
    // Tọa độ mặt đứng (x, y) đổi theo để mở lại mặt đứng tường vẫn đúng vị trí
    next.x = k > 0 ? (item.x ?? 0) + (s0 - m.s0) : (item.x ?? 0) - (s0 - m.s0) - (W - oldW);
    next.y = (item.y ?? 0) - (zTop - m.zTop);
    next.anchor = { ...(m.anchor || {}), s0, s1, side: m.side, zBot, zTop, k };
  } else if (item.type !== 'wall_block') {
    // Chi tiết xây dựng đặt từ mặt bằng: kích thước dọc tường là w hoặc h tùy góc xoay
    const rad = ((item.angle || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const alongW = Math.abs(cos * ux + sin * uy) >= 0.7;
    const [iw, ih] = getItemSize(item);
    next.w = alongW ? W : iw;
    next.h = alongW ? ih : W;
    const corners = [[0, 0], [next.w, 0], [next.w, next.h], [0, next.h]].map(([u, v]) => [
      next.x + u * cos - v * sin,
      next.y + u * sin + v * cos,
    ]);
    const minAlong = Math.min(...corners.map(([px, py]) => (px - m.host.x) * ux + (py - m.host.y) * uy));
    next = shiftAlong(next, minAlong);
    next.mountZ = zBot;
    next.mountH = H;
  }
  if (item.type === 'wall_block') {
    // Khối tường lồi / lõm: dựng lại từ vị trí dọc tường, cao độ, mặt tường và độ dày / độ sâu
    let depth = m.depth ?? item.depth ?? 0.1;
    if (kind === 'depth') {
      const t = (m.host.thickness ?? state.settings.wallThickness) - 0.02;
      depth = Math.max(0.005, item.mode === 'recess' ? Math.min(t, meters) : Math.min(2, meters));
    }
    next = { ...item, ...makeWallBlock(m.host, { s0, s1, zBot, zTop, side: m.side, depth, mode: item.mode }) };
  }
  const updated = state.items.map((it, idx) => (idx === itemIndex ? next : it));
  commitChange(updated, { keepSelected: true });
  setNotice(item.type === 'wall_block' ? `Đã cập nhật ${item.mode === 'recess' ? 'khối lõm' : 'khối lồi'}.` : 'Đã cập nhật vị trí / kích thước model gắn tường.');
}

/**
 * Công cụ Di chuyển: click vào số / đường dim tổng (hoặc dim duy nhất) của một tường để nhập chiều dài mới.
 * Trả về ô dim (dạng hitbox cho ô nhập) hoặc null.
 */
function findPlanWallLengthDim(event) {
  const p = screenToWorld(event.clientX, event.clientY, false);
  const scale = state.viewport.scale;
  let best = null;
  for (const seg of state.planDimSegs || []) {
    // Trúng chữ số (ô quanh tâm chữ) hoặc trúng đường dim
    const dText = seg.t ? Math.hypot(seg.t[0] - p[0], seg.t[1] - p[1]) * 0.7 : Infinity;
    const d = Math.min(distToSegment(p, seg.a, seg.b), dText);
    if (d < 14 / scale && (!best || d < best.d)) best = { d, seg };
  }
  if (!best) return null;
  const { seg } = best;
  const worldPoint = seg.t || [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2];
  const target = state.items[seg.wallIndex];
  if (seg.tier === 'free' && target?.type === 'dimension') {
    return { planWall: true, kind: 'free_dim', tier: 'free', dimIndex: seg.wallIndex, valueMeters: seg.s1 - seg.s0, worldPoint };
  }
  const wall = target;
  if (!wall || wall.type !== 'wall') return null;
  if (seg.tier === 'seg') {
    return { planWall: true, kind: 'wall_segment', tier: 'seg', wallIndex: seg.wallIndex, side: seg.side, s0: seg.s0, s1: seg.s1, valueMeters: seg.s1 - seg.s0, worldPoint };
  }
  const valueMeters = Number.isFinite(seg.s1 - seg.s0) && seg.s1 - seg.s0 > 0
    ? seg.s1 - seg.s0
    : (() => {
        const [t0, t1] = getWallDimTrimRange(wall, state.items, state.settings.wallThickness, seg.side);
        return t1 - t0;
      })();
  return { planWall: true, kind: 'wall_length', wallIndex: seg.wallIndex, side: seg.side, valueMeters, worldPoint };
}

/** Khoảng cách điểm p tới đoạn ab. */
function distToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
}

/** Sửa dim: click chân dim để bắt đầu kéo, click đường dim để chọn dim của tường đó, click chỗ trống bỏ chọn. */
function handleDimEditDown(event, canvas) {
  const p = screenToWorld(event.clientX, event.clientY, false);
  const scale = state.viewport.scale;
  let handle = null;
  let best = 12 / scale;
  for (const h of state.dimHandles || []) {
    const d = Math.hypot(h.x - p[0], h.y - p[1]);
    // Ưu tiên chân dim của dim đang chọn
    const bias = h.wallIndex === state.dimEditWall ? 0.6 : 1;
    if (d * bias < best) {
      best = d * bias;
      handle = h;
    }
  }
  if (handle) {
    state.dimEditWall = handle.wallIndex;
    state.dimEditSide = handle.side;
    state.dimEditTier = null;
    state.dimDrag = { id: event.pointerId, wallIndex: handle.wallIndex, which: handle.which, side: handle.side, origItems: state.items, moved: false };
    canvas.setPointerCapture?.(event.pointerId);
    setNotice('Kéo chân dim tới vị trí mới (tự bắt theo góc tường), thả chuột để đặt.');
    event.preventDefault();
    draw();
    return;
  }
  let seg = null;
  let segBest = 7 / scale;
  for (const sgm of state.planDimSegs || []) {
    const d = distToSegment(p, sgm.a, sgm.b);
    if (d < segBest) {
      segBest = d;
      seg = sgm;
    }
  }
  if (seg) {
    state.dimEditWall = seg.wallIndex;
    state.dimEditSide = seg.side;
    state.dimEditTier = seg.tier;
    setNotice('Đã chọn dim: Tab đảo sang bên kia tường, kéo chân dim (chấm tròn) để đổi vị trí, Delete để xóa dim.');
    sync();
    return;
  }

  // Click 2 điểm để thêm dim — chỉ nhận điểm bắt (góc tường, cột, khối, mép cửa, cạnh, điểm suy ra)
  const snapHit = findDimSnapPoint(state.items, p, scale, state.settings.wallThickness);
  if (!snapHit) {
    setNotice('Chỉ thêm dim tại điểm bắt: góc tường, góc cột / khối, mép cửa, cạnh tường hoặc giao đường suy ra.');
    return;
  }
  const snapped = snapHit.p;
  if (!state.dimDraft) {
    state.dimDraft = { p1: snapped };
    state.dimEditWall = -1;
    state.dimEditTier = null;
    setNotice('Chọn điểm thứ 2 để tạo dim (Esc để hủy).');
    draw();
    return;
  }
  const p1 = state.dimDraft.p1;
  state.dimDraft = null;
  createFreeDimension(p1, snapped);
  sync();
}

/**
 * Tạo dim tự do giữa 2 điểm: đường dim dời ra về phía mé tường nơi chọn điểm (chân dim cùng hướng mé tường),
 * nằm ngoài các dim đang có ở mé đó; trùng hệt một dim đã có thì không tạo (không vẽ chồng dim).
 */
function createFreeDimension(p1, p2In) {
  // Gần nằm ngang / thẳng đứng (lệch dưới 3°): đo theo trục cho dim thẳng
  let p2 = p2In;
  const ang = Math.abs(Math.atan2(p2In[1] - p1[1], p2In[0] - p1[0]));
  const tol = (3 * Math.PI) / 180;
  if (ang < tol || Math.abs(ang - Math.PI) < tol) p2 = [p2In[0], p1[1]];
  else if (Math.abs(ang - Math.PI / 2) < tol) p2 = [p1[0], p2In[1]];
  const L = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  if (L < 0.02) {
    setNotice('Hai điểm quá gần nhau.');
    return;
  }
  const ux = (p2[0] - p1[0]) / L;
  const uy = (p2[1] - p1[1]) / L;
  const nx = -uy;
  const ny = ux;
  const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
  // Phía đặt dim: hướng từ thân tường ra mé tường chứa 2 điểm
  let sg = 1;
  const side = findWallSideAt(mid) || findWallSideAt([mid[0] + nx * 0.05, mid[1] + ny * 0.05]) || findWallSideAt([mid[0] - nx * 0.05, mid[1] - ny * 0.05]);
  if (side) {
    const w = side.wall;
    const wl = Math.hypot(w.a - w.x, w.b - w.y);
    const wnx = (-(w.b - w.y) / wl) * side.side;
    const wny = ((w.a - w.x) / wl) * side.side;
    sg = wnx * nx + wny * ny >= 0 ? 1 : -1;
  }
  // Dim đã có cùng hướng, cùng mé: trùng đoạn đo thì bỏ, chồng một phần thì đặt dim mới ra ngoài
  let maxOff = 0;
  for (const seg of state.planDimSegs || []) {
    const ex = seg.b[0] - seg.a[0];
    const ey = seg.b[1] - seg.a[1];
    const el = Math.hypot(ex, ey);
    if (el < 1e-6 || Math.abs((ux * ey - uy * ex) / el) > 0.02) continue;
    const offA = ((seg.a[0] - p1[0]) * nx + (seg.a[1] - p1[1]) * ny) * sg;
    // Chỉ xét dim cũ nằm sát chỗ đặt dim mới (cùng mé, trong 0.8 m) — dim ở xa không tính là chồng
    if (offA <= 0 || offA > 0.8) continue;
    const ta = (seg.a[0] - p1[0]) * ux + (seg.a[1] - p1[1]) * uy;
    const tb = (seg.b[0] - p1[0]) * ux + (seg.b[1] - p1[1]) * uy;
    const lo = Math.min(ta, tb);
    const hi = Math.max(ta, tb);
    if (Math.abs(lo) < 0.01 && Math.abs(hi - L) < 0.01) {
      setNotice('Đoạn này đã có dim — không vẽ chồng dim.');
      return;
    }
    if (hi > 0.01 && lo < L - 0.01) maxOff = Math.max(maxOff, offA);
  }
  const off = sg * Math.max(0.35, maxOff ? maxOff + 0.28 : 0);
  // Hướng đo & đường dim cố định: kéo chân dim sau này không đổi hướng dim
  const lc = p1[0] * nx + p1[1] * ny + off;
  const dim = { type: 'dimension', label: 'Dim', x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], dx: ux, dy: uy, lc, off };
  const index = state.items.length;
  commitChange([...state.items, dim], { keepSelected: true });
  state.dimEditWall = index;
  state.dimEditSide = 0;
  state.dimEditTier = 'free';
  setNotice(`Đã thêm dim ${formatLength(L, state.settings)}. Tab đảo bên, kéo chân dim để đổi điểm đo, Delete để xóa.`);
}

/** Mé tường gần điểm p (trong khoảng 0.9 m ngoài mặt tường): { index, wall, side (+1 / -1 theo (-uy, ux)) }. */
function findWallSideAt(p) {
  let best = null;
  state.items.forEach((wall, index) => {
    if (wall.type !== 'wall') return;
    const len = Math.hypot(wall.a - wall.x, wall.b - wall.y);
    if (len < 1e-6) return;
    const ux = (wall.a - wall.x) / len;
    const uy = (wall.b - wall.y) / len;
    const along = (p[0] - wall.x) * ux + (p[1] - wall.y) * uy;
    if (along < 0 || along > len) return;
    const off = (p[0] - wall.x) * -uy + (p[1] - wall.y) * ux;
    const [minOff, maxOff] = getWallBodyRange(wall, state.settings.wallThickness);
    let side = 0;
    let d = 0;
    if (off > maxOff) {
      side = 1;
      d = off - maxOff;
    } else if (off < minOff) {
      side = -1;
      d = minOff - off;
    } else return;
    if (d > 0.9) return;
    if (!best || d < best.d) best = { d, index, wall, side };
  });
  return best;
}

/** Kéo chân dim: chiếu chuột lên trục tường, bắt theo góc tường (các đỉnh thân tường) gần nhất. */
function moveDimHandle(event) {
  const dd = state.dimDrag;
  const wall = dd.origItems[dd.wallIndex];
  if (!wall) return;
  if (wall.type === 'dimension') {
    const raw = screenToWorld(event.clientX, event.clientY, false);
    const sn = findDimSnapPoint(dd.origItems, raw, state.viewport.scale, state.settings.wallThickness);
    state.dimSnap = sn;
    if (!sn) {
      draw();
      return;
    }
    const p = sn.p;
    dd.moved = true;
    state.items = dd.origItems.map((it, idx) => {
      if (idx !== dd.wallIndex) return it;
      return dd.which === 'start' ? { ...it, x1: p[0], y1: p[1] } : { ...it, x2: p[0], y2: p[1] };
    });
    draw();
    return;
  }
  const p = screenToWorld(event.clientX, event.clientY, false);
  const len = Math.hypot(wall.a - wall.x, wall.b - wall.y);
  if (len < 1e-6) return;
  const ux = (wall.a - wall.x) / len;
  const uy = (wall.b - wall.y) / len;
  const along = (q) => (q[0] - wall.x) * ux + (q[1] - wall.y) * uy;
  let sv = along(p);
  const tol = 10 / state.viewport.scale;
  let snap = null;
  for (const mw of getMiteredWalls(dd.origItems, state.settings.wallThickness)) {
    for (const c of mw.corners) {
      const sc = along(c);
      const d = Math.abs(sc - sv);
      // Ưu tiên góc ở gần chuột thật sự, sau đó tới góc thẳng hàng theo trục tường
      const near = Math.hypot(c[0] - p[0], c[1] - p[1]) < tol * 3 ? 0.5 : 1;
      if (d < tol && (!snap || d * near < snap.d)) snap = { d: d * near, s: sc };
    }
  }
  if (snap) sv = snap.s;
  sv = Math.round(sv * 1000) / 1000;
  dd.moved = true;
  state.items = dd.origItems.map((it, idx) => {
    if (idx !== dd.wallIndex) return it;
    // Mỗi mé tường một khoảng dim riêng: chỉ đổi mé đang kéo (mé kia giữ nguyên)
    const [c0, c1] = getWallDimTrimRange(it, dd.origItems, state.settings.wallThickness, dd.side);
    const cur = it.dimRange?.[dd.side] || { start: c0, end: c1 };
    const range = { ...cur, [dd.which]: sv };
    const next = { ...it, dimRange: { ...(it.dimRange || {}), [dd.side]: range } };
    // Bỏ dữ liệu bản cũ (áp chung) để mé kia không bị kéo theo
    if (Number.isFinite(it.dimStart) || Number.isFinite(it.dimEnd)) {
      const base = getOutwardWallSign(it, dd.origItems);
      const main = it.dimFlip ? -base : base;
      const legacy = { start: it.dimStart, end: it.dimEnd };
      delete next.dimStart;
      delete next.dimEnd;
      if (dd.side !== main && !it.dimRange?.[main]) next.dimRange[main] = legacy;
    }
    return next;
  });
  draw();
}

/** Đánh dấu cột tại điểm chọn trên tường (chế độ Cột khi vẽ tường). */
function placeColumnAt(point) {
  const column = findColumnAt(state.items, point, state.settings.wallThickness);
  if (!column) {
    setNotice('Click lên thân tường (hoặc chỗ giao hai tường) để đánh dấu cột.');
    return;
  }
  const dup = state.items.some(
    (it) => it.type === 'column' && Math.hypot(it.x - column.x, it.y - column.y) < 0.01 && Math.abs(it.w - column.w) < 0.01
  );
  if (dup) {
    setNotice('Đã có cột ở vị trí này.');
    return;
  }
  commitChange([...state.items, column]);
  setNotice(`Đã đánh dấu cột ${formatLength(column.w, state.settings)} × ${formatLength(column.h, state.settings)}.`);
}

/** Gắn toàn bộ sự kiện con trỏ và lăn chuột cho Canvas. */
export function initCanvasInteraction() {
  const canvas = $('plan');
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', finishMoveOrPan);
  canvas.addEventListener('pointercancel', finishMoveOrPan);
  canvas.addEventListener('lostpointercapture', (event) => {
    finishMoveOrPan(event);
  });
  // Kéo chân dim: thả chuột ngoài khung vẽ vẫn kết thúc / di chuột ngoài khung vẫn kéo
  window.addEventListener('pointerup', (event) => {
    if (state.dimDrag?.id === event.pointerId && event.target !== canvas) finishMoveOrPan(event);
  });
  window.addEventListener('pointermove', (event) => {
    if (state.dimDrag?.id === event.pointerId && event.target !== canvas) moveDimHandle(event);
  });
  canvas.addEventListener('pointerleave', () => {
    state.hover = undefined;
    state.snappedVertex = null;
    draw();
  });
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('dblclick', () => {
    if (state.viewMode === '3d') {
      state.view3d = { ...state.view3d, yaw: -35, pitch: 48 };
      fitToView();
      setNotice('Đã chuyển về góc nhìn 3D ISO mặc định.');
    }
  });

  // 3D: nháy đúp để đặt lại góc nhìn mặc định; chặn menu chuột phải (dùng để dời khung nhìn)
  canvas.addEventListener('dblclick', () => {
    if (state.viewMode === '3d') resetView3d();
  });
  canvas.addEventListener('contextmenu', (event) => {
    if (state.viewMode === '3d') event.preventDefault();
  });

  const dimLockBtn = $('dim-lock-toggle');
  if (dimLockBtn) {
    dimLockBtn.addEventListener('click', () => {
      const next = !dimLockBtn.classList.contains('active');
      syncDimLockToggleBtn(next);
    });
  }

  const dimPopover = $('dim-edit-popover');
  if (dimPopover) {
    dimPopover.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!activeDimEdit) return;
      const input = $('dim-edit-input');
      const raw = Number(String(input?.value || '').trim().replace(',', '.'));
      const meters = unitToMeters(raw, state.settings.unit);
      const { kind, itemIndex, minU, maxU, wallHeight } = activeDimEdit;
      const isSize = kind === 'width' || kind === 'height' || kind === 'wall_height';
      if (!Number.isFinite(meters) || (isSize ? meters <= 0 : meters < 0)) {
        setNotice('Giá trị dim không hợp lệ.');
        return;
      }

      if (activeDimEdit.is3d) {
        const hit = activeDimEdit;
        hideDimEditPopover();
        apply3dDimEdit(hit, meters);
        return;
      }

      if (activeDimEdit.planWall) {
        const hit = activeDimEdit;
        if (!(meters > 0)) {
          setNotice('Kích thước phải lớn hơn 0.');
          return;
        }
        const lockAfterEdit = !$('dim-lock-toggle') || $('dim-lock-toggle').classList.contains('active');
        const res =
          hit.tier === 'free'
            ? setFreeDimValue(state.items, hit.dimIndex, meters, state.settings.wallThickness)
            : hit.tier === 'seg'
              ? setWallSegmentByDim(state.items, hit.wallIndex, hit.side, hit.s0, hit.s1, meters, state.settings.wallThickness, { lockAfterEdit })
              : setWallLengthByDim(state.items, hit.wallIndex, meters, hit.side, state.settings.wallThickness, { lockAfterEdit });
        if (res.error) {
          // Cảnh báo, giữ ô nhập để sửa lại
          setNotice(`⚠ ${res.error}`);
          window.alert?.(res.error);
          return;
        }
        if (res.needsConfirm) {
          const accepted = window.confirm ? window.confirm(res.confirmMessage) : true;
          if (!accepted) {
            hideDimEditPopover();
            setNotice('Đã bỏ qua — không sửa dim để giữ các cạnh tường song song với màn hình.');
            return;
          }
        }
        const nextItems =
          hit.tier === 'free'
            ? res.items.map((it, idx) => (idx === hit.dimIndex ? { ...it, dimLocked: lockAfterEdit } : it))
            : res.items;
        hideDimEditPopover();
        commitChange(nextItems, { keepSelected: true });
        const lockSuffix = lockAfterEdit ? ' (đã khoá 🔒)' : '';
        setNotice(
          hit.tier === 'free'
            ? `Đã đặt ${res.label || 'kích thước'} ${formatLength(meters, state.settings)}${lockSuffix}.`
            : hit.tier === 'seg'
              ? `Đã đặt đoạn dim ${formatLength(meters, state.settings)}${lockSuffix}.`
              : `Đã đặt chiều dài tường ${formatLength(meters, state.settings)}${lockSuffix} — các tường liên quan tự cập nhật.`
        );
        return;
      }

      if (kind === 'wall_height') {
        const nextH = Math.max(0.5, meters);
        if (itemIndex >= 0 && state.items[itemIndex]?.type === 'wall') {
          const updated = state.items.map((it, idx) =>
            idx === itemIndex ? { ...it, height: nextH } : it
          );
          commitChange(updated, { keepSelected: true });
        } else {
          state.settings.wallHeight = nextH;
          sync();
        }
        hideDimEditPopover();
        syncWallViewBar();
        setNotice(`Đã cập nhật chiều cao mảng tường: ${formatLength(nextH, state.settings)}.`);
        return;
      }

      const item = state.items[itemIndex];
      if (!item || (item.type !== 'wall_item' && item.type !== 'window' && item.type !== 'door' && item.type !== 'opening')) {
        hideDimEditPopover();
        return;
      }

      let next = { ...item };
      if (item.type === 'window' || item.type === 'door' || item.type === 'opening') {
        const isDoor = item.type === 'door' || item.type === 'opening';
        const curH = Math.max(
          0.2,
          Math.min(wallHeight, next.elevH ?? (isDoor ? Math.min(2.1, wallHeight) : Math.min(1.2, wallHeight * 0.45)))
        );
        const curY = Math.max(
          0,
          Math.min(wallHeight - curH, next.elevY ?? (isDoor ? wallHeight - curH : Math.max(0.2, wallHeight - 2.1)))
        );
        const curW = next.w ?? 1.2;

        if (kind === 'top') {
          next.elevY = Math.max(0, Math.min(wallHeight - curH, meters));
          next.elevH = curH;
        } else if (kind === 'bottom') {
          next.elevY = Math.max(0, Math.min(wallHeight - curH, wallHeight - curH - meters));
          next.elevH = curH;
        } else if (kind === 'height') {
          next.elevH = Math.max(0.2, Math.min(wallHeight, meters));
          next.elevY = Math.max(0, Math.min(wallHeight - next.elevH, curY));
        } else if (kind === 'width') {
          next.w = Math.max(0.2, Math.min(maxU - minU, meters));
        } else if (kind === 'left' || kind === 'right') {
          const scene = projectElevationScene(state.items, state.activeWallView, wallHeight, state.settings.wallThickness);
          const op = scene.openings.find((entry) => entry.itemIndex === itemIndex);
          if (op && state.activeWallView) {
            const targetU = kind === 'left' ? minU + meters : maxU - curW - meters;
            const deltaU = Math.max(minU, Math.min(maxU - curW, targetU)) - op.x;
            const [ux, uy] = state.activeWallView.u;
            const movedPt = [next.x + ux * deltaU, next.y + uy * deltaU];
            next = isDoor
              ? snapDoorToWall(next, movedPt, state.items, getDoorSwingMode(next, state.items, state.settings.wallThickness), state.settings.wallThickness)
              : snapWindowToWall({ ...next, x: movedPt[0], y: movedPt[1] }, movedPt, state.items, state.settings.wallThickness, 0.5);
          }
        }
      } else {
        // Model mặt đứng (có thể đã xoay): tính theo khung bao thật rồi dời model cho khớp
        const maxWallH = activeDimEdit.maxWallH ?? wallHeight;
        const wallTopY = maxWallH - wallHeight;
        const box = getElevationItemBox(next);
        const swapped = Math.abs(Math.sin(((next.angle || 0) * Math.PI) / 180)) > 0.7;
        const [baseW, baseH] = getItemSize(next);
        next.w = baseW;
        next.h = baseH;
        let bx = box.x;
        let by = box.y;
        let bw = box.w;
        let bh = box.h;
        if (kind === 'left') bx = minU + meters;
        else if (kind === 'right') bx = maxU - bw - meters;
        else if (kind === 'top') by = wallTopY + meters;
        else if (kind === 'bottom') by = maxWallH - bh - meters;
        else if (kind === 'width') {
          bw = Math.max(0.05, Math.min(maxU - minU, meters));
          if (swapped) next.h = bw;
          else next.w = bw;
        } else if (kind === 'height') {
          bh = Math.max(0.05, Math.min(wallHeight, meters));
          if (swapped) next.w = bh;
          else next.h = bh;
        }
        bx = Math.max(minU, Math.min(maxU - bw, bx));
        by = Math.max(wallTopY, Math.min(maxWallH - bh, by));
        const nb = getElevationItemBox(next);
        next.x = (next.x ?? 0) + (bx - nb.x);
        next.y = (next.y ?? 0) + (by - nb.y);
      }

      const updated = state.items.map((it, idx) => (idx === itemIndex ? next : it));
      commitChange(updated, { keepSelected: true });
      hideDimEditPopover();
      setNotice('Đã cập nhật kích thước dim.');
    });
  }

  const minimap = $('elevation-minimap');
  if (minimap) {
    minimap.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });
    minimap.addEventListener('click', (event) => {
      event.stopPropagation();
      if (state.viewMode !== 'wall') return;

      const btn = event.target?.closest?.('.minimap-dir');
      const dir = btn?.dataset?.dir;
      if (!dir) {
        if (!event.target?.closest?.('#minimap-reset')) return;
        hideDimEditPopover();
        state.activeWallIndex = -1;
        state.activeWallView = null;
        state.hoveredWallFace = null;
        state.selected = -1;
        state.start = undefined;
        syncWallViewBar();
        fitToView();
        sync();
        setNotice('Chọn lại: chạm mặt bằng để đặt vị trí đứng, rồi chạm mặt tường (hiện màu đỏ) để xem mặt đứng.');
        return;
      }

      hideDimEditPopover();
      let standing = state.standingPoint || getDefaultStandingPoint(state.items);
      let face = null;
      let layerNote = '';
      const currentDir = state.activeWallView ? getCardinalDirectionLetter(state.activeWallView.v) : null;
      if (currentDir === dir) {
        // Bấm lại hướng đang xem: nhảy sang lớp tường kế tiếp (xa hơn), hết thì quay về lớp đầu (mặt ngoài)
        const layers = getWallLayersForDirection(state.items, dir, state.settings.wallThickness);
        const { p0, p1, v } = state.activeWallView;
        const curForward = ((p0[0] + p1[0]) / 2) * v[0] + ((p0[1] + p1[1]) / 2) * v[1];
        let k = layers.findIndex((layer) => layer.forward > curForward + 0.05);
        if (k < 0) k = 0;
        const layer = layers[k];
        if (layer) {
          face = layer.primary;
          standing = layer.standingPoint;
          layerNote = ` — lớp tường ${k + 1}/${layers.length}`;
        }
      } else {
        face = findWallFaceForDirection(state.items, standing, dir, state.settings.wallThickness);
      }
      state.standingPoint = standing;
      if (!face) {
        setNotice(`Không có tường lộ diện ở hướng ${dir} từ vị trí đứng hiện tại.`);
        return;
      }

      state.activeWallIndex = face.wallIndex;
      state.activeWallView = {
        wallIndex: face.wallIndex,
        u: face.u,
        v: face.v,
        origin: [...standing],
        p0: face.p1,
        p1: face.p2,
        face: face.faceIndex,
        standingPoint: [...standing],
      };
      state.selected = -1;
      syncWallViewBar();
      fitToView();
      setNotice(`Đã chuyển nhanh sang mặt đứng hướng ${dir}${layerNote}. Bấm lại ${dir} để nhảy sang lớp tường tiếp theo.`);
    });
  }
}
