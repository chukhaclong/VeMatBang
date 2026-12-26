/**
 * Quản lý danh mục toàn bộ Model 2D, phân loại vào nút công cụ
 * và phân loại chế độ hiển thị (Mặt bằng / Tường / Cả hai).
 */

import { DOOR_ITEMS, FURNITURE_CATEGORIES, MODES, SYMBOLS } from './config.js';

const CATALOG_STORAGE_KEY = 'mat-bang-studio-model-catalog-v1';
const CUSTOM_MODELS_KEY = 'mat-bang-studio-custom-models-v1';
const LAYER_VISIBILITY_KEY = 'mat-bang-studio-layers-v1';

export const MODEL_GROUPS = [
  { id: 'door', label: 'Cửa', dock: 'door' },
  { id: 'stairs', label: 'Cầu thang', dock: 'direct' },
  { id: 'living', label: 'Nội thất · Phòng khách', dock: 'furniture' },
  { id: 'kitchen', label: 'Nội thất · Phòng bếp', dock: 'furniture' },
  { id: 'bedroom', label: 'Nội thất · Phòng ngủ', dock: 'furniture' },
  { id: 'panel_board', label: 'Xây dựng · Bảng điện', dock: 'construction' },
  { id: 'outlet', label: 'Xây dựng · Ổ cắm', dock: 'construction' },
  { id: 'plumbing', label: 'Xây dựng · Ống nước', dock: 'construction' },
  { id: 'other_detail', label: 'Xây dựng · Chi tiết khác', dock: 'construction' },
];

const DEFAULT_WALL_FRIENDLY = new Set([
  'door',
  'window',
  'tv_stand',
  'deco_wall',
  'upper_kitchen',
  'lower_kitchen',
  'wine_cabinet',
  'wardrobe',
]);

function buildDefaultCatalog() {
  const entries = {};

  for (const key of DOOR_ITEMS) {
    entries[key] = {
      key,
      label: MODES[key],
      group: 'door',
      visibility: 'both',
      w: SYMBOLS[key][0],
      h: SYMBOLS[key][1],
    };
  }

  entries.stairs = {
    key: 'stairs',
    label: MODES.stairs,
    group: 'stairs',
    visibility: 'plan',
    w: SYMBOLS.stairs[0],
    h: SYMBOLS.stairs[1],
  };

  for (const cat of FURNITURE_CATEGORIES) {
    for (const key of cat.items) {
      entries[key] = {
        key,
        label: MODES[key],
        group: cat.id,
        visibility: DEFAULT_WALL_FRIENDLY.has(key) ? 'both' : 'plan',
        w: SYMBOLS[key][0],
        h: SYMBOLS[key][1],
      };
    }
  }

  return entries;
}

function loadCatalogOverrides() {
  try {
    const saved = JSON.parse(localStorage.getItem(CATALOG_STORAGE_KEY));
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function saveCatalogOverrides(overrides) {
  try {
    localStorage.setItem(CATALOG_STORAGE_KEY, JSON.stringify(overrides));
  } catch {}
}

let overrides = loadCatalogOverrides();

function loadCustomModels() {
  try {
    const saved = JSON.parse(localStorage.getItem(CUSTOM_MODELS_KEY));
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function saveCustomModels(list) {
  try {
    localStorage.setItem(CUSTOM_MODELS_KEY, JSON.stringify(list));
  } catch {}
}

let customModels = loadCustomModels();

function loadLayerVisibility() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYER_VISIBILITY_KEY));
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function saveLayerVisibility(map) {
  try {
    localStorage.setItem(LAYER_VISIBILITY_KEY, JSON.stringify(map));
  } catch {}
}

let layerVisibility = loadLayerVisibility();

export function getDefaultLayerForGroup(groupId) {
  return MODEL_GROUPS.find((g) => g.id === groupId)?.label || 'Khác';
}

export function isLayerVisible(layerName) {
  if (!layerName) return true;
  return layerVisibility[layerName] !== false;
}

export function setLayerVisible(layerName, visible) {
  layerVisibility[layerName] = Boolean(visible);
  saveLayerVisibility(layerVisibility);
}

export function getItemLayer(item) {
  if (!item) return 'Khác';
  if (item.type === 'wall' || item.type === 'wall_block' || item.type === 'column' || item.type === 'dimension') return 'Tường';
  if (item.type === 'wall_item') {
    const key = item.modelType === 'construction' ? `con:${item.code || item.label}` : item.modelType;
    return getModelConfig(key, item.category || 'other_detail', item.label).layer;
  }
  if (item.type === 'construction') {
    return getModelConfig(`con:${item.code || item.label}`, item.category || 'other_detail', item.label).layer;
  }
  return getModelConfig(item.type, 'other_detail', item.label).layer;
}

export function getAllLayers(constructionItems = [], items = []) {
  const layers = new Set(['Tường']);
  for (const m of getAllCatalogModels(constructionItems)) {
    if (m.layer) layers.add(m.layer);
  }
  for (const it of items) {
    layers.add(getItemLayer(it));
  }
  return [...layers].map((name) => ({
    name,
    visible: isLayerVisible(name),
    count: items.filter((it) => getItemLayer(it) === name).length,
  }));
}

export function isCustomModelKey(key) {
  return typeof key === 'string' && key.startsWith('custom:');
}

function computeVisibility(planEnabled, wallEnabled) {
  if (planEnabled && wallEnabled) return 'both';
  if (planEnabled) return 'plan';
  if (wallEnabled) return 'wall';
  return 'none';
}

function getDefaultElevationHeight(key) {
  if (key === 'door') return 2.1;
  if (key === 'window') return 1.2;
  if (key === 'tv_stand' || key === 'lower_kitchen') return 0.75;
  if (key === 'upper_kitchen') return 0.7;
  if (key === 'wardrobe' || key === 'wine_cabinet' || key === 'deco_wall') return 2.2;
  return 0.8;
}

/** Lấy cấu hình phân loại (group, visibility, w, h, c, planDxf, wallDxf) của một model key. */
export function getModelConfig(key, fallbackGroup = 'other_detail', fallbackLabel = '', fallbackSize = [0.4, 0.4, 0.8]) {
  const defaults = buildDefaultCatalog();
  const customEntry = customModels.find((m) => m.key === key);
  const rawBase = defaults[key] || customEntry || {
    key,
    label: fallbackLabel || MODES[key] || key,
    group: fallbackGroup,
    visibility: key.startsWith('con:') ? 'both' : 'plan',
    w: fallbackSize[0],
    h: fallbackSize[1],
    c: fallbackSize[2] ?? getDefaultElevationHeight(key),
  };
  const custom = overrides[key] || {};
  const merged = {
    ...rawBase,
    c: rawBase.c ?? getDefaultElevationHeight(key),
    layer: rawBase.layer ?? (rawBase.parentKey ? getModelConfig(rawBase.parentKey).layer : rawBase.label) ?? getDefaultLayerForGroup(rawBase.group),
    ...custom,
  };
  const planEnabled =
    custom.planEnabled ?? (merged.visibility === 'plan' || merged.visibility === 'both');
  const wallEnabled =
    custom.wallEnabled ?? (merged.visibility === 'wall' || merged.visibility === 'both');
  return {
    ...merged,
    layer: merged.layer || merged.label || getDefaultLayerForGroup(merged.group),
    planEnabled,
    wallEnabled,
    visibility: computeVisibility(planEnabled, wallEnabled),
  };
}

/** Cập nhật phân loại nút, chế độ hiển thị, kích thước DxRxC hoặc model DXF. */
export function updateModelConfig(key, patch) {
  const current = getModelConfig(key);
  const planEnabled = patch.planEnabled ?? current.planEnabled;
  const wallEnabled = patch.wallEnabled ?? current.wallEnabled;
  overrides[key] = {
    ...(overrides[key] || {}),
    ...patch,
    planEnabled,
    wallEnabled,
    visibility: computeVisibility(planEnabled, wallEnabled),
  };
  saveCatalogOverrides(overrides);
}

/** Thêm một model / kiểu mới (ví dụ nhập từ file .skp / .dxf) vào danh mục. */
export function addCustomModel({ label, group = 'other_detail', parentKey = null, layer = null, w = 0.8, h = 0.6, c = 0.8, planEnabled = true, wallEnabled = true, planDxf = null, wallDxf = null, isoDxf = null, mesh3d = null }) {
  const key = `custom:${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    key,
    label: label || 'Model 3D',
    group,
    parentKey,
    layer: layer || label || getDefaultLayerForGroup(group),
    w,
    h,
    c,
    planEnabled,
    wallEnabled,
    visibility: computeVisibility(planEnabled, wallEnabled),
    planDxf,
    wallDxf,
    isoDxf,
    mesh3d,
  };
  customModels = [...customModels, entry];
  saveCustomModels(customModels);
  return entry;
}

export function renameCustomModel(key, nextLabel) {
  const label = (nextLabel || '').trim();
  if (!label) return;
  customModels = customModels.map((m) => (m.key === key ? { ...m, label } : m));
  saveCustomModels(customModels);
}

export function removeCustomModel(key) {
  customModels = customModels.filter((m) => m.key !== key);
  saveCustomModels(customModels);
  if (overrides[key]) {
    delete overrides[key];
    saveCatalogOverrides(overrides);
  }
}

/** Kiểm tra model có được phép hiển thị ở chế độ hiện tại (`plan` hoặc `wall`) hay không. */
export function isModelVisibleInView(key, viewMode, fallbackGroup = 'other_detail') {
  const { planEnabled, wallEnabled } = getModelConfig(key, fallbackGroup);
  return viewMode === 'wall' ? Boolean(wallEnabled) : Boolean(planEnabled);
}

/** Trả về toàn bộ danh sách model (mặc định + thư viện xây dựng + model nhập DXF) để hiển thị trong bảng Cài đặt. */
export function getAllCatalogModels(constructionItems = []) {
  const defaults = buildDefaultCatalog();
  const list = Object.keys(defaults).map((key) => getModelConfig(key));

  for (const item of constructionItems) {
    const key = `con:${item.id}`;
    list.push(
      getModelConfig(key, item.category, item.label, [item.w, item.h, 0.4])
    );
  }

  for (const entry of customModels) {
    list.push(getModelConfig(entry.key, entry.group, entry.label, [entry.w, entry.h, entry.c]));
  }

  return list;
}
