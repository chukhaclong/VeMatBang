const STORAGE_KEY = 'mat-bang-tool-docks-v2';
const HOLD_MS = 450;
const DRAG_THRESHOLD = 8;
const INSET = 4;
const GROUPS = [
  'view-tools', 'edit-tools', 'view3d-controls', 'model-tools', 'block-tools',
];
const EDGES = ['left', 'right', 'top', 'bottom'];
const clamp = (value, max) => Math.max(0, Math.min(value, max));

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
  const minimap = document.getElementById('elevation-minimap');
  let minimapShift = 0;
  const placements = readPlacements();
  let drag;
  let suppressClick;

  function profile() {
    if (sheet.classList.contains('is-narrow')) return 'portrait';
    if (sheet.classList.contains('is-short')) return 'landscape';
    return 'desktop';
  }

  function isFixed(group) {
    return sheet.classList.contains('is-short') && ['model-tools', 'block-tools'].includes(group.id);
  }

  function place(group, x, y) {
    const host = group.offsetParent;
    if (!host) return;
    const base = sheet.getBoundingClientRect();
    const parent = host.getBoundingClientRect();
    group.style.setProperty('--dock-x', `${base.left + x - parent.left - host.clientLeft}px`);
    group.style.setProperty('--dock-y', `${base.top + y - parent.top - host.clientTop}px`);
  }

  function applyPlacement(group) {
    const entry = placements[profile()]?.[group.id];
    if (isFixed(group) || !entry || !EDGES.includes(entry.edge) || !Number.isFinite(entry.along)) {
      group.classList.remove('user-docked');
      delete group.dataset.dockEdge;
      return;
    }
    group.classList.add('user-docked');
    group.dataset.dockEdge = entry.edge;
    if (group.getAttribute('role') === 'toolbar') {
      group.setAttribute('aria-orientation', entry.edge === 'left' || entry.edge === 'right' ? 'vertical' : 'horizontal');
    }
    if (!group.offsetWidth) return;
    const maxX = Math.max(INSET, sheet.clientWidth - group.offsetWidth - INSET);
    const maxY = Math.max(INSET, sheet.clientHeight - group.offsetHeight - INSET);
    const along = clamp(entry.along, 1);
    const x = entry.edge === 'left' ? INSET : entry.edge === 'right' ? maxX : INSET + along * (maxX - INSET);
    const y = entry.edge === 'top' ? INSET : entry.edge === 'bottom' ? maxY : INSET + along * (maxY - INSET);
    place(group, x, y);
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
    group.dataset.dockEdge ||= getComputedStyle(group).flexDirection === 'row' ? 'top' : 'left';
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
    const bounds = sheet.getBoundingClientRect();
    place(group, clamp(event.clientX - bounds.left - drag.offsetX, bounds.width - group.offsetWidth),
      clamp(event.clientY - bounds.top - drag.offsetY, bounds.height - group.offsetHeight));
  }

  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    const { timer, group, active, screenProfile } = drag;
    clearTimeout(timer);
    drag = null;
    if (!active) return;
    group.classList.remove('dock-dragging');
    suppressClick = group;
    if (event.type === 'pointerup' && screenProfile === profile()) {
      const bounds = sheet.getBoundingClientRect();
      const x = clamp(event.clientX - bounds.left, bounds.width);
      const y = clamp(event.clientY - bounds.top, bounds.height);
      const distances = [x, bounds.width - x, y, bounds.height - y];
      const edge = EDGES[distances.indexOf(Math.min(...distances))];
      group.dataset.dockEdge = edge;
      const vertical = edge === 'left' || edge === 'right';
      const size = vertical ? group.offsetHeight : group.offsetWidth;
      const span = vertical ? sheet.clientHeight : sheet.clientWidth;
      const center = vertical ? y : x;
      const available = Math.max(0, span - size - INSET * 2);
      placements[screenProfile] ??= {};
      placements[screenProfile][group.id] = { edge, along: available ? clamp((center - size / 2 - INSET) / available, 1) : 0 };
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
      if (isFixed(group) || drag || !event.isPrimary || event.button !== 0 || event.target.closest('input, select, textarea')) return;
      drag = { group, screenProfile: profile(), id: event.pointerId, x: event.clientX, y: event.clientY, timer: setTimeout(beginDrag, HOLD_MS) };
    });
    for (const type of ['contextmenu', 'selectstart', 'dragstart']) {
      group.addEventListener(type, (event) => event.preventDefault());
    }
    group.addEventListener('click', (event) => {
      if (suppressClick !== group || event.detail === 0) return;
      suppressClick = null;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }
  window.addEventListener('pointermove', move, { passive: false });
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);

  function layout() {
    for (const group of groups) {
      if (group !== drag?.group) applyPlacement(group);
    }
    const topBars = groups.filter((group) =>
      group.id !== 'view-tools' && group !== drag?.group && group.dataset.dockEdge === 'top' && group.offsetWidth);
    sheet.classList.toggle('has-top-action-dock', topBars.length > 0);
    if (!minimap.offsetWidth) return;
    const rect = minimap.getBoundingClientRect();
    const top = rect.top - minimapShift;
    minimapShift = 0;
    for (const group of topBars) {
      const bar = group.getBoundingClientRect();
      if (rect.left >= bar.right || rect.right <= bar.left || top >= bar.bottom) continue;
      const button = group.querySelector('.tool-btn-icon:not([hidden])');
      const height = button?.getBoundingClientRect().height || bar.height;
      minimapShift = Math.max(minimapShift, Math.min(height, bar.bottom - top));
    }
    minimap.style.setProperty('--dock-clearance-shift', `${minimapShift}px`);
  }
  const observer = new ResizeObserver(layout);
  observer.observe(sheet);
  const visibility = new MutationObserver(layout);
  for (const group of [...groups, minimap]) {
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
