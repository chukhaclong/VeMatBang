const STORAGE_KEY = 'mat-bang-tool-docks-v3';
const HOLD_MS = 350;
const DRAG_THRESHOLD = 8;
const INSET = 4;
const GAP = 4;
const SNAP_THRESHOLD = 14;
const EDGE_SNAP = 12;

const GROUPS = [
  'view-tools',
  'edit-tools',
  'view3d-controls',
  'model-tools',
  'block-tools',
  'wall-quick-controls',
  'elevation-minimap',
];

const ORIENTABLE_GROUPS = new Set([
  'view-tools',
  'edit-tools',
  'view3d-controls',
  'model-tools',
  'block-tools',
]);

const EDGES = ['left', 'right', 'top', 'bottom'];
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

/** Kiểm tra 2 khung hình chữ nhật có chồng / đè lên nhau (kèm khe hở tối thiểu `pad`) hay không. */
export function rectsOverlap(a, b, pad = GAP) {
  const eps = 0.5;
  return (
    a.x < b.x + b.w + pad - eps &&
    a.x + a.w + pad - eps > b.x &&
    a.y < b.y + b.h + pad - eps &&
    a.y + a.h + pad - eps > b.y
  );
}

/**
 * Bắt dính từ tính vào các cụm nút lân cận và 4 cạnh màn hình.
 * Trả về { x, y, snappedToNeighbor }.
 */
export function snapDockPosition(x, y, w, h, others, sheetW, sheetH) {
  const maxX = Math.max(INSET, sheetW - w - INSET);
  const maxY = Math.max(INSET, sheetH - h - INSET);
  let sx = clamp(x, INSET, maxX);
  let sy = clamp(y, INSET, maxY);
  let bestDx = SNAP_THRESHOLD + 1;
  let bestDy = SNAP_THRESHOLD + 1;
  let snappedX = false;
  let snappedY = false;

  // Bắt dính mép màn hình
  if (Math.abs(sx - INSET) <= EDGE_SNAP) {
    bestDx = Math.abs(sx - INSET);
    sx = INSET;
  } else if (Math.abs(sx - maxX) <= EDGE_SNAP) {
    bestDx = Math.abs(sx - maxX);
    sx = maxX;
  }
  if (Math.abs(sy - INSET) <= EDGE_SNAP) {
    bestDy = Math.abs(sy - INSET);
    sy = INSET;
  } else if (Math.abs(sy - maxY) <= EDGE_SNAP) {
    bestDy = Math.abs(sy - maxY);
    sy = maxY;
  }

  // Bắt dính với các cụm nút khác (sát cạnh nhau với khe GAP, hoặc thẳng hàng mép)
  for (const o of others) {
    const nearY = y < o.y + o.h + SNAP_THRESHOLD + 24 && y + h > o.y - SNAP_THRESHOLD - 24;
    if (nearY) {
      const xCandidates = [
        o.x + o.w + GAP, // sát bên phải cụm o
        o.x - w - GAP,   // sát bên trái cụm o
        o.x,             // thẳng mép trái
        o.x + o.w - w,   // thẳng mép phải
      ];
      for (const cand of xCandidates) {
        if (cand < INSET - 0.5 || cand > maxX + 0.5) continue;
        const d = Math.abs(x - cand);
        if (d <= SNAP_THRESHOLD && d < bestDx) {
          bestDx = d;
          sx = clamp(cand, INSET, maxX);
          snappedX = true;
        }
      }
    }

    const nearX = x < o.x + o.w + SNAP_THRESHOLD + 24 && x + w > o.x - SNAP_THRESHOLD - 24;
    if (nearX) {
      const yCandidates = [
        o.y + o.h + GAP, // sát bên dưới cụm o
        o.y - h - GAP,   // sát bên trên cụm o
        o.y,             // thẳng mép trên
        o.y + o.h - h,   // thẳng mép dưới
      ];
      for (const cand of yCandidates) {
        if (cand < INSET - 0.5 || cand > maxY + 0.5) continue;
        const d = Math.abs(y - cand);
        if (d <= SNAP_THRESHOLD && d < bestDy) {
          bestDy = d;
          sy = clamp(cand, INSET, maxY);
          snappedY = true;
        }
      }
    }
  }

  return { x: sx, y: sy, snappedToNeighbor: snappedX || snappedY };
}

/**
 * Tìm vị trí gần (targetX, targetY) nhất trong khung [INSET..maxX]×[INSET..maxY]
 * đảm bảo KHÔNG chồng / đè lên bất kỳ cụm nút nào trong `others`.
 */
export function resolveNoOverlap(targetX, targetY, w, h, others, sheetW, sheetH) {
  const maxX = Math.max(INSET, sheetW - w - INSET);
  const maxY = Math.max(INSET, sheetH - h - INSET);
  const tx = clamp(targetX, INSET, maxX);
  const ty = clamp(targetY, INSET, maxY);

  const isFree = (cx, cy) => {
    if (cx < INSET - 0.5 || cx > maxX + 0.5 || cy < INSET - 0.5 || cy > maxY + 0.5) return false;
    const box = { x: cx, y: cy, w, h };
    for (const o of others) {
      if (rectsOverlap(box, o, GAP)) return false;
    }
    return true;
  };

  if (isFree(tx, ty)) return { x: tx, y: ty, moved: false };

  // Tập ứng viên xung quanh 4 cạnh & các góc thẳng hàng của tất cả cụm đang có
  const candidates = [];
  const xs = new Set([INSET, maxX, tx]);
  const ys = new Set([INSET, maxY, ty]);

  for (const o of others) {
    const left = o.x - w - GAP;
    const right = o.x + o.w + GAP;
    const above = o.y - h - GAP;
    const below = o.y + o.h + GAP;

    candidates.push(
      [left, ty],
      [right, ty],
      [tx, above],
      [tx, below],
      [left, o.y],
      [left, o.y + o.h - h],
      [right, o.y],
      [right, o.y + o.h - h],
      [o.x, above],
      [o.x + o.w - w, above],
      [o.x, below],
      [o.x + o.w - w, below]
    );
    xs.add(left);
    xs.add(right);
    xs.add(o.x);
    xs.add(o.x + o.w - w);
    ys.add(above);
    ys.add(below);
    ys.add(o.y);
    ys.add(o.y + o.h - h);
  }

  // Kết hợp giao điểm lưới các mép hiện có để xử lý góc chật có 3+ cụm
  for (const cx of xs) {
    for (const cy of ys) {
      candidates.push([cx, cy]);
    }
  }

  let best = null;
  let bestDist = Infinity;
  for (const [rawX, rawY] of candidates) {
    const cx = clamp(rawX, INSET, maxX);
    const cy = clamp(rawY, INSET, maxY);
    if (!isFree(cx, cy)) continue;
    const d = Math.hypot(cx - tx, cy - ty);
    if (d < bestDist) {
      bestDist = d;
      best = { x: cx, y: cy, moved: true };
    }
  }
  if (best) return best;

  // Dự phòng quét lưới bước 16px nếu khung quá chật
  const step = 16;
  for (let cy = INSET; cy <= maxY; cy += step) {
    for (let cx = INSET; cx <= maxX; cx += step) {
      if (!isFree(cx, cy)) continue;
      const d = Math.hypot(cx - tx, cy - ty);
      if (d < bestDist) {
        bestDist = d;
        best = { x: cx, y: cy, moved: true };
      }
    }
  }

  return best || { x: tx, y: ty, moved: false };
}

function readPlacements() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

export function initToolDock() {
  const sheet = document.getElementById('sheet');
  if (!sheet) return;
  const groups = GROUPS.map((id) => document.getElementById(id)).filter(Boolean);
  const placements = readPlacements();
  let drag = null;
  let suppressClick = null;
  let layingOut = false;

  function profile() {
    if (sheet.classList.contains('is-narrow')) return 'portrait';
    if (sheet.classList.contains('is-short')) return 'landscape';
    return 'desktop';
  }

  function isVisible(el) {
    return Boolean(el && !el.hidden && el.offsetWidth > 0 && el.offsetHeight > 0);
  }

  function getRectInSheet(el) {
    const base = sheet.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return {
      x: r.left - base.left,
      y: r.top - base.top,
      w: r.width,
      h: r.height,
    };
  }

  function getOtherRects(excludeEl) {
    const out = [];
    for (const g of groups) {
      if (g === excludeEl || !isVisible(g)) continue;
      out.push(getRectInSheet(g));
    }
    return out;
  }

  function setOrientation(group, edge) {
    if (!ORIENTABLE_GROUPS.has(group.id)) {
      delete group.dataset.dockEdge;
      return;
    }
    group.dataset.dockEdge = edge;
    if (group.getAttribute('role') === 'toolbar') {
      group.setAttribute(
        'aria-orientation',
        edge === 'left' || edge === 'right' ? 'vertical' : 'horizontal'
      );
    }
  }

  function place(group, x, y) {
    const host = group.offsetParent;
    if (!host) return;
    const base = sheet.getBoundingClientRect();
    const parent = host.getBoundingClientRect();
    group.style.setProperty('--dock-x', `${base.left + x - parent.left - host.clientLeft}px`);
    group.style.setProperty('--dock-y', `${base.top + y - parent.top - host.clientTop}px`);
  }

  function applySavedPlacement(group) {
    const entry = placements[profile()]?.[group.id];
    delete group.dataset.autoNudged;
    if (!entry || (!Number.isFinite(entry.rx) && !Number.isFinite(entry.along))) {
      group.classList.remove('user-docked');
      delete group.dataset.dockEdge;
      group.style.removeProperty('--dock-x');
      group.style.removeProperty('--dock-y');
      return false;
    }
    group.classList.add('user-docked');
    const edge = EDGES.includes(entry.edge) ? entry.edge : 'top';
    setOrientation(group, edge);
    if (!isVisible(group)) return true;
    const maxX = Math.max(INSET, sheet.clientWidth - group.offsetWidth - INSET);
    const maxY = Math.max(INSET, sheet.clientHeight - group.offsetHeight - INSET);
    const rx = clamp(Number.isFinite(entry.rx) ? entry.rx : 0, 0, 1);
    const ry = clamp(Number.isFinite(entry.ry) ? entry.ry : 0, 0, 1);
    const x = INSET + rx * (maxX - INSET);
    const y = INSET + ry * (maxY - INSET);
    place(group, x, y);
    return true;
  }

  function computeEdgeForPosition(group, x, y, w, h, sheetW, sheetH) {
    if (!ORIENTABLE_GROUPS.has(group.id)) return 'top';
    const nearLeft = x <= INSET + EDGE_SNAP + 2;
    const nearRight = x + w >= sheetW - INSET - EDGE_SNAP - 2;
    const nearTop = y <= INSET + EDGE_SNAP + 2;
    const nearBottom = y + h >= sheetH - INSET - EDGE_SNAP - 2;
    if ((nearLeft || nearRight) && !nearTop && !nearBottom) {
      return nearLeft ? 'left' : 'right';
    }
    if (nearBottom) return 'bottom';
    return 'top';
  }

  function beginDrag() {
    if (!drag) return;
    const { group, id, x, y } = drag;
    const bounds = group.getBoundingClientRect();
    const canvas = sheet.getBoundingClientRect();
    drag.active = true;
    drag.offsetX = x - bounds.left;
    drag.offsetY = y - bounds.top;
    group.classList.add('user-docked', 'dock-dragging');
    if (ORIENTABLE_GROUPS.has(group.id)) {
      const curEdge =
        group.dataset.dockEdge ||
        (getComputedStyle(group).flexDirection === 'column' ? 'left' : 'top');
      setOrientation(group, curEdge);
    }
    place(group, bounds.left - canvas.left, bounds.top - canvas.top);
    group.setPointerCapture?.(id);
  }

  function move(event) {
    if (drag?.id !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > DRAG_THRESHOLD) {
        clearTimeout(drag.timer);
        drag = null;
      }
      return;
    }
    event.preventDefault();
    const { group } = drag;
    const canvas = sheet.getBoundingClientRect();
    const sheetW = sheet.clientWidth;
    const sheetH = sheet.clientHeight;

    let w = group.offsetWidth;
    let h = group.offsetHeight;
    let rawX = clamp(event.clientX - canvas.left - drag.offsetX, INSET, Math.max(INSET, sheetW - w - INSET));
    let rawY = clamp(event.clientY - canvas.top - drag.offsetY, INSET, Math.max(INSET, sheetH - h - INSET));

    // Tự đổi hướng ngang/dọc khi kéo sát mép trái/phải của màn hình
    if (ORIENTABLE_GROUPS.has(group.id)) {
      const nextEdge = computeEdgeForPosition(group, rawX, rawY, w, h, sheetW, sheetH);
      if (group.dataset.dockEdge !== nextEdge) {
        setOrientation(group, nextEdge);
        w = group.offsetWidth;
        h = group.offsetHeight;
        drag.offsetX = clamp(drag.offsetX, 8, Math.max(8, w - 8));
        drag.offsetY = clamp(drag.offsetY, 8, Math.max(8, h - 8));
        rawX = clamp(event.clientX - canvas.left - drag.offsetX, INSET, Math.max(INSET, sheetW - w - INSET));
        rawY = clamp(event.clientY - canvas.top - drag.offsetY, INSET, Math.max(INSET, sheetH - h - INSET));
      }
    }

    const others = getOtherRects(group);
    const snapped = snapDockPosition(rawX, rawY, w, h, others, sheetW, sheetH);
    const resolved = resolveNoOverlap(snapped.x, snapped.y, w, h, others, sheetW, sheetH);
    group.classList.toggle('dock-snapped', snapped.snappedToNeighbor && !resolved.moved);
    drag.lastPos = { x: resolved.x, y: resolved.y };
    place(group, resolved.x, resolved.y);
  }

  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    const { timer, group, active, screenProfile, lastPos } = drag;
    clearTimeout(timer);
    drag = null;
    if (!active) return;
    group.classList.remove('dock-dragging', 'dock-snapped');
    suppressClick = group;

    if (event.type === 'pointerup' && screenProfile === profile()) {
      const sheetW = sheet.clientWidth;
      const sheetH = sheet.clientHeight;
      const rect = getRectInSheet(group);
      const startX = lastPos ? lastPos.x : rect.x;
      const startY = lastPos ? lastPos.y : rect.y;
      const others = getOtherRects(group);
      const snapped = snapDockPosition(startX, startY, rect.w, rect.h, others, sheetW, sheetH);
      const resolved = resolveNoOverlap(snapped.x, snapped.y, rect.w, rect.h, others, sheetW, sheetH);
      const edge = computeEdgeForPosition(group, resolved.x, resolved.y, rect.w, rect.h, sheetW, sheetH);
      setOrientation(group, edge);
      const w = group.offsetWidth;
      const h = group.offsetHeight;
      const finalPos = resolveNoOverlap(resolved.x, resolved.y, w, h, others, sheetW, sheetH);
      place(group, finalPos.x, finalPos.y);

      const maxX = Math.max(INSET, sheetW - w - INSET);
      const maxY = Math.max(INSET, sheetH - h - INSET);
      const rx = maxX > INSET ? clamp((finalPos.x - INSET) / (maxX - INSET), 0, 1) : 0;
      const ry = maxY > INSET ? clamp((finalPos.y - INSET) / (maxY - INSET), 0, 1) : 0;
      placements[screenProfile] ??= {};
      placements[screenProfile][group.id] = { edge, rx, ry };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(placements));
      } catch {
        // Tiếp tục dùng vị trí đã đặt trong phiên hiện tại.
      }
    }
    layout();
  }

  for (const group of groups) {
    group.classList.add('dock-movable');
    group.addEventListener('pointerdown', (event) => {
      suppressClick = null;
      if (drag || !event.isPrimary || event.button !== 0 || event.target.closest('input, select, textarea')) return;
      drag = {
        group,
        screenProfile: profile(),
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timer: setTimeout(beginDrag, HOLD_MS),
      };
    });
    for (const type of ['contextmenu', 'selectstart', 'dragstart']) {
      group.addEventListener(type, (event) => event.preventDefault());
    }
    group.addEventListener(
      'click',
      (event) => {
        if (suppressClick !== group || event.detail === 0) return;
        suppressClick = null;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true
    );
  }

  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);

  function layout() {
    if (layingOut) return;
    layingOut = true;
    try {
      const sheetW = sheet.clientWidth;
      const sheetH = sheet.clientHeight;
      if (!sheetW || !sheetH) return;

      // 1. Áp dụng vị trí người dùng đã lưu (hoặc reset về mặc định CSS)
      const userSavedSet = new Set();
      for (const group of groups) {
        if (group === drag?.group) continue;
        if (applySavedPlacement(group)) userSavedSet.add(group);
      }

      const topBars = groups.filter(
        (group) =>
          group.id !== 'view-tools' &&
          group.id !== 'elevation-minimap' &&
          group !== drag?.group &&
          group.classList.contains('user-docked') &&
          group.dataset.dockEdge === 'top' &&
          isVisible(group)
      );
      sheet.classList.toggle('has-top-action-dock', topBars.length > 0);

      // 2. Đảm bảo KHÔNG có 2 cụm nút hiển thị nào chồng / đè lên nhau
      const visibleGroups = groups.filter((g) => g !== drag?.group && isVisible(g));
      // Ưu tiên giữ vị trí các cụm người dùng đã đặt trước, sau đó tới các cụm mặc định
      visibleGroups.sort((a, b) => Number(userSavedSet.has(b)) - Number(userSavedSet.has(a)));

      const placedRects = [];
      for (const group of visibleGroups) {
        const rect = getRectInSheet(group);
        const resolved = resolveNoOverlap(rect.x, rect.y, rect.w, rect.h, placedRects, sheetW, sheetH);
        if (resolved.moved) {
          if (!group.classList.contains('user-docked')) {
            group.classList.add('user-docked');
            group.dataset.autoNudged = '1';
          }
          place(group, resolved.x, resolved.y);
          placedRects.push({ x: resolved.x, y: resolved.y, w: rect.w, h: rect.h });
        } else {
          placedRects.push(rect);
        }
      }
    } finally {
      layingOut = false;
    }
  }

  const observer = new ResizeObserver(layout);
  observer.observe(sheet);
  const visibility = new MutationObserver(layout);
  for (const group of groups) {
    observer.observe(group);
    visibility.observe(group, { attributeFilter: ['hidden'] });
  }
  let lastProfile = profile();
  new MutationObserver(() => {
    const current = profile();
    if (current === lastProfile) return;
    lastProfile = current;
    layout();
  }).observe(sheet, { attributeFilter: ['class'] });

  layout();
}
