/**
 * Thư viện Xây dựng (MEP): Bảng điện, Ổ cắm, Ống nước, Chi tiết khác.
 * Mỗi tab cho phép người dùng tự tạo, lưu và quản lý thư viện mẫu riêng trong localStorage.
 */

import { $ } from '../core/dom.js';
import { getAllCatalogModels, isModelVisibleInView } from '../core/modelCatalog.js';
import { parseDrawingSize } from '../core/geometry.js';
import { setNotice, state } from '../core/state.js';
import { formatNumber } from '../core/units.js';

const LIBRARY_STORAGE_KEY = 'mat-bang-studio-construction-lib-v1';

export const CONSTRUCTION_TABS = [
  { id: 'panel_board', label: 'Bảng điện' },
  { id: 'outlet', label: 'Ổ cắm' },
  { id: 'plumbing', label: 'Ống nước' },
  { id: 'other_detail', label: 'Chi tiết khác' },
];

const DEFAULT_LIBRARY = {
  panel_board: [
    { id: 'pb_main', label: 'Tủ điện tổng', code: 'TĐT', w: 0.4, h: 0.2, builtin: true },
    { id: 'pb_sub', label: 'Tủ điện nhánh', code: 'TĐ', w: 0.3, h: 0.15, builtin: true },
  ],
  outlet: [
    { id: 'ol_single', label: 'Ổ cắm đơn', code: 'OC1', w: 0.14, h: 0.1, builtin: true },
    { id: 'ol_double', label: 'Ổ cắm đôi', code: 'OC2', w: 0.2, h: 0.1, builtin: true },
    { id: 'ol_switch', label: 'Công tắc', code: 'CT', w: 0.14, h: 0.1, builtin: true },
  ],
  plumbing: [
    { id: 'pl_supply', label: 'Cấp nước', code: 'CN', w: 0.16, h: 0.16, builtin: true },
    { id: 'pl_drain', label: 'Thoát sàn', code: 'TS', w: 0.16, h: 0.16, builtin: true },
    { id: 'pl_shaft', label: 'Hộp kỹ thuật', code: 'KT', w: 0.35, h: 0.35, builtin: true },
  ],
  other_detail: [
    { id: 'ot_ac', label: 'Cục nóng ĐH', code: 'AC', w: 0.8, h: 0.32, builtin: true },
    { id: 'ot_heater', label: 'Bình nóng lạnh', code: 'BNL', w: 0.5, h: 0.35, builtin: true },
  ],
};

function loadLibrary() {
  try {
    const saved = JSON.parse(localStorage.getItem(LIBRARY_STORAGE_KEY));
    if (saved && typeof saved === 'object') {
      const merged = {};
      for (const tab of CONSTRUCTION_TABS) {
        merged[tab.id] = Array.isArray(saved[tab.id])
          ? saved[tab.id]
          : structuredClone(DEFAULT_LIBRARY[tab.id]);
      }
      return merged;
    }
  } catch {}
  return structuredClone(DEFAULT_LIBRARY);
}

function saveLibrary(lib) {
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(lib));
  } catch {}
}

let library = loadLibrary();
let activeTab = 'panel_board';
let selectCallback = null;

export function getAllConstructionLibraryItems() {
  return CONSTRUCTION_TABS.flatMap((tab) =>
    (library[tab.id] || []).map((item) => ({ ...item, category: tab.id }))
  );
}

export function isConstructionMode(mode) {
  return typeof mode === 'string' && mode.startsWith('con:');
}

export function getConstructionItemMeta(mode) {
  if (!isConstructionMode(mode)) return null;
  const targetId = mode.slice(4);
  for (const tab of CONSTRUCTION_TABS) {
    const found = (library[tab.id] || []).find((it) => it.id === targetId);
    if (found) {
      return { ...found, category: tab.id };
    }
  }
  return null;
}

export function getFirstConstructionMode() {
  const first = (library[activeTab] || [])[0] || (library.panel_board || [])[0];
  return first ? `con:${first.id}` : 'con:pb_main';
}

function renderDockContent() {
  const dock = $('construction-dock');
  if (!dock) return;
  dock.innerHTML = '';

  const tabsBar = document.createElement('div');
  tabsBar.className = 'con-tabs';
  for (const tab of CONSTRUCTION_TABS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = tab.label;
    btn.className = tab.id === activeTab ? 'active' : '';
    btn.onclick = () => {
      activeTab = tab.id;
      renderDockContent();
    };
    tabsBar.append(btn);
  }
  dock.append(tabsBar);

  const list = document.createElement('div');
  list.className = 'con-list';

  const catalogModels = getAllCatalogModels(getAllConstructionLibraryItems());
  const tabItems = catalogModels.filter(
    (m) => m.group === activeTab && isModelVisibleInView(m.key, state.viewMode, m.group)
  );
  const customIds = new Set(
    (library[activeTab] || []).filter((it) => !it.builtin).map((it) => `con:${it.id}`)
  );

  for (const model of tabItems) {
    const row = document.createElement('div');
    row.className = 'con-item-row';

    const btn = document.createElement('button');
    btn.type = 'button';
    const modeKey = model.key;
    btn.id = `mode-${modeKey}`;
    btn.classList.toggle('active', state.mode === modeKey);
    const meta = getConstructionItemMeta(modeKey);
    btn.textContent = `${model.label}${meta?.code ? ` (${meta.code})` : ''}`;
    btn.onclick = () => selectCallback?.(modeKey);
    row.append(btn);

    if (customIds.has(modeKey)) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'con-del-btn';
      del.textContent = '✕';
      del.title = 'Xóa khỏi thư viện';
      del.onclick = () => {
        const rawId = modeKey.slice(4);
        library[activeTab] = library[activeTab].filter((entry) => entry.id !== rawId);
        saveLibrary(library);
        renderDockContent();
      };
      row.append(del);
    }

    list.append(row);
  }
  dock.append(list);

  // Biểu mẫu thêm mẫu mới vào thư viện của tab đang chọn
  const form = document.createElement('form');
  form.className = 'con-add-form';

  const title = document.createElement('h3');
  const currentTabLabel = CONSTRUCTION_TABS.find((t) => t.id === activeTab)?.label || '';
  title.textContent = `+ Thêm vào ${currentTabLabel}`;

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.placeholder = 'Tên chi tiết (VD: Ổ cắm 3 chấu)';
  nameInput.required = true;

  const sizeInput = document.createElement('input');
  sizeInput.type = 'text';
  sizeInput.placeholder = `Dài x Rộng (${state.settings.unit})`;
  sizeInput.value = `${formatNumber(0.2, state.settings)}x${formatNumber(0.15, state.settings)}`;
  sizeInput.required = true;

  const codeInput = document.createElement('input');
  codeInput.type = 'text';
  codeInput.placeholder = 'Ký hiệu ngắn (tuỳ chọn)';

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'primary';
  submitBtn.textContent = 'Lưu thư viện';

  form.onsubmit = (event) => {
    event.preventDefault();
    const label = nameInput.value.trim();
    if (!label) return;

    let parsed;
    try {
      parsed = parseDrawingSize('table', sizeInput.value, state.settings.unit);
    } catch (error) {
      setNotice(error.message);
      return;
    }

    const newItem = {
      id: `custom_${Date.now().toString(36)}`,
      label,
      code: codeInput.value.trim(),
      w: parsed.w,
      h: parsed.h,
      builtin: false,
    };

    library[activeTab] = [...(library[activeTab] || []), newItem];
    saveLibrary(library);
    renderDockContent();
    selectCallback?.(`con:${newItem.id}`);
    setNotice(`Đã lưu "${label}" vào thư viện ${currentTabLabel}.`);
  };

  form.append(title, nameInput, sizeInput, codeInput, submitBtn);
  dock.append(form);
}

/** Khởi tạo dock Xây dựng với 4 tab và khả năng tạo thư viện riêng cho từng loại. */
export function initConstructionDock(onSelectMode) {
  selectCallback = onSelectMode;
  renderDockContent();
}

export function refreshConstructionDockSelection() {
  renderDockContent();
}
