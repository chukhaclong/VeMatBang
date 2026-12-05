/**
 * Xuất bản vẽ mặt bằng hiện tại ra định dạng AutoCAD DXF (.dxf):
 * - Xuất phát từ gốc tọa độ (0, 0), tỉ lệ vừa khổ giấy A3 (297 × 420 mm).
 * - Tường vát góc liền mạch, cắt hở tại cửa đi và đầy đủ đường dim đa tầng giống bản web.
 * - Mỗi loại model có một LAYER riêng biệt trong bảng LAYER của DXF.
 */

import { projectFileName } from '../core/projectName.js';
import { MODES } from '../core/config.js';
import { $ } from '../core/dom.js';
import {
  getDoorWallBand,
  getItemSize,
  getMiteredWalls,
  getOutwardWallSign,
  getPlanBounds,
  getWallDimBreaks,
  getWallDimTrimRange,
  getWallOpenings,
} from '../core/geometry.js';
import { getItemLayer, getModelConfig, isLayerVisible } from '../core/modelCatalog.js';
import { setNotice, state } from '../core/state.js';
import { formatLength } from '../core/units.js';

function sanitizeLayerName(raw) {
  const clean = String(raw || 'MODEL')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return clean || 'MODEL';
}

function getModelLayerName(item) {
  if (item.type === 'wall') return 'WALLS';
  return sanitizeLayerName(getItemLayer(item));
}

function dxfLine(layer, x1, y1, x2, y2) {
  return [
    '0', 'LINE',
    '8', layer,
    '10', x1.toFixed(4),
    '20', y1.toFixed(4),
    '30', '0.0',
    '11', x2.toFixed(4),
    '21', y2.toFixed(4),
    '31', '0.0',
  ];
}

function dxfCircle(layer, cx, cy, radius) {
  return [
    '0', 'CIRCLE',
    '8', layer,
    '10', cx.toFixed(4),
    '20', cy.toFixed(4),
    '30', '0.0',
    '40', radius.toFixed(4),
  ];
}

function dxfArc(layer, cx, cy, radius, startDeg, endDeg) {
  return [
    '0', 'ARC',
    '8', layer,
    '10', cx.toFixed(4),
    '20', cy.toFixed(4),
    '30', '0.0',
    '40', radius.toFixed(4),
    '50', startDeg.toFixed(4),
    '51', endDeg.toFixed(4),
  ];
}

function dxfText(layer, x, y, height, angleDeg, text) {
  return [
    '0', 'TEXT',
    '8', layer,
    '10', x.toFixed(4),
    '20', y.toFixed(4),
    '30', '0.0',
    '40', height.toFixed(4),
    '50', angleDeg.toFixed(4),
    '1', text,
  ];
}

function makeCadMapper(bounds, paperW, paperH) {
  const [minX, minY, maxX, maxY] = bounds;
  const planW = Math.max(0.1, maxX - minX);
  const planH = Math.max(0.1, maxY - minY);
  const margin = 10;
  const scale = Math.min((paperW - margin * 2) / planW, (paperH - margin * 2) / planH);

  return {
    scale,
    toPoint(wx, wy) {
      return [(wx - minX) * scale, (maxY - wy) * scale];
    },
    toLocal(originX, originY, angleDeg, u, v) {
      const rad = (angleDeg * Math.PI) / 180;
      const wx = originX + u * Math.cos(rad) - v * Math.sin(rad);
      const wy = originY + u * Math.sin(rad) + v * Math.cos(rad);
      return this.toPoint(wx, wy);
    },
    rect(layer, item, u1, v1, u2, v2) {
      const p1 = this.toLocal(item.x, item.y, item.angle, u1, v1);
      const p2 = this.toLocal(item.x, item.y, item.angle, u2, v1);
      const p3 = this.toLocal(item.x, item.y, item.angle, u2, v2);
      const p4 = this.toLocal(item.x, item.y, item.angle, u1, v2);
      return [
        ...dxfLine(layer, ...p1, ...p2),
        ...dxfLine(layer, ...p2, ...p3),
        ...dxfLine(layer, ...p3, ...p4),
        ...dxfLine(layer, ...p4, ...p1),
      ];
    },
  };
}

/** Cắt một cạnh tường [pStart, pEnd] theo các khoảng hở cửa đi để tường hở giống bản web. */
function splitEdgeByOpenings(pStart, pEnd, wallOrigin, ux, uy, doorIntervals) {
  const s0 = (pStart[0] - wallOrigin[0]) * ux + (pStart[1] - wallOrigin[1]) * uy;
  const s1 = (pEnd[0] - wallOrigin[0]) * ux + (pEnd[1] - wallOrigin[1]) * uy;
  const minS = Math.min(s0, s1);
  const maxS = Math.max(s0, s1);
  const len = maxS - minS;
  if (len < 1e-6) return [];

  const cuts = doorIntervals
    .map(([a, b]) => [Math.max(minS, a), Math.min(maxS, b)])
    .filter(([a, b]) => b - a > 0.01)
    .sort((a, b) => a[0] - b[0]);

  const segs = [];
  let cur = minS;
  for (const [a, b] of cuts) {
    if (a > cur + 0.005) segs.push([cur, a]);
    cur = Math.max(cur, b);
  }
  if (maxS > cur + 0.005) segs.push([cur, maxS]);

  const lerpPt = (s) => {
    const t = (s - s0) / (s1 - s0);
    return [pStart[0] + (pEnd[0] - pStart[0]) * t, pStart[1] + (pEnd[1] - pStart[1]) * t];
  };
  return segs.map(([a, b]) => [lerpPt(a), lerpPt(b)]);
}

function wallDimSegmentToDxf(
  bx,
  by,
  ux,
  uy,
  nx,
  ny,
  tStart,
  tEnd,
  dist,
  extGap,
  extEnd,
  settings,
  mapper
) {
  const out = [];
  const p1 = [bx + ux * tStart, by + uy * tStart];
  const p2 = [bx + ux * tEnd, by + uy * tEnd];
  const d1 = [p1[0] + nx * dist, p1[1] + ny * dist];
  const d2 = [p2[0] + nx * dist, p2[1] + ny * dist];

  // Đường gióng 2 đầu
  out.push(
    ...dxfLine(
      'DIMENSIONS',
      ...mapper.toPoint(p1[0] + nx * extGap, p1[1] + ny * extGap),
      ...mapper.toPoint(p1[0] + nx * extEnd, p1[1] + ny * extEnd)
    ),
    ...dxfLine(
      'DIMENSIONS',
      ...mapper.toPoint(p2[0] + nx * extGap, p2[1] + ny * extGap),
      ...mapper.toPoint(p2[0] + nx * extEnd, p2[1] + ny * extEnd)
    )
  );

  // Đường dim chính + vạch đầu mút
  const c1 = mapper.toPoint(...d1);
  const c2 = mapper.toPoint(...d2);
  out.push(...dxfLine('DIMENSIONS', ...c1, ...c2));

  const tick = 1.4;
  for (const [tx, ty] of [c1, c2]) {
    out.push(...dxfLine('DIMENSIONS', tx - tick, ty - tick, tx + tick, ty + tick));
  }

  // Số kích thước thực
  const label = formatLength(Math.abs(tEnd - tStart), settings);
  const midX = (c1[0] + c2[0]) / 2;
  const midY = (c1[1] + c2[1]) / 2;
  let angle = (Math.atan2(c2[1] - c1[1], c2[0] - c1[0]) * 180) / Math.PI;
  if (angle > 90 || angle < -90) angle += 180;
  const textHeight = Math.max(2.0, Math.min(3.8, 0.14 * mapper.scale));
  out.push(...dxfText('DIMENSIONS', midX, midY, textHeight, angle, label));

  return out;
}

function wallsAndDimsToDxf(planItems, settings, mapper, layers) {
  const wallThickness = settings.wallThickness;
  const mitered = getMiteredWalls(planItems, wallThickness);
  const out = [];
  layers.add('WALLS');

  for (const w of mitered) {
    const [c0, c1, c2, c3] = w.corners;
    const doorOpenings = getWallOpenings(w.item, planItems, wallThickness)
      .filter((op) => op.type === 'door')
      .map((op) => [op.start, op.end]);

    for (const [pA, pB] of [
      [c0, c1],
      [c3, c2],
    ]) {
      const segs = splitEdgeByOpenings(pA, pB, [w.item.x, w.item.y], w.u[0], w.u[1], doorOpenings);
      for (const [sA, sB] of segs) {
        out.push(...dxfLine('WALLS', ...mapper.toPoint(...sA), ...mapper.toPoint(...sB)));
      }
    }
    if (w.drawStartCap) {
      out.push(...dxfLine('WALLS', ...mapper.toPoint(...c3), ...mapper.toPoint(...c0)));
    }
    if (w.drawEndCap) {
      out.push(...dxfLine('WALLS', ...mapper.toPoint(...c1), ...mapper.toPoint(...c2)));
    }
  }

  if (settings.showDims) {
    layers.add('DIMENSIONS');
    for (const wallItem of planItems) {
      if (wallItem.type !== 'wall') continue;
      const dx = wallItem.a - wallItem.x;
      const dy = wallItem.b - wallItem.y;
      const length = Math.hypot(dx, dy);
      if (length < 0.01) continue;

      const ux = dx / length;
      const uy = dy / length;
      const baseSign = getOutwardWallSign(wallItem, planItems);
      const sign = wallItem.dimFlip ? -baseSign : baseSign;
      const nx = -uy * sign;
      const ny = ux * sign;
      const t = wallItem.thickness ?? wallThickness;
      const isOpposite =
        (wallItem.align === 'outer' && sign < 0) || (wallItem.align === 'inner' && sign > 0);
      const bodyOffset = isOpposite
        ? t
        : wallItem.align === 'center' || !wallItem.align
          ? t / 2
          : 0;
      const gap = bodyOffset + Math.max(0, settings.dimOffset);
      const tier1Dist = gap + 0.25;
      const extOver = 0.05;

      const [trimStart, trimEnd] = getWallDimTrimRange(wallItem, planItems, t);
      const breaks = getWallDimBreaks(wallItem, planItems, t, trimStart, trimEnd);

      if (!breaks.length) {
        out.push(
          ...wallDimSegmentToDxf(
            wallItem.x,
            wallItem.y,
            ux,
            uy,
            nx,
            ny,
            trimStart,
            trimEnd,
            tier1Dist,
            gap,
            tier1Dist + extOver,
            settings,
            mapper
          )
        );
      } else {
        const subSegments = [];
        let cursor = trimStart;
        for (const br of breaks) {
          if (br.start - cursor > 0.01) {
            subSegments.push([cursor, br.start]);
          }
          if (!br.isWallDivider && br.end - br.start > 0.01) {
            subSegments.push([br.start, br.end]);
          }
          cursor = Math.max(cursor, br.end);
        }
        if (trimEnd - cursor > 0.01) {
          subSegments.push([cursor, trimEnd]);
        }

        for (const [s, e] of subSegments) {
          out.push(
            ...wallDimSegmentToDxf(
              wallItem.x,
              wallItem.y,
              ux,
              uy,
              nx,
              ny,
              s,
              e,
              tier1Dist,
              gap,
              tier1Dist + extOver,
              settings,
              mapper
            )
          );
        }
        const tier2Dist = tier1Dist + 0.28;
        out.push(
          ...wallDimSegmentToDxf(
            wallItem.x,
            wallItem.y,
            ux,
            uy,
            nx,
            ny,
            trimStart,
            trimEnd,
            tier2Dist,
            gap,
            tier2Dist + extOver,
            settings,
            mapper
          )
        );
      }
    }
  }

  return out;
}

function symbolToDxf(item, planItems, settings, mapper, layers) {
  const layer = getModelLayerName(item);
  layers.add(layer);
  const [w, h] = getItemSize(item);
  const cfg = getModelConfig(item.type);

  if (cfg?.planDxf?.shapes) {
    const out = [];
    for (const [x1, y1, x2, y2] of cfg.planDxf.shapes.lines || []) {
      const p1 = mapper.toLocal(item.x, item.y, item.angle, x1 * w, y1 * h);
      const p2 = mapper.toLocal(item.x, item.y, item.angle, x2 * w, y2 * h);
      out.push(...dxfLine(layer, ...p1, ...p2));
    }
    for (const pts of cfg.planDxf.shapes.polylines || []) {
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = mapper.toLocal(item.x, item.y, item.angle, pts[i][0] * w, pts[i][1] * h);
        const p2 = mapper.toLocal(item.x, item.y, item.angle, pts[i + 1][0] * w, pts[i + 1][1] * h);
        out.push(...dxfLine(layer, ...p1, ...p2));
      }
    }
    for (const [cx, cy, rx, ry] of cfg.planDxf.shapes.circles || []) {
      const pc = mapper.toLocal(item.x, item.y, item.angle, cx * w, cy * h);
      const r = Math.max(0.2, ((rx + ry) / 2) * Math.min(w, h) * mapper.scale);
      out.push(...dxfCircle(layer, ...pc, r));
    }
    return out;
  }

  if (item.type === 'door') {
    const out = [];
    const band = getDoorWallBand(item, planItems, settings.wallThickness);
    const [b0, b1] = band || [-0.06, 0.06];
    const j1a = mapper.toLocal(item.x, item.y, item.angle, 0, b0);
    const j1b = mapper.toLocal(item.x, item.y, item.angle, 0, b1);
    const j2a = mapper.toLocal(item.x, item.y, item.angle, w, b0);
    const j2b = mapper.toLocal(item.x, item.y, item.angle, w, b1);
    out.push(...dxfLine(layer, ...j1a, ...j1b), ...dxfLine(layer, ...j2a, ...j2b));

    const hinge = item.doorHingeRight ? w : 0;
    const [cx, cy] = mapper.toLocal(item.x, item.y, item.angle, hinge, 0);
    const [lx, ly] = mapper.toLocal(item.x, item.y, item.angle, hinge, h);
    const radius = w * mapper.scale;
    const startAngle = ((-item.angle - (item.doorHingeRight ? 180 : 90)) % 360 + 360) % 360;
    const endAngle = ((-item.angle - (item.doorHingeRight ? 90 : 0)) % 360 + 360) % 360;
    out.push(...dxfLine(layer, cx, cy, lx, ly), ...dxfArc(layer, cx, cy, radius, startAngle, endAngle));
    return out;
  }

  if (item.type === 'window') {
    const a = mapper.toLocal(item.x, item.y, item.angle, 0, 0);
    const b = mapper.toLocal(item.x, item.y, item.angle, w, 0);
    return [
      ...mapper.rect(layer, item, 0, -h / 2, w, h / 2),
      ...dxfLine(layer, ...a, ...b),
    ];
  }

  const out = [...mapper.rect(layer, item, 0, 0, w, h)];
  if (item.type === 'chair') {
    out.push(
      ...mapper.rect(layer, item, 0, 0, w * 0.2, h),
      ...mapper.rect(layer, item, 0, 0, w, h * 0.16),
      ...mapper.rect(layer, item, 0, h * 0.84, w, h)
    );
  } else if (item.type === 'sofa') {
    out.push(
      ...mapper.rect(layer, item, 0, 0, w, h * 0.22),
      ...mapper.rect(layer, item, 0, 0, w * 0.16, h),
      ...mapper.rect(layer, item, w * 0.84, 0, w, h)
    );
  } else if (item.type === 'table') {
    out.push(...mapper.rect(layer, item, 0.08, 0.08, w - 0.08, h - 0.08));
  } else if (item.type === 'bed') {
    out.push(
      ...mapper.rect(layer, item, 0.06, 0.08, w * 0.25, h * 0.45),
      ...mapper.rect(layer, item, 0.06, h * 0.55, w * 0.25, h - 0.08)
    );
  } else if (item.type === 'stairs') {
    for (let i = 1; i < 10; i++) {
      const p1 = mapper.toLocal(item.x, item.y, item.angle, 0, (i * h) / 10);
      const p2 = mapper.toLocal(item.x, item.y, item.angle, w, (i * h) / 10);
      out.push(...dxfLine(layer, ...p1, ...p2));
    }
  }

  const label = item.code || item.label || MODES[item.type];
  if (label && item.type !== 'stairs') {
    const [tx, ty] = mapper.toLocal(item.x, item.y, item.angle, w / 2, h / 2);
    const textH = Math.max(1.8, Math.min(3.5, Math.min(w, h) * 0.22 * mapper.scale));
    out.push(...dxfText(layer, tx, ty, textH, -item.angle, label));
  }
  return out;
}

function buildLayerTable(layerNames) {
  const palette = {
    WALLS: 7,
    DIMENSIONS: 1,
    DOOR: 3,
    WINDOW: 4,
    STAIRS: 6,
  };
  const names = [...layerNames];
  const entries = names.flatMap((name, idx) => {
    const color = palette[name] ?? ((idx % 6) + 1);
    return [
      '0', 'LAYER',
      '2', name,
      '70', '0',
      '62', String(color),
      '6', 'CONTINUOUS',
    ];
  });

  return [
    '0', 'SECTION',
    '2', 'TABLES',
    '0', 'TABLE',
    '2', 'LTYPE',
    '70', '1',
    '0', 'LTYPE',
    '2', 'CONTINUOUS',
    '70', '0',
    '3', 'Solid line',
    '72', '65',
    '73', '0',
    '40', '0.0',
    '0', 'ENDTAB',
    '0', 'TABLE',
    '2', 'LAYER',
    '70', String(names.length),
    ...entries,
    '0', 'ENDTAB',
    '0', 'ENDSEC',
  ];
}

/** Tạo nội dung chuỗi ASCII DXF chuẩn (gốc 0,0, vừa khổ A3 297×420mm, mỗi model 1 layer riêng). */
export function buildDxfContent(items, settings) {
  const planItems = items.filter(
    (it) => it.type !== 'wall_item' && it.type !== 'wall_block' && it.type !== 'dimension' && isLayerVisible(getItemLayer(it))
  );
  const rawBounds = getPlanBounds(planItems, settings.wallThickness);
  const pad = settings.showDims ? 0.85 : 0.1;
  const bounds = [rawBounds[0] - pad, rawBounds[1] - pad, rawBounds[2] + pad, rawBounds[3] + pad];
  const planW = Math.max(0.1, bounds[2] - bounds[0]);
  const planH = Math.max(0.1, bounds[3] - bounds[1]);

  const isLandscape = planW >= planH;
  const paperW = isLandscape ? 420 : 297;
  const paperH = isLandscape ? 297 : 420;

  const mapper = makeCadMapper(bounds, paperW, paperH);
  const layers = new Set(['0']);

  const wallEntities = wallsAndDimsToDxf(planItems, settings, mapper, layers);
  const symbolEntities = planItems
    .filter((item) => item.type !== 'wall')
    .flatMap((item) => symbolToDxf(item, planItems, settings, mapper, layers));

  const entities = [...wallEntities, ...symbolEntities];

  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER',
    '1', 'AC1009',
    '9', '$LIMMIN',
    '10', '0.0',
    '20', '0.0',
    '9', '$LIMMAX',
    '10', paperW.toFixed(4),
    '20', paperH.toFixed(4),
    '0', 'ENDSEC',
    ...buildLayerTable(layers),
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    '0', 'EOF',
    '',
  ].join('\r\n');
}

/** Tạo và tải xuống tệp `mat-bang.dxf`; trả về true nếu xuất thành công. */
export function exportPlanAsDxf() {
  if (!state.items.length) {
    setNotice('Thêm đối tượng trước khi lưu tệp DXF.');
    return false;
  }

  const content = buildDxfContent(state.items, state.settings);
  const blob = new Blob([content], { type: 'application/dxf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = projectFileName('dxf');
  link.click();
  URL.revokeObjectURL(url);
  setNotice(`Đã lưu ${link.download} (AutoCAD DXF khổ A3, gốc 0,0, phân tách layer).`);
  return true;
}

/** Gắn sự kiện cho nút Lưu DXF trên thanh tiêu đề. */
export function initExportDxf() {
  $('export-dxf').onclick = exportPlanAsDxf;
}

export const initDxfExport = initExportDxf;
