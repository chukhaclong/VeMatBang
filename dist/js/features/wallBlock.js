/**
 * Công cụ 3D "Khối lồi" / "Khối lõm" trên tường đã vẽ:
 * 1. Click điểm đầu trên mặt tường (tự bắt điểm vào góc / cạnh / mặt).
 * 2. Click điểm cuối (cùng mặt tường, cũng tự bắt điểm) hoặc nhập "Dài x Cao" rồi Enter.
 * 3. Nhập độ dày (khối lồi) / độ sâu (khối lõm) rồi Enter để tạo khối.
 * Trên điện thoại / máy tính bảng: hiện bút ảo — kéo bút để bắt điểm, bấm "Chọn điểm" để xác nhận.
 * Khối tạo xong là đối tượng gắn tường: click vào khối để hiện dim, click số để sửa.
 */

import { $ } from '../core/dom.js';
import { getWallBodyRange, makeWallBlock, parseDrawingSize } from '../core/geometry.js';
import { commitChange } from '../core/history.js';
import { setNotice, state, sync } from '../core/state.js';
import { isTouchUI, onTouchUI } from '../core/touch.js';
import { formatNumber } from '../core/units.js';
import { draw } from '../canvas/renderer.js';
import { facePlaneHit3D, pickItem3D, pickWallFace3D, snapOnWallFace3D } from '../canvas/view3d.js';

const DEFAULT_DEPTH = { bump: 0.1, recess: 0.05 };

/** Đang dùng công cụ khối tường trong 3D. */
export function isBlockTool() {
  const tool = state.view3d?.tool;
  return state.viewMode === '3d' && (tool === 'bump' || tool === 'recess');
}

const modeName = (mode) => (mode === 'recess' ? 'khối lõm' : 'khối lồi');

/** Bắt đầu (hoặc làm lại từ đầu) bản vẽ khối tường theo công cụ đang chọn. */
export function resetBlockDraft() {
  const tool = state.view3d?.tool;
  state.blockDraft = tool === 'bump' || tool === 'recess' ? { mode: tool, stage: 'start' } : null;
  syncBlockKeypad();
}

/** Esc: hủy khung đang vẽ, về bước chọn điểm đầu. Trả về true nếu đã xử lý. */
export function cancelBlockDraft() {
  if (!isBlockTool() || !state.blockDraft || state.blockDraft.stage === 'start') return false;
  resetBlockDraft();
  setNotice(`Đã hủy. Chọn điểm đầu trên mặt tường để vẽ ${modeName(state.blockDraft?.mode)}.`);
  draw();
  return true;
}

function wallHeightOf(host) {
  return host.height ?? state.settings.wallHeight;
}

function clampOnWall(host, s, z) {
  const len = Math.hypot(host.a - host.x, host.b - host.y);
  return [Math.max(0, Math.min(len, s)), Math.max(0, Math.min(wallHeightOf(host), z))];
}

const round3 = (v) => Math.round(v * 1000) / 1000;

/** Điểm trên mặt tường dưới (sx, sy) ở bước chọn điểm đầu, đã bắt điểm. */
function startPointAt(sx, sy) {
  const hit = pickWallFace3D(sx, sy);
  if (!hit) return null;
  const [s0, z0] = clampOnWall(hit.host, hit.s, hit.z);
  const snap = snapOnWallFace3D(hit.host, hit.side, s0, z0, sx, sy);
  const [s, z] = clampOnWall(hit.host, snap.s, snap.z);
  return { host: hit.host, side: hit.side, s, z, kind: snap.kind };
}

/** Điểm trên mặt phẳng mặt tường đang vẽ dưới (sx, sy) ở bước chọn điểm cuối, đã bắt điểm. */
function endPointAt(d, sx, sy) {
  const hit = facePlaneHit3D(d.host, d.side, sx, sy);
  if (!hit) return null;
  const [s0, z0] = clampOnWall(d.host, hit.s, hit.z);
  // Bắt thêm theo hàng / cột của điểm đầu để khung vuông vức
  const snap = snapOnWallFace3D(d.host, d.side, s0, z0, sx, sy, [[d.sA, d.zA]]);
  const [s, z] = clampOnWall(d.host, snap.s, snap.z);
  return { s, z, kind: snap.kind };
}

function goDepthStage(d, sB, zB) {
  if (Math.abs(sB - d.sA) < 0.01 || Math.abs(zB - d.zA) < 0.01) {
    setNotice('Khung quá nhỏ — chọn điểm cuối xa hơn hoặc nhập Dài x Cao.');
    return false;
  }
  state.blockDraft = { ...d, stage: 'depth', sB: round3(sB), zB: round3(zB) };
  syncBlockKeypad();
  const what = d.mode === 'recess' ? 'độ sâu lõm' : 'độ dày lồi';
  setNotice(`Nhập ${what} rồi nhấn Enter để tạo ${modeName(d.mode)} (Esc để vẽ lại).`);
  draw();
  return true;
}

/** Chọn điểm (click chuột, hoặc bấm "Chọn điểm" của bút ảo) khi đang dùng công cụ khối tường. */
export function handleBlockPointerDown(sx, sy) {
  const d = state.blockDraft;
  if (!d) return;
  if (d.stage === 'start') {
    const p = startPointAt(sx, sy);
    if (!p) {
      // Không trúng mặt tường mà trúng khối tường có sẵn: chọn khối đó để hiện dim / sửa số
      const idx = pickItem3D(sx, sy);
      if (idx >= 0 && state.items[idx]?.type === 'wall_block') {
        state.selected = idx;
        setNotice(`Đã chọn ${modeName(state.items[idx].mode)}: click vào số dim để nhập khoảng cách / kích thước mới.`);
        sync();
        return;
      }
      setNotice('Chọn điểm trên mặt tường đã vẽ để làm điểm đầu của khối.');
      return;
    }
    state.selected = -1;
    state.blockDraft = { ...d, stage: 'end', host: p.host, side: p.side, sA: round3(p.s), zA: round3(p.z), hover: { s: p.s, z: p.z, kind: 'point' } };
    syncBlockKeypad();
    setNotice('Chọn điểm cuối trên cùng mặt tường, hoặc nhập Dài x Cao rồi nhấn Enter.');
    sync();
    return;
  }
  if (d.stage === 'end') {
    const p = endPointAt(d, sx, sy);
    if (!p) return;
    goDepthStage(d, p.s, p.z);
  }
}

/** Di chuột / kéo bút ảo: cập nhật điểm bắt & khung xem trước. Trả về true nếu cần vẽ lại. */
export function handleBlockPointerMove(sx, sy) {
  const d = state.blockDraft;
  if (!d) return false;
  if (d.stage === 'start') {
    const p = startPointAt(sx, sy);
    const prev = d.hoverStart;
    d.hoverStart = p;
    return Boolean(p || prev);
  }
  if (d.stage !== 'end') return false;
  const p = endPointAt(d, sx, sy);
  if (!p) return false;
  d.hover = p;
  return true;
}

/** Enter / Xác nhận trong ô nhập số khi đang vẽ khối tường. */
export function submitBlockInput() {
  const d = state.blockDraft;
  const field = $('distance');
  if (!d || !field) return false;
  const raw = field.value.trim();
  const unit = state.settings.unit;

  if (d.stage === 'start') {
    setNotice('Chọn điểm đầu trên mặt tường trước khi nhập kích thước.');
    return false;
  }

  if (d.stage === 'end') {
    let size;
    try {
      size = parseDrawingSize('block', raw, unit);
    } catch {
      setNotice('Nhập kích thước khung dạng Dài x Cao (VD: 1.2x0.6).');
      return false;
    }
    // Hướng kéo theo vị trí chuột so với điểm đầu (mặc định sang phải, lên trên)
    const dirS = d.hover && d.hover.s < d.sA - 1e-3 ? -1 : 1;
    const dirZ = d.hover && d.hover.z < d.zA - 1e-3 ? -1 : 1;
    const [sB, zB] = clampOnWall(d.host, d.sA + dirS * size.w, d.zA + dirZ * size.h);
    if (goDepthStage(d, sB, zB)) field.value = '';
    return true;
  }

  if (d.stage === 'depth') {
    let depth;
    try {
      depth = parseDrawingSize('wall', raw, unit).length;
    } catch {
      setNotice(`Nhập ${d.mode === 'recess' ? 'độ sâu lõm' : 'độ dày lồi'} là một số dương.`);
      return false;
    }
    const [minOff, maxOff] = getWallBodyRange(d.host, state.settings.wallThickness);
    const thickness = maxOff - minOff;
    if (d.mode === 'recess' && depth > thickness - 0.02) {
      depth = Math.max(0.005, thickness - 0.02);
      setNotice('Độ sâu lõm vượt chiều dày tường — đã giới hạn lại.');
    }
    const block = makeWallBlock(d.host, {
      s0: Math.min(d.sA, d.sB),
      s1: Math.max(d.sA, d.sB),
      zBot: Math.min(d.zA, d.zB),
      zTop: Math.max(d.zA, d.zB),
      side: d.side,
      depth: round3(depth),
      mode: d.mode,
    });
    commitChange([...state.items, block]);
    field.value = '';
    state.blockDraft = { mode: d.mode, stage: 'start' };
    syncBlockKeypad();
    setNotice(`Đã tạo ${modeName(d.mode)}. Chọn điểm đầu để vẽ khối tiếp, hoặc click vào khối để sửa kích thước.`);
    draw();
    return true;
  }
  return false;
}

let lastStageKey = '';

/** Hiện bàn phím số trong 3D khi dùng công cụ khối tường, đổi nhãn theo bước đang vẽ. */
export function syncBlockKeypad() {
  syncPen();
  if (state.viewMode !== '3d') {
    lastStageKey = '';
    return;
  }
  const panel = $('draw-keypad-panel');
  const dirs = $('draw-directions-panel');
  if (dirs) dirs.hidden = true;
  if (!panel) return;
  const d = isBlockTool() ? state.blockDraft : null;
  panel.hidden = !d;
  if (!d) {
    lastStageKey = '';
    return;
  }
  const key = `${d.mode}:${d.stage}`;
  if (key === lastStageKey) return;
  lastStageKey = key;
  const label = $('size-label');
  const field = $('distance');
  const unit = state.settings.unit;
  if (d.stage === 'depth') {
    if (label) label.textContent = `${d.mode === 'recess' ? 'Độ sâu lõm' : 'Độ dày lồi'} (${unit})`;
    if (field) field.placeholder = `VD: ${formatNumber(DEFAULT_DEPTH[d.mode], state.settings)}`;
  } else {
    if (label) label.textContent = `Khung trên tường Dài × Cao (${unit})`;
    if (field) field.placeholder = 'VD: 1.2x0.6';
  }
  if (field) {
    field.value = '';
    state.hasTypedSize = false;
    if (d.stage !== 'start' && !isTouchUI()) setTimeout(() => field.focus(), 0);
  }
}

/* ------------------------------------------------------------------ */
/* Bút ảo (điện thoại / máy tính bảng)                                 */
/* ------------------------------------------------------------------ */

const PEN_SIZE = 46;
let pen = null;
let penConfirm = null;
let penTip = null; // tọa độ đầu bút trên khung vẽ (px CSS)

function ensurePen() {
  if (pen) return;
  const sheet = $('sheet');
  if (!sheet) return;
  pen = document.createElement('div');
  pen.id = 'block-pen';
  pen.className = 'block-pen';
  pen.hidden = true;
  pen.setAttribute('role', 'button');
  pen.setAttribute('aria-label', 'Bút ảo: kéo để chọn điểm trên mặt tường');
  // Đầu bút ở góc dưới trái của biểu tượng
  pen.innerHTML =
    '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M4 44l4-13L33 6a4 4 0 0 1 6 0l3 3a4 4 0 0 1 0 6L17 40z"/><path d="M8 31l9 9"/><path d="M29 10l9 9"/></svg>';
  penConfirm = document.createElement('button');
  penConfirm.type = 'button';
  penConfirm.id = 'block-pen-confirm';
  penConfirm.className = 'primary block-pen-confirm';
  penConfirm.textContent = 'Chọn điểm';
  penConfirm.hidden = true;
  sheet.append(pen, penConfirm);

  // Kéo bút: theo dõi ở cấp cửa sổ (không phụ thuộc setPointerCapture) để ngón tay rời khỏi bút vẫn kéo tiếp
  let grab = null;
  pen.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    grab = { id: event.pointerId, dx: penTip.x - event.clientX, dy: penTip.y - event.clientY };
  });
  window.addEventListener(
    'pointermove',
    (event) => {
      if (!grab || grab.id !== event.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      movePen(event);
    },
    { capture: true }
  );
  const movePen = (event) => {
    const canvas = $('plan');
    const w = canvas?.clientWidth || 0;
    const h = canvas?.clientHeight || 0;
    penTip = {
      x: Math.max(0, Math.min(w, event.clientX + grab.dx)),
      y: Math.max(0, Math.min(h, event.clientY + grab.dy)),
    };
    placePen();
    if (handleBlockPointerMove(penTip.x, penTip.y)) draw();
  };
  const release = (event) => {
    if (grab?.id !== event.pointerId) return;
    grab = null;
    event.stopPropagation();
  };
  window.addEventListener('pointerup', release, { capture: true });
  window.addEventListener('pointercancel', release, { capture: true });
  penConfirm.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!penTip) return;
    handleBlockPointerDown(penTip.x, penTip.y);
    if (handleBlockPointerMove(penTip.x, penTip.y)) draw();
  });
  penConfirm.addEventListener('pointerdown', (event) => event.stopPropagation());
}

function placePen() {
  if (!pen || !penTip) return;
  pen.style.left = `${penTip.x}px`;
  pen.style.top = `${penTip.y - PEN_SIZE}px`;
}

/** Hiện / ẩn bút ảo: chỉ trên giao diện cảm ứng, khi đang chọn điểm đầu / điểm cuối của khối. */
function syncPen() {
  const d = state.blockDraft;
  const show = isBlockTool() && isTouchUI() && d && (d.stage === 'start' || d.stage === 'end');
  if (!show) {
    if (pen) pen.hidden = true;
    if (penConfirm) penConfirm.hidden = true;
    return;
  }
  ensurePen();
  if (!pen) return;
  if (!penTip) {
    const canvas = $('plan');
    penTip = { x: (canvas?.clientWidth || 600) / 2, y: (canvas?.clientHeight || 400) / 2 };
  }
  pen.hidden = false;
  penConfirm.hidden = false;
  penConfirm.textContent = d.stage === 'start' ? 'Chọn điểm đầu' : 'Chọn điểm cuối';
  placePen();
  if (handleBlockPointerMove(penTip.x, penTip.y)) requestAnimationFrame(draw);
}

onTouchUI(() => syncPen());
