/**
 * Quản lý hộp thoại Cài đặt và lưu các tùy chọn.
 */

import { $ } from '../core/dom.js';
import { parseDxfModel } from '../core/dxfImport.js';
import { parseDaeText, parseObjText, parseSkpBuffer } from '../core/skpImport.js';
import {
  addCustomModel,
  getAllCatalogModels,
  isCustomModelKey,
  MODEL_GROUPS,
  removeCustomModel,
  renameCustomModel,
  updateModelConfig,
} from '../core/modelCatalog.js';
import { onSync, setCoords, setNotice, state, sync } from '../core/state.js';
import { saveSettings } from '../core/storage.js';
import { formatNumber, metersToUnit, unitToMeters } from '../core/units.js';
import { draw, drawElevationOpening, renderItem } from '../canvas/renderer.js';
import { getAllConstructionLibraryItems } from './constructionLibrary.js';
import { syncSizeInputForMode } from './wallBuilder.js';

let catalogChangeHandler = null;

function showSettingsNotice(msg, isError = false) {
  setNotice(msg);
  const el = $('settings-notice');
  if (el) {
    el.textContent = msg || '';
    el.classList.toggle('is-error', Boolean(isError));
  }
}

const controlProfiles = ['desktop', 'portrait', 'landscape'];
const controlSizes = ['tool', 'direction', 'keypad'];

function syncControlSizes() {
  const mapSize = Math.max(112, Math.min(224, Number(state.settings.minimapSize) || 164));
  $('minimap-size').value = mapSize;
  $('minimap-size-value').textContent = `${mapSize} px`;
  $('sheet').style.setProperty('--minimap-size', `${mapSize}px`);
  const baseSize = state.settings.toolBaseSize;
  $('tool-base-size').value = baseSize;
  document.body.style.setProperty('--tool-base-size', `${baseSize}px`);
  const selected = $('control-size-profile').value;
  for (const profile of controlProfiles) {
    for (const control of controlSizes) {
      const saved = state.settings.controlSizes?.[profile]?.[control];
      const field = $(`${control}-size`);
      const percent = Number.isFinite(saved)
        ? Math.min(Number(field.max), Math.max(Number(field.min), saved))
        : control === 'direction' ? 150 : 100;
      document.body.style.setProperty(`--${profile}-${control}-scale`, String(percent / 100));
      if (profile === selected) {
        field.value = percent;
        $(`${control}-size-value`).textContent = `${percent}%`;
      }
    }
  }
}

function initControlSizes() {
  const minimap = $('minimap-size');
  minimap.addEventListener('input', () => {
    state.settings = { ...state.settings, minimapSize: Number(minimap.value) };
    syncControlSizes();
  });
  minimap.addEventListener('change', () => saveSettings(state.settings));
  const baseSize = $('tool-base-size');
  baseSize.addEventListener('change', () => {
    const size = Number(baseSize.value);
    if (!baseSize.value.trim() || !Number.isFinite(size)) return syncControlSizes();
    updateSetting({ toolBaseSize: Math.round(Math.min(56, Math.max(28, size))) });
    syncControlSizes();
  });
  const profileSelect = $('control-size-profile');
  profileSelect.addEventListener('change', syncControlSizes);
  for (const control of controlSizes) {
    const field = $(`${control}-size`);
    field.addEventListener('input', () => {
      const profile = profileSelect.value;
      const sizes = state.settings.controlSizes;
      state.settings = {
        ...state.settings,
        controlSizes: { ...sizes, [profile]: { ...sizes?.[profile], [control]: Number(field.value) } },
      };
      syncControlSizes();
    });
    field.addEventListener('change', () => saveSettings(state.settings));
  }
  syncControlSizes();
  onSync(syncControlSizes);
}

const floatingPanels = [
  ['minimap-opacity', 'minimapOpacity', 'elevation-minimap'],
  ['direction-opacity', 'directionOpacity', 'draw-directions-panel'],
  ['keypad-opacity', 'keypadOpacity', 'draw-keypad-panel'],
];

function syncPanelOpacity() {
  for (const [id, key, panelId] of floatingPanels) {
    const saved = state.settings[key];
    const percent = Number.isFinite(saved) ? Math.round(Math.min(100, Math.max(10, saved))) : 50;
    $(id).value = String(percent);
    $(`${id}-value`).textContent = `${percent}%`;
    $(panelId).style.setProperty('--idle-panel-opacity', String(percent / 100));
  }
}

function initPanelOpacity() {
  for (const [id, key, panelId] of floatingPanels) {
    const field = $(id);
    field.addEventListener('input', () => {
      state.settings = { ...state.settings, [key]: Number(field.value) };
      syncPanelOpacity();
    });
    field.addEventListener('change', () => saveSettings(state.settings));

    const panel = $(panelId);
    let fadeTimer;
    const showPanel = () => {
      clearTimeout(fadeTimer);
      panel.classList.add('panel-in-use');
      fadeTimer = setTimeout(() => panel.classList.remove('panel-in-use'), 900);
    };
    panel.addEventListener('pointerdown', showPanel);
    panel.addEventListener('click', showPanel);
    panel.addEventListener('input', showPanel);
  }
  syncPanelOpacity();
  onSync(syncPanelOpacity);
}

async function readImportedModelFile(file) {
  const name = file.name || 'Model';
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'skp') {
    return parseSkpBuffer(await file.arrayBuffer(), name);
  }
  if (ext === 'obj') {
    return parseObjText(await file.text(), name);
  }
  if (ext === 'dae') {
    return parseDaeText(await file.text(), name);
  }
  const dxf = parseDxfModel(await file.text(), name);
  return {
    label: dxf.label,
    w: dxf.w,
    h: dxf.h,
    c: dxf.c,
    planDxf: dxf,
    wallDxf: dxf,
  };
}
let activeModelSubTab = 'door';
let activeFurnitureRoom = 'living';

const MODEL_SUBTAB_GROUPS = {
  door: ['door'],
  furniture: ['living', 'kitchen', 'bedroom'],
  construction: ['panel_board', 'outlet', 'plumbing', 'other_detail'],
  other: ['stairs'],
};

export function onModelCatalogChange(fn) {
  catalogChangeHandler = fn;
}

function syncUnitDependentFields() {
  const { unit, gridSpacing, wallThickness, wallHeight, dimOffset } = state.settings;

  const gridLabel = $('grid-spacing-label');
  const gridInput = $('grid-spacing');
  if (gridLabel) gridLabel.textContent = `Khoảng cách lưới (${unit})`;
  if (gridInput) gridInput.value = String(Number(metersToUnit(gridSpacing ?? 0.25, unit).toFixed(4)));

  const thicknessLabel = $('wall-thickness-label');
  const thicknessInput = $('wall-thickness');
  if (thicknessLabel) thicknessLabel.textContent = `Độ dày mặc định (${unit})`;
  if (thicknessInput) thicknessInput.value = String(Number(metersToUnit(wallThickness, unit).toFixed(4)));

  const heightLabel = $('wall-height-label');
  const heightInput = $('wall-height');
  if (heightLabel) heightLabel.textContent = `Chiều cao tường mặc định (${unit})`;
  if (heightInput) heightInput.value = String(Number(metersToUnit(wallHeight, unit).toFixed(4)));

  const offsetLabel = $('dim-offset-label');
  const offsetInput = $('dim-offset');
  if (offsetLabel) offsetLabel.textContent = `Khoảng hở chân dim (${unit})`;
  if (offsetInput) offsetInput.value = String(Number(metersToUnit(dimOffset, unit).toFixed(4)));
}

function drawDxfPreview(ctx, dxf, w, h) {
  if (!dxf?.shapes) return;
  ctx.save();
  ctx.strokeStyle = '#25423b';
  ctx.lineWidth = Math.max(0.02, 1.2 / 30);
  for (const [x1, y1, x2, y2] of dxf.shapes.lines || []) {
    ctx.beginPath();
    ctx.moveTo(x1 * w, y1 * h);
    ctx.lineTo(x2 * w, y2 * h);
    ctx.stroke();
  }
  for (const pts of dxf.shapes.polylines || []) {
    if (pts.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * w, pts[0][1] * h);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * w, pts[i][1] * h);
    ctx.stroke();
  }
  for (const [cx, cy, rx, ry] of dxf.shapes.circles || []) {
    ctx.beginPath();
    ctx.arc(cx * w, cy * h, Math.max(0.02, ((rx + ry) / 2) * Math.min(w, h)), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawIsoModelPreview(canvas, model) {
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;
  const cw = canvas.width;
  const ch = canvas.height;
  ctx.clearRect?.(0, 0, cw, ch);
  if (model.isoDxf?.shapes) {
    const scale = Math.min(cw - 8, ch - 8);
    ctx.save();
    ctx.translate((cw - scale) / 2, (ch - scale) / 2);
    ctx.scale(scale, scale);
    drawDxfPreview(ctx, model.isoDxf, 1, 1);
    ctx.restore();
    return;
  }
  // Dựng hình hộp 3D ISO mặc định theo tỉ lệ D × R × C
  const w = Math.max(0.1, model.w || 0.8);
  const d = Math.max(0.1, model.h || 0.6);
  const h = Math.max(0.1, model.c || 0.8);
  const proj = (x, y, z) => [(x - y) * 0.866, -(x + y) * 0.5 - z * 0.866];
  const pts = [
    [0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0],
    [0, 0, h], [w, 0, h], [w, d, h], [0, d, h],
  ].map(([x, y, z]) => proj(x, y, z));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of pts) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const s = Math.min((cw - 10) / Math.max(0.1, maxX - minX), (ch - 10) / Math.max(0.1, maxY - minY));
  const ox = (cw - (maxX - minX) * s) / 2 - minX * s;
  const oy = (ch - (maxY - minY) * s) / 2 - minY * s;
  const P = (i) => [ox + pts[i][0] * s, oy + pts[i][1] * s];
  ctx.save();
  ctx.strokeStyle = '#25423b';
  ctx.lineWidth = 1.1;
  const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  ctx.beginPath();
  for (const [a, b] of edges) {
    const pa = P(a), pb = P(b);
    ctx.moveTo(pa[0], pa[1]);
    ctx.lineTo(pb[0], pb[1]);
  }
  ctx.stroke();
  ctx.restore();
}

function drawMiniModelPreview(canvas, model, modeView = 'plan') {
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return;

  const cw = canvas.width;
  const ch = canvas.height;
  ctx.clearRect?.(0, 0, cw, ch);

  const w = model.w || 0.4;
  const h = modeView === 'wall' ? model.c || model.h || 0.4 : model.h || 0.4;
  const scale = Math.min((cw - 10) / Math.max(w, 0.1), (ch - 10) / Math.max(h, 0.1));
  const top = modeView === 'plan' && model.key === 'window' ? -h / 2 : 0;

  ctx.save();
  ctx.translate(cw / 2 - (w * scale) / 2, ch / 2 - ((top + h / 2) * scale));
  ctx.scale(scale, scale);

  const dxf = modeView === 'wall' ? model.wallDxf : model.planDxf;
  if (dxf?.shapes) {
    drawDxfPreview(ctx, dxf, w, h);
    ctx.restore();
    return;
  }

  if (modeView === 'wall' && (model.key === 'door' || model.key === 'window')) {
    drawElevationOpening(ctx, { type: model.key, x: 0, y: 0, w, h }, scale, false);
    ctx.restore();
    return;
  }

  const previewItem =
    model.key.startsWith('con:') || isCustomModelKey(model.key) || modeView === 'wall'
      ? { type: 'construction', category: model.group, label: model.label, code: model.label.slice(0, 3), x: 0, y: 0, angle: 0, w, h }
      : { type: model.key, x: 0, y: 0, angle: 0, w, h };

  renderItem(ctx, previewItem, scale, false, []);
  ctx.restore();
}

function buildViewCell(model, viewKey) {
  const td = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'model-cell-view';

  const enabled = viewKey === 'plan' ? model.planEnabled : model.wallEnabled;
  const preview = document.createElement('canvas');
  preview.className = 'model-preview-canvas';
  preview.width = 44;
  preview.height = 36;
  preview.style.opacity = enabled ? '1' : '0.35';
  preview.style.cursor = 'pointer';
  preview.title = enabled
    ? 'Đang bật (nhấn để tắt/bật hiển thị)'
    : 'Đang tắt (nhấn để bật hiển thị)';
  if (enabled || model.planDxf || model.wallDxf) {
    drawMiniModelPreview(preview, model, viewKey);
  }
  preview.onclick = () => {
    const nextEnabled = !(viewKey === 'plan' ? model.planEnabled : model.wallEnabled);
    updateModelConfig(
      model.key,
      viewKey === 'plan' ? { planEnabled: nextEnabled } : { wallEnabled: nextEnabled }
    );
    renderModelCatalogTable();
    catalogChangeHandler?.();
    if (!state.hasTypedSize) syncSizeInputForMode(state.mode);
  };

  wrap.append(preview);
  td.append(wrap);
  return td;
}

export function renderModelCatalogTable() {
  const container = $('model-catalog-list');
  if (!container) return;
  container.innerHTML = '';

  const roomTabsEl = $('furniture-room-tabs');
  if (roomTabsEl) {
    roomTabsEl.hidden = activeModelSubTab !== 'furniture';
  }

  const models = getAllCatalogModels(getAllConstructionLibraryItems());
  const allowedGroups =
    activeModelSubTab === 'furniture'
      ? [activeFurnitureRoom]
      : MODEL_SUBTAB_GROUPS[activeModelSubTab] || ['door'];
  const unit = state.settings.unit;

  for (const grpId of allowedGroups) {
    const grpMeta = MODEL_GROUPS.find((g) => g.id === grpId);
    const grpModels = models.filter((m) => m.group === grpId && !m.parentKey);
    if (!grpModels.length && allowedGroups.length > 1) continue;

    const section = document.createElement('div');
    section.className = 'model-group-section';

    const title = document.createElement('h4');
    title.className = 'model-group-title';
    title.textContent = grpMeta?.label || grpId;
    section.append(title);

    const table = document.createElement('table');
    table.className = 'model-catalog-table';
    table.innerHTML = `<thead><tr><th>Tên</th><th>Kiểu</th><th>3D</th><th>Mặt bằng</th><th>Mặt đứng</th><th>D × R × C (${unit})</th><th>Layer</th></tr></thead>`;
    const tbody = document.createElement('tbody');

    const appendModelRow = (model, parentModel = null, rowSpanCount = 1) => {
      const isVariant = Boolean(parentModel);
      const tr = document.createElement('tr');
      if (isVariant) tr.className = 'model-variant-row';

      if (!isVariant) {
        const nameTd = document.createElement('td');
        if (rowSpanCount > 1) nameTd.rowSpan = rowSpanCount;
        const nameStrong = document.createElement('strong');
        nameStrong.textContent = model.label;
        nameTd.append(nameStrong);
        tr.append(nameTd);
      }

      // Cột Kiểu: nơi nhập model 3D (.skp/.obj/.dae/.dxf) hoặc thêm kiểu mới
      const styleTd = document.createElement('td');
      const styleWrap = document.createElement('div');
      styleWrap.className = 'model-cell-view';
      if (isVariant) {
        const nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.className = 'model-variant-name';
        nameInp.value = model.label;
        nameInp.title = 'Tên kiểu model';
        nameInp.onchange = () => {
          renameCustomModel(model.key, nameInp.value);
          catalogChangeHandler?.();
        };
        styleWrap.append(nameInp);
      } else {
        const baseSpan = document.createElement('span');
        baseSpan.textContent = 'Mặc định';
        baseSpan.style.color = '#5c726b';
        styleWrap.append(baseSpan);
      }

      const import3dLabel = document.createElement('label');
      import3dLabel.className = 'model-dxf-upload';
      import3dLabel.textContent = '.skp';
      import3dLabel.title = `Nhập model 3D (.skp/.obj/.dae/.dxf) cho kiểu này`;
      const import3dInput = document.createElement('input');
      import3dInput.type = 'file';
      import3dInput.accept = '.skp,.dxf,.obj,.dae';
      import3dInput.hidden = true;
      import3dInput.onchange = async () => {
        const file = import3dInput.files?.[0];
        if (!file) return;
        try {
          const imported = await readImportedModelFile(file);
          updateModelConfig(model.key, {
            w: imported.w,
            h: imported.h,
            c: imported.c,
            planDxf: imported.planDxf,
            wallDxf: imported.wallDxf,
            isoDxf: imported.isoDxf || null,
            mesh3d: imported.mesh3d || null,
            planEnabled: true,
            wallEnabled: true,
          });
          renderModelCatalogTable();
          catalogChangeHandler?.();
          draw();
          showSettingsNotice(`Đã nhập "${file.name}" và tự tạo 3D ISO + Mặt bằng + Mặt đứng.`);
        } catch (err) {
          showSettingsNotice(err.message, true);
        }
      };
      import3dLabel.append(import3dInput);
      styleWrap.append(import3dLabel);

      if (!isVariant) {
        const addStyleBtn = document.createElement('button');
        addStyleBtn.type = 'button';
        addStyleBtn.className = 'model-dxf-upload';
        addStyleBtn.textContent = '+ Kiểu';
        addStyleBtn.title = `Thêm kiểu mới cho ${model.label}`;
        addStyleBtn.onclick = () => {
          const existingCount = models.filter((m) => m.parentKey === model.key).length;
          const styleName = `${model.label} · Kiểu ${existingCount + 2}`;
          addCustomModel({
            label: styleName,
            group: model.group,
            parentKey: model.key,
            layer: model.layer || model.label,
            w: model.w || 0.8,
            h: model.h || 0.6,
            c: model.c || 0.8,
            planEnabled: true,
            wallEnabled: model.wallEnabled,
            planDxf: model.planDxf || null,
            wallDxf: model.wallDxf || null,
            isoDxf: model.isoDxf || null,
            mesh3d: model.mesh3d || null,
          });
          renderModelCatalogTable();
          catalogChangeHandler?.();
          showSettingsNotice(`Đã thêm "${styleName}". Nhấn .skp ở dòng mới để nhập model 3D.`);
        };
        styleWrap.append(addStyleBtn);
      }

      if (isCustomModelKey(model.key)) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'model-dxf-upload';
        delBtn.textContent = '×';
        delBtn.title = 'Xóa model / kiểu này';
        delBtn.onclick = () => {
          removeCustomModel(model.key);
          renderModelCatalogTable();
          catalogChangeHandler?.();
        };
        styleWrap.append(delBtn);
      }
      styleTd.append(styleWrap);

      // Cột 3D (hiển thị dạng ISO)
      const isoTd = document.createElement('td');
      const isoCanvas = document.createElement('canvas');
      isoCanvas.className = 'model-preview-canvas';
      isoCanvas.width = 44;
      isoCanvas.height = 36;
      drawIsoModelPreview(isoCanvas, model);
      isoTd.append(isoCanvas);

      const planTd = buildViewCell(model, 'plan');
      const wallTd = buildViewCell(model, 'wall');

      const drcTd = document.createElement('td');
      const drcWrap = document.createElement('div');
      drcWrap.className = 'model-drc-inputs';
      const makeDimInput = (field, valMeters, titleText) => {
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.step = 'any';
        inp.min = '0.01';
        inp.title = titleText;
        inp.value = String(Number(metersToUnit(valMeters, unit).toFixed(3)));
        inp.onchange = () => {
          const meters = unitToMeters(Number(inp.value), state.settings.unit);
          if (Number.isFinite(meters) && meters >= 0.01) {
            updateModelConfig(model.key, { [field]: meters });
            catalogChangeHandler?.();
            drawIsoModelPreview(isoCanvas, { ...model, [field]: meters });
            if (state.mode === model.key && !state.hasTypedSize) {
              syncSizeInputForMode(model.key);
            }
          } else {
            inp.value = String(Number(metersToUnit(valMeters, unit).toFixed(3)));
          }
        };
        return inp;
      };
      drcWrap.append(
        makeDimInput('w', model.w || 0.4, `Dài (${unit})`),
        makeDimInput('h', model.h || 0.4, `Rộng (${unit})`),
        makeDimInput('c', model.c || 0.8, `Cao (${unit})`)
      );
      drcTd.append(drcWrap);

      const commonLayer = parentModel ? (parentModel.layer || parentModel.label) : (model.layer || model.label);
      const layerTd = document.createElement('td');
      const layerInput = document.createElement('input');
      layerInput.type = 'text';
      layerInput.className = 'model-layer-input';
      layerInput.value = model.layer || commonLayer || '';
      layerInput.title = 'Tên Layer (mặc định theo tên chung của model)';
      layerInput.onchange = () => {
        const nextLayer = layerInput.value.trim() || commonLayer;
        layerInput.value = nextLayer;
        updateModelConfig(model.key, { layer: nextLayer });
        catalogChangeHandler?.();
        draw();
      };
      layerTd.append(layerInput);

      tr.append(styleTd, isoTd, planTd, wallTd, drcTd, layerTd);
      tbody.append(tr);
    };

    for (const model of grpModels) {
      const variants = models.filter((m) => m.parentKey === model.key);
      appendModelRow(model, null, 1 + variants.length);
      for (const v of variants) appendModelRow(v, model, 1);
    }

    table.append(tbody);
    section.append(table);
    container.append(section);
  }
}

function applySettingsToDom() {
  const s = state.settings;
  const showGridEl = $('show-grid');
  if (showGridEl) showGridEl.checked = s.showGrid !== false;
  const showShadowsEl = $('show-shadows');
  if (showShadowsEl) showShadowsEl.checked = Boolean(s.showShadows);
  $('dims').checked = s.showDims;
  $('show-unit').checked = s.showUnit;
  $('snap').checked = s.gridSnap;
  $('object-snap').checked = s.objectSnap;
  $('unit').value = s.unit;
  $('decimals').value = String(s.decimals);

  $('wall-hatch').value = s.wallHatch;
  const topViewScaleEl = $('top-view-scale');
  if (topViewScaleEl) {
    const val = s.topViewScale ?? 100;
    topViewScaleEl.value = String(val);
    const out = $('top-view-scale-value');
    if (out) out.textContent = `${val}%`;
  }
  const topVanishEl = $('top-view-vanish-dist');
  if (topVanishEl) {
    const val = s.topViewVanishDist ?? 18;
    topVanishEl.value = String(val);
    const out = $('top-view-vanish-dist-value');
    if (out) out.textContent = `${val} m`;
  }
  const edgePtEl = $('model-edge-pt');
  if (edgePtEl) {
    const val = s.modelEdgePt ?? 1;
    edgePtEl.value = String(val);
    const out = $('model-edge-pt-value');
    if (out) out.textContent = `${val} pt`;
  }
  $('dim-endpoint').value = s.dimEndpoint;
  $('dim-align-line').checked = s.dimAlignToLine;
  $('dim-text-pos').value = s.dimTextPos;
  $('dim-color').value = s.dimColor;
  $('dim-color-2').value = s.dimColor2 || '#2563eb';
  $('dim-font-size').value = String(s.dimFontSize);

  syncUnitDependentFields();
}

function updateSetting(patch, { refreshSizeInput = false } = {}) {
  state.settings = { ...state.settings, ...patch };
  saveSettings(state.settings);

  if (refreshSizeInput) {
    syncUnitDependentFields();
    if (!state.hasTypedSize) {
      syncSizeInputForMode(state.mode);
    } else {
      const unitEl = $('size-unit');
      if (unitEl) unitEl.textContent = state.settings.unit;
      const label = $('size-label');
      if (label) {
        label.textContent =
          state.mode === 'wall'
            ? `Chiều dài (${state.settings.unit})`
            : `Kích thước Dài × Rộng (${state.settings.unit})`;
      }
    }
  }

  if (state.hover) {
    setCoords(state.hover);
  }
  draw();
}

export function switchSettingsTab(tabName) {
  const modal = $('settings-modal');
  if (!modal) return;

  for (const btn of modal.querySelectorAll('[data-tab]')) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  for (const panel of modal.querySelectorAll('[data-tab-panel]')) {
    panel.hidden = panel.dataset.tabPanel !== tabName;
  }

  modal.classList.toggle('is-models-tab', tabName === 'models');
  if (tabName === 'models') {
    renderModelCatalogTable();
  }
}

function openSettingsModal() {
  const modal = $('settings-modal');
  const card = modal?.querySelector('.modal-card');
  if (card) {
    card.style.position = '';
    card.style.left = '';
    card.style.top = '';
    card.style.margin = '';
  }
  if (modal) modal.hidden = false;
  $('control-size-profile').value = document.body.classList.contains('layout-portrait') ? 'portrait'
    : document.body.classList.contains('layout-landscape') ? 'landscape' : 'desktop';
  syncControlSizes();
  renderModelCatalogTable();
}

function closeSettingsModal() {
  const modal = $('settings-modal');
  if (modal) modal.hidden = true;
}

/** Khởi tạo nút Cài đặt, chuyển tab và lắng nghe thay đổi tất cả tùy chọn. */
export function initSettings() {
  applySettingsToDom();
  initPanelOpacity();
  initControlSizes();

  $('open-settings').onclick = openSettingsModal;
  $('settings-close').onclick = closeSettingsModal;
  const applyBtn = $('settings-apply');
  if (applyBtn) {
    applyBtn.onclick = () => {
      const modal = $('settings-modal');
      if (document.activeElement && modal?.contains(document.activeElement)) {
        document.activeElement.blur?.();
      }
      saveSettings(state.settings);
      catalogChangeHandler?.();
      sync();
      draw();
      showSettingsNotice('Đã áp dụng cài đặt.');
      closeSettingsModal();
    };
  }
  $('settings-modal').onclick = (event) => {
    if (event.target === $('settings-modal')) closeSettingsModal();
  };

  // Kéo tiêu đề bảng Cài đặt để di chuyển cửa sổ tự do trên màn hình
  const settingsCard = $('settings-modal')?.querySelector('.modal-card');
  const settingsHeader = settingsCard?.querySelector('.modal-header');
  if (settingsCard && settingsHeader) {
    let dragPos = null;
    settingsHeader.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const r = settingsCard.getBoundingClientRect();
      settingsCard.style.position = 'fixed';
      settingsCard.style.margin = '0';
      settingsCard.style.left = `${r.left}px`;
      settingsCard.style.top = `${r.top}px`;
      dragPos = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
      settingsHeader.setPointerCapture?.(e.pointerId);
      e.preventDefault();
    });
    settingsHeader.addEventListener('pointermove', (e) => {
      if (!dragPos || dragPos.id !== e.pointerId) return;
      const maxX = Math.max(0, window.innerWidth - settingsCard.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - settingsCard.offsetHeight);
      settingsCard.style.left = `${Math.max(0, Math.min(maxX, e.clientX - dragPos.dx))}px`;
      settingsCard.style.top = `${Math.max(0, Math.min(maxY, e.clientY - dragPos.dy))}px`;
    });
    const endDrag = (e) => {
      if (dragPos?.id === e.pointerId) dragPos = null;
    };
    settingsHeader.addEventListener('pointerup', endDrag);
    settingsHeader.addEventListener('pointercancel', endDrag);
  }

  $('settings-tabs').onclick = (event) => {
    const tab = event.target.closest('[data-tab]')?.dataset.tab;
    if (tab) switchSettingsTab(tab);
  };

  const modelsPanel = document.querySelector('[data-tab-panel="models"]');
  if (modelsPanel) {
    modelsPanel.addEventListener('click', (event) => {
      const roomBtn = event.target.closest('[data-room-tab]');
      if (roomBtn) {
        activeFurnitureRoom = roomBtn.dataset.roomTab;
        for (const b of modelsPanel.querySelectorAll('[data-room-tab]')) {
          b.classList.toggle('active', b === roomBtn);
        }
        renderModelCatalogTable();
        return;
      }
      const btn = event.target.closest('[data-model-tab]');
      if (!btn) return;
      activeModelSubTab = btn.dataset.modelTab;
      for (const b of modelsPanel.querySelectorAll('[data-model-tab]')) {
        b.classList.toggle('active', b === btn);
      }
      renderModelCatalogTable();
    });
  }

  const dxfImportInput = $('dxf-import-file');
  if (dxfImportInput) {
    dxfImportInput.onchange = async () => {
      const file = dxfImportInput.files?.[0];
      if (!file) return;
      try {
        const imported = await readImportedModelFile(file);
        const defaultGroup =
          activeModelSubTab === 'furniture'
            ? activeFurnitureRoom
            : (MODEL_SUBTAB_GROUPS[activeModelSubTab] || ['other_detail'])[0];
        addCustomModel({
          label: imported.label,
          group: defaultGroup,
          w: imported.w,
          h: imported.h,
          c: imported.c,
          planEnabled: true,
          wallEnabled: true,
          planDxf: imported.planDxf,
          wallDxf: imported.wallDxf,
          isoDxf: imported.isoDxf || null,
          mesh3d: imported.mesh3d || null,
        });
        renderModelCatalogTable();
        catalogChangeHandler?.();
        showSettingsNotice(`Đã nhập model "${imported.label}" (tự chiếu 3D ISO + Mặt bằng & Mặt đứng).`);
      } catch (err) {
        showSettingsNotice(err.message, true);
      } finally {
        dxfImportInput.value = '';
      }
    };
  }

  // Tab Lưới
  const showGridEl = $('show-grid');
  if (showGridEl) {
    showGridEl.onchange = (e) => updateSetting({ showGrid: e.target.checked });
  }
  const gridSpacingEl = $('grid-spacing');
  if (gridSpacingEl) {
    gridSpacingEl.onchange = (e) => {
      const raw = Number(e.target.value);
      const meters = unitToMeters(raw, state.settings.unit);
      if (Number.isFinite(meters) && meters >= 0.01 && meters <= 20) {
        updateSetting({ gridSpacing: meters });
      } else {
        syncUnitDependentFields();
      }
    };
  }

  // Tab Đơn Vị
  const showShadowsEl = $('show-shadows');
  if (showShadowsEl) showShadowsEl.onchange = (e) => updateSetting({ showShadows: e.target.checked });
  $('dims').onchange = (e) => updateSetting({ showDims: e.target.checked });
  $('show-unit').onchange = (e) => updateSetting({ showUnit: e.target.checked });
  $('snap').onchange = (e) => updateSetting({ gridSnap: e.target.checked });
  $('object-snap').onchange = (e) => {
    state.snappedVertex = null;
    updateSetting({ objectSnap: e.target.checked });
  };
  $('unit').onchange = (e) => updateSetting({ unit: e.target.value }, { refreshSizeInput: true });
  $('decimals').onchange = (e) =>
    updateSetting({ decimals: Number(e.target.value) }, { refreshSizeInput: true });

  // Tab Tường
  $('wall-hatch').onchange = (e) => updateSetting({ wallHatch: e.target.value });
  const topViewScaleEl = $('top-view-scale');
  if (topViewScaleEl) {
    const onTopScale = (e) => {
      const val = Number(e.target.value);
      const out = $('top-view-scale-value');
      if (out) out.textContent = `${val}%`;
      updateSetting({ topViewScale: val });
    };
    topViewScaleEl.oninput = onTopScale;
    topViewScaleEl.onchange = onTopScale;
  }
  const topVanishEl = $('top-view-vanish-dist');
  if (topVanishEl) {
    const onTopVanish = (e) => {
      const val = Number(e.target.value);
      const out = $('top-view-vanish-dist-value');
      if (out) out.textContent = `${val} m`;
      updateSetting({ topViewVanishDist: val });
    };
    topVanishEl.oninput = onTopVanish;
    topVanishEl.onchange = onTopVanish;
  }
  const edgePtEl = $('model-edge-pt');
  if (edgePtEl) {
    const onEdgePt = (e) => {
      const val = Number(e.target.value);
      const out = $('model-edge-pt-value');
      if (out) out.textContent = `${val} pt`;
      updateSetting({ modelEdgePt: val });
    };
    edgePtEl.oninput = onEdgePt;
    edgePtEl.onchange = onEdgePt;
  }
  $('wall-thickness').onchange = (e) => {
    const raw = Number(e.target.value);
    const meters = unitToMeters(raw, state.settings.unit);
    if (Number.isFinite(meters) && meters >= 0.01 && meters <= 2) {
      updateSetting({ wallThickness: meters });
    } else {
      syncUnitDependentFields();
    }
  };
  $('wall-height').onchange = (e) => {
    const raw = Number(e.target.value);
    const meters = unitToMeters(raw, state.settings.unit);
    if (Number.isFinite(meters) && meters >= 0.5 && meters <= 20) {
      updateSetting({ wallHeight: meters });
      sync();
    } else {
      syncUnitDependentFields();
    }
  };

  // Tab Dimension
  $('dim-offset').onchange = (e) => {
    const raw = Number(e.target.value);
    const meters = unitToMeters(raw, state.settings.unit);
    if (Number.isFinite(meters) && meters >= 0 && meters <= 5) {
      updateSetting({ dimOffset: meters });
    } else {
      syncUnitDependentFields();
    }
  };
  $('dim-endpoint').onchange = (e) => updateSetting({ dimEndpoint: e.target.value });
  $('dim-align-line').onchange = (e) => updateSetting({ dimAlignToLine: e.target.checked });
  $('dim-text-pos').onchange = (e) => updateSetting({ dimTextPos: e.target.value });
  $('dim-color').oninput = (e) => updateSetting({ dimColor: e.target.value });
  $('dim-color-2').oninput = (e) => updateSetting({ dimColor2: e.target.value });
  $('dim-font-size').onchange = (e) => {
    const size = Math.round(Number(e.target.value));
    if (Number.isFinite(size) && size >= 8 && size <= 28) {
      updateSetting({ dimFontSize: size });
    } else {
      e.target.value = String(state.settings.dimFontSize);
    }
  };
}
