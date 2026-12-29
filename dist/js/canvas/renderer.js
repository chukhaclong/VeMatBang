/**
 * Bộ vẽ 2D trên Canvas: lưới tọa độ, tường liền mạch (Ngoài/Trong, hatch),
 * dimension đa tầng (theo cửa/cửa sổ & tổng tường) và mô phỏng khi vẽ.
 */

import { COLORS, MODES, SYMBOLS, VIEWPORT_CONFIG } from '../core/config.js';
import { $ } from '../core/dom.js';
import {
  clampElevationPlacement,
  directionToAngle,
  getCoplanarWallDimGroups,
  getCardinalDirectionLetter,
  getDirectionVector,
  findColumnAt,
  getDoorWallBand,
  getElevationItemBox,
  getElevationRoomSpan,
  getItemSize,
  getMiteredWalls,
  getModelScaleHandles,
  getWallPlanOutline,
  getOutwardWallSign,
  getPlanBounds,
  getPreviewSize,
  getRotateStep,
  getSymbolRotatePivots,
  getWallBodyRange,
  getWallCorners,
  getWallDimBreaks,
  getWallDimSides,
  getFreeDimGeometry,
  getWallDimTrimRange,
  getWallOpenings,
  isElevationWallItemVisible,
  projectElevationScene,
  projectPointOnRay,
  recognizeFreehandWall,
  eraseWallSegmentAt,
  connectFreehandWall,
  resolveWallBlock,
  getWallSideBumpDepth,
  wallHasBlocksOnSide,
  snapDoorToWall,
  snapWallSegmentToExistingFaces,
  snapWindowToWall,
} from '../core/geometry.js';
import { getItemLayer, getModelConfig, isCustomModelKey, isLayerVisible, isModelVisibleInView } from '../core/modelCatalog.js';
import { onSync, state } from '../core/state.js';
import { formatLength } from '../core/units.js';
import { getConstructionItemMeta } from '../features/constructionLibrary.js';
import { drawTop3DView, getAltDimWalls } from './view3d.js';

function drawLine(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function tracePolygon(ctx, corners) {
  if (!corners?.length) return false;
  ctx.beginPath();
  ctx.moveTo(corners[0][0], corners[0][1]);
  for (let i = 1; i < corners.length; i++) {
    ctx.lineTo(corners[i][0], corners[i][1]);
  }
  ctx.closePath();
  return true;
}

function fillPolygon(ctx, corners) {
  if (!tracePolygon(ctx, corners)) return;
  ctx.fill();
}

function drawHatchLines(ctx, corners, cross) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const span = maxY - minY;
  const step = 0.06;

  for (let x = Math.floor((minX - span - minY) / step) * step + minY; x <= maxX; x += step) {
    drawLine(ctx, x, minY, x + span, maxY);
  }
  if (cross) {
    for (let x = Math.floor((minX + minY) / step) * step - minY; x <= maxX + span; x += step) {
      drawLine(ctx, x, minY, x - span, maxY);
    }
  }
}

function fillWallBody(ctx, corners, scale, active, bodies = [corners]) {
  const color = active ? COLORS.strokeActive : COLORS.strokeDefault;
  const hatch = state.settings.wallHatch;

  ctx.save();
  ctx.beginPath();
  for (const body of bodies) {
    const area = body.reduce((sum, [x, y], i) => {
      const [nx, ny] = body[(i + 1) % body.length];
      return sum + x * ny - y * nx;
    }, 0);
    const path = area >= 0 ? body : [...body].reverse();
    ctx.moveTo(...path[0]);
    for (let i = 1; i < path.length; i++) ctx.lineTo(...path[i]);
    ctx.closePath();
  }
  ctx.fillStyle = hatch === 'solid' ? color : active ? '#e4f5ee' : '#f3f7f5';
  ctx.fill();

  if (hatch === 'diagonal' || hatch === 'cross') {
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1 / scale;
    drawHatchLines(ctx, corners, hatch === 'cross');
    ctx.restore();
  }
  ctx.restore();
}

function strokeWallOutline(ctx, walls, scale, selectedIndex) {
  const solid = state.settings.wallHatch === 'solid';
  if (solid && selectedIndex < 0) return;
  ctx.save();
  const edgePx = Math.max(0.5, Math.min(4, (state.settings.modelEdgePt ?? 1) * (4 / 3)));
  ctx.lineWidth = edgePx / scale;
  ctx.lineCap = 'round';
  for (const { start, end, indices } of getWallPlanOutline(walls)) {
    const active = indices.has(selectedIndex);
    if (solid && !active) continue;
    ctx.strokeStyle = active ? COLORS.strokeActive : COLORS.strokeDefault;
    drawLine(ctx, ...start, ...end);
  }
  ctx.restore();
}

function drawDimEndpoint(ctx, x, y, ux, uy, endpointType, scale, isEnd) {
  if (endpointType === 'none') return;
  const size = 6 / scale;

  ctx.save();
  ctx.translate(x, y);

  if (endpointType === 'dot') {
    ctx.beginPath();
    ctx.arc(0, 0, 2.8 / scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.rotate(Math.atan2(uy, ux));

  if (endpointType === 'slash') {
    drawLine(ctx, -size * 0.65, size * 0.65, size * 0.65, -size * 0.65);
  } else if (endpointType === 'arrow') {
    const dir = isEnd ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(dir * size * 1.4, -size * 0.55);
    ctx.lineTo(dir * size * 1.4, size * 0.55);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

// Màu dim đang dùng cho tường đang vẽ dim (null = màu dim chính); màu 2 khi dim chồng lên tường khác
let dimColorOverride = null;
// Chỉ số tường đang vẽ dim (để ghi đoạn dim / chân dim cho chế độ Sửa dim), -1 = không ghi
let currentDimWall = -1;
let currentDimSide = 0;
let currentDimTier = 'single';

function drawDimText(ctx, x, y, ux, uy, nx, ny, label, scale) {
  const { dimAlignToLine, dimTextPos, dimFontSize } = state.settings;
  const dimColor = dimColorOverride || state.settings.dimColor;
  const textOffset =
    dimTextPos === 'center' ? 0 : dimTextPos === 'inside' ? -0.09 : 0.09;

  const tx = x + nx * textOffset;
  const ty = y + ny * textOffset;

  let textAngle = Math.atan2(uy, ux);
  if (textAngle > Math.PI / 2 || textAngle < -Math.PI / 2) {
    textAngle += Math.PI;
  }

  ctx.save();
  ctx.translate(tx, ty);
  if (dimAlignToLine) {
    ctx.rotate(textAngle);
  }
  ctx.font = `${dimFontSize / scale}px Segoe UI`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (dimTextPos === 'center') {
    const padX = 4 / scale;
    const textH = (dimFontSize + 4) / scale;
    const textW = (ctx.measureText ? ctx.measureText(label).width : (label.length * dimFontSize * 0.6) / scale) + padX * 2;
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(-textW / 2, -textH / 2, textW, textH);
  }

  ctx.fillStyle = dimColor;
  ctx.fillText(label, 0, 0);
  ctx.restore();
}

function drawDimSegment(ctx, originX, originY, ux, uy, nx, ny, tStart, tEnd, dimDist, gap, extEndDist, scale) {
  // (extEndDist có thể bị rút về dimDist khi đầu mút là chấm tròn)
  const segLen = tEnd - tStart;
  if (segLen < 0.01) return;

  const { dimEndpoint } = state.settings;
  // Dim đang chọn ở chế độ Sửa dim (cùng tường, cùng mé, cùng tầng) tô màu nổi bật
  const isPicked =
    state.dimEditMode &&
    currentDimWall >= 0 &&
    currentDimWall === state.dimEditWall &&
    currentDimSide === state.dimEditSide &&
    (state.dimEditTier == null || state.dimEditTier === currentDimTier);
  const dimColor = isPicked ? COLORS.strokeActive : dimColorOverride || state.settings.dimColor;
  const prevOverride = dimColorOverride;
  if (isPicked) dimColorOverride = COLORS.strokeActive;
  const sx = originX + ux * tStart;
  const sy = originY + uy * tStart;
  const ex = originX + ux * tEnd;
  const ey = originY + uy * tEnd;

  const p1x = sx + nx * dimDist;
  const p1y = sy + ny * dimDist;
  const p2x = ex + nx * dimDist;
  const p2y = ey + ny * dimDist;

  // Đầu mút chấm tròn: chân dim chỉ kéo tới chấm, không nhô quá đường dim
  if (dimEndpoint === 'dot') extEndDist = dimDist;
  if (currentDimWall >= 0) {
    const { dimTextPos } = state.settings;
    const tOff = dimTextPos === 'center' ? 0 : dimTextPos === 'inside' ? -0.09 : 0.09;
    state.planDimSegs.push({
      wallIndex: currentDimWall,
      side: currentDimSide,
      tier: currentDimTier,
      s0: tStart,
      s1: tEnd,
      a: [p1x, p1y],
      b: [p2x, p2y],
      t: [(p1x + p2x) / 2 + nx * tOff, (p1y + p2y) / 2 + ny * tOff],
    });
  }

  ctx.save();
  ctx.strokeStyle = dimColor;
  ctx.fillStyle = dimColor;
  ctx.lineWidth = 1 / scale;

  // Chân dim từ khoảng hở `gap` kéo ra tới quá đường dim
  drawLine(ctx, sx + nx * gap, sy + ny * gap, sx + nx * extEndDist, sy + ny * extEndDist);
  drawLine(ctx, ex + nx * gap, ey + ny * gap, ex + nx * extEndDist, ey + ny * extEndDist);

  // Đường dim chính & đầu mút
  drawLine(ctx, p1x, p1y, p2x, p2y);
  drawDimEndpoint(ctx, p1x, p1y, ux, uy, dimEndpoint, scale, false);
  drawDimEndpoint(ctx, p2x, p2y, ux, uy, dimEndpoint, scale, true);
  ctx.restore();

  let dimText = formatLength(segLen, state.settings);
  if (currentDimWall >= 0) {
    const targetItem = state.items[currentDimWall];
    const isLocked =
      (currentDimTier === 'free' && targetItem?.dimLocked) ||
      ((currentDimTier === 'total' || currentDimTier === 'single') && targetItem?.lengthLocked) ||
      (currentDimTier === 'seg' &&
        Array.isArray(targetItem?.lockedSegs) &&
        targetItem.lockedSegs.some((lk) => Math.abs(lk.s0 - tStart) < 0.03 && Math.abs(lk.s1 - tEnd) < 0.03));
    if (isLocked) dimText += ' 🔒';
  }

  drawDimText(
    ctx,
    (p1x + p2x) / 2,
    (p1y + p2y) / 2,
    ux,
    uy,
    nx,
    ny,
    dimText,
    scale
  );
  dimColorOverride = prevOverride;
}

/** Đường dim ab chồng lên một dim đã vẽ: song song sát nhau trùng một đoạn, hoặc cắt ngang nhau. */
function freeDimOverlaps(a, b, segs) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const la = Math.hypot(dx, dy);
  if (la < 1e-6) return false;
  const ux = dx / la;
  const uy = dy / la;
  for (const sg of segs) {
    const ex = sg.b[0] - sg.a[0];
    const ey = sg.b[1] - sg.a[1];
    const lb = Math.hypot(ex, ey);
    if (lb < 1e-6) continue;
    const cross = (ux * ey - uy * ex) / lb;
    if (Math.abs(cross) < 0.05) {
      const mx = (sg.a[0] + sg.b[0]) / 2 - a[0];
      const my = (sg.a[1] + sg.b[1]) / 2 - a[1];
      if (Math.abs(mx * -uy + my * ux) > 0.15) continue;
      const t1 = (sg.a[0] - a[0]) * ux + (sg.a[1] - a[1]) * uy;
      const t2 = (sg.b[0] - a[0]) * ux + (sg.b[1] - a[1]) * uy;
      if (Math.min(la, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2)) > 0.05) return true;
      continue;
    }
    // Cắt ngang ở phần giữa hai đoạn
    const den = dx * ey - dy * ex;
    const qx = sg.a[0] - a[0];
    const qy = sg.a[1] - a[1];
    const t = (qx * ey - qy * ex) / den;
    const u = (qx * dy - qy * dx) / den;
    if (t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98) return true;
  }
  return false;
}

/**
 * Dim tự do (tạo bằng 2 điểm ở chế độ Sửa dim): đo đoạn x1,y1 → x2,y2, đường dim dời ra một khoảng `off`
 * (dấu theo pháp tuyến trái của đoạn đo) về phía mé tường đã chọn điểm.
 */
function drawFreeDimension(ctx, item, idx, scale) {
  const gm = getFreeDimGeometry(item);
  if (!(gm.L > 0.01)) return;
  const { q1, q2, nx, ny, lc } = gm;
  const ux = (q2[0] - q1[0]) / gm.L;
  const uy = (q2[1] - q1[1]) / gm.L;
  // Pháp tuyến hướng ra phía đặt đường dim (để chữ nằm ngoài đường dim, phía xa điểm đo)
  const sg = gm.side;
  const tnx = nx * sg;
  const tny = ny * sg;
  const gap = Math.max(0, state.settings.dimOffset);
  const savedColor = dimColorOverride;
  if (freeDimOverlaps(q1, q2, state.planDimSegs || [])) dimColorOverride = state.settings.dimColor2 || '#2563eb';
  const picked = state.dimEditMode && state.dimEditWall === idx;
  // Hai chân dim: từ điểm đo (chừa khoảng hở) tới đường dim, có thể dài ngắn khác nhau
  ctx.save();
  ctx.strokeStyle = picked ? COLORS.strokeActive : dimColorOverride || state.settings.dimColor;
  ctx.lineWidth = 1 / scale;
  const over = state.settings.dimEndpoint === 'dot' ? 0 : 0.05;
  for (const [px, py, o] of [[item.x1, item.y1, gm.o1], [item.x2, item.y2, gm.o2]]) {
    const dist = lc - o;
    const dir = dist >= 0 ? 1 : -1;
    const g = Math.min(gap, Math.abs(dist) * 0.5);
    drawLine(ctx, px + nx * g * dir, py + ny * g * dir, px + nx * (dist + over * dir), py + ny * (dist + over * dir));
  }
  ctx.restore();
  currentDimSide = 0;
  currentDimTier = 'free';
  drawDimSegment(ctx, q1[0], q1[1], ux, uy, tnx, tny, 0, gm.L, 0, 0, 0, scale);
  dimColorOverride = savedColor;
  for (const [which, q] of [['start', q1], ['end', q2]]) {
    (state.dimHandles ||= []).push({ wallIndex: idx, side: 0, which, s: 0, x: q[0], y: q[1] });
  }
}

/** Dim của một tường: ghi ở bên ngoài (hoặc bên đã đảo vế), tách đoạn theo cửa và khối lồi / lõm. */
function drawWallDimensions(ctx, wallItem, items, scale) {
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  if (Math.hypot(dx, dy) < 0.01) return;
  // Mé chính + mé thêm (thêm ở chế độ Sửa dim), bỏ phần dim đã xóa
  for (const side of getWallDimSides(wallItem, items)) {
    drawWallDimsSide(ctx, wallItem, items, scale, side.sign, side);
  }
}

function drawWallDimsSide(ctx, wallItem, items, scale, sign, show = { seg: true, total: true }) {
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.01) return;

  const ux = dx / length;
  const uy = dy / length;
  const nx = -uy * sign;
  const ny = ux * sign;

  const thickness = wallItem.thickness ?? state.settings.wallThickness;
  const isOppositeSideOfBody =
    (wallItem.align === 'outer' && sign < 0) ||
    (wallItem.align === 'inner' && sign > 0);
  const bodyOffset = isOppositeSideOfBody
    ? thickness
    : wallItem.align === 'center' || !wallItem.align
      ? thickness / 2
      : 0;

  const gap =
    bodyOffset +
    Math.max(0, state.settings.dimOffset) +
    getWallSideBumpDepth(wallItem, items, sign, state.settings.wallThickness);
  // Khoảng cách đường dim tới tường chỉnh từng nấc bằng nút +/- (chế độ Sửa dim), riêng từng mé
  const tier1Dist = gap + 0.25 + (wallItem.dimOffsetAdj?.[sign] ?? 0);
  const extOver = 0.05;

  const [trimStart, trimEnd] = getWallDimTrimRange(wallItem, items, thickness, sign);
  const breaks = getWallDimBreaks(wallItem, items, thickness, trimStart, trimEnd);

  // Dim đoạn (tầng 1) chỉ có khi mặt tường có chỗ chia; dim tổng ở tầng 2 (hoặc tầng 1 nếu không có dim đoạn)
  const showSeg = breaks.length > 0 && show.seg;
  const showTotal = breaks.length === 0 ? show.total || show.seg : show.total;
  const totalDist = showSeg ? tier1Dist + 0.28 : tier1Dist;

  // Chân dim tổng (2 đầu) — để kéo đổi vị trí ở chế độ Sửa dim
  const wallIndex = currentDimWall >= 0 ? currentDimWall : items.indexOf(wallItem);
  const handleDist = showTotal ? totalDist : tier1Dist;
  for (const [which, sv] of [['start', trimStart], ['end', trimEnd]]) {
    (state.dimHandles ||= []).push({
      wallIndex,
      side: sign,
      which,
      s: sv,
      x: wallItem.x + ux * sv + nx * handleDist,
      y: wallItem.y + uy * sv + ny * handleDist,
    });
  }

  if (showSeg) {
    // Các đoạn dim chi tiết: khoảng tường trống, cửa đi/cửa sổ, cột, khối (bỏ qua độ dày vách tường ngăn)
    const subSegments = [];
    let cursor = trimStart;
    for (const br of breaks) {
      if (br.start - cursor > 0.01) subSegments.push([cursor, br.start]);
      if (!br.isWallDivider && br.end - br.start > 0.01) subSegments.push([br.start, br.end]);
      cursor = Math.max(cursor, br.end);
    }
    if (trimEnd - cursor > 0.01) subSegments.push([cursor, trimEnd]);
    currentDimTier = 'seg';
    currentDimSide = sign;
    for (const [s0, e0] of subSegments) {
      drawDimSegment(ctx, wallItem.x, wallItem.y, ux, uy, nx, ny, s0, e0, tier1Dist, gap, tier1Dist + extOver, scale);
    }
  }

  if (showTotal) {
    currentDimTier = breaks.length ? 'total' : 'single';
    currentDimSide = sign;
    drawDimSegment(ctx, wallItem.x, wallItem.y, ux, uy, nx, ny, trimStart, trimEnd, totalDist, gap, totalDist + extOver, scale);
  }
}

function renderDoor(ctx, width, height, wallBand, active, hingeRight) {
  const [minV, maxV] = wallBand;
  const bandH = maxV - minV;
  const jambW = Math.min(0.045, width * 0.12);

  // Xóa sạch phần thân tường nằm giữa 2 khuôn cửa
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, minV - 0.02, width, bandH + 0.04);

  // Vẽ khuôn cửa 2 bên khít với độ dày tường
  ctx.fillStyle = active ? COLORS.strokeActive : COLORS.strokeDefault;
  ctx.fillRect(0, minV - 0.005, jambW, bandH + 0.01);
  ctx.fillRect(width - jambW, minV - 0.005, jambW, bandH + 0.01);

  ctx.save();
  if (hingeRight) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  drawLine(ctx, 0, 0, 0, height);
  ctx.beginPath();
  ctx.ellipse(0, 0, width, height, 0, 0, Math.PI / 2);
  ctx.stroke();
  ctx.restore();
}

function renderBedDetails(ctx, width, height) {
  const marginX = width * 0.075;
  const marginY = height * 0.065;
  const pillowW = width * 0.38;
  const pillowH = Math.min(0.42, height * 0.21);
  const blanketY = height * 0.335;

  ctx.strokeRect(marginX, marginY, pillowW, pillowH);
  ctx.strokeRect(width - marginX - pillowW, marginY, pillowW, pillowH);
  drawLine(ctx, 0, blanketY, width, blanketY);
}

function renderStairsDetails(ctx, width, height) {
  for (let i = 1; i < 10; i++) {
    drawLine(ctx, 0, (i * height) / 10, width, (i * height) / 10);
  }

  const midX = width / 2;
  const pad = Math.min(0.2, height * 0.12);
  const head = Math.min(0.15, width * 0.2);

  drawLine(ctx, midX, height - pad, midX, pad);
  drawLine(ctx, midX, pad, midX - head, pad + head);
  drawLine(ctx, midX, pad, midX + head, pad + head);
}

function drawSymbolLabel(ctx, item, w, h) {
  const effectiveType = item.modelType || item.type;
  if (effectiveType === 'window' || effectiveType === 'door' || effectiveType === 'opening') return;
  const cfg = getModelConfig(effectiveType);
  const label =
    effectiveType === 'construction'
      ? item.code || item.label
      : item.label || MODES[effectiveType] || cfg?.label;
  if (!label) return;

  const fontSize = Math.max(0.06, Math.min(0.14, h * 0.3, (w * 0.88) / Math.max(label.length * 0.52, 1)));
  const normAngle = ((item.angle % 360) + 360) % 360;
  const flipText = normAngle > 90 && normAngle < 270;

  ctx.save();
  ctx.translate(w / 2, h / 2);
  if (flipText) ctx.rotate(Math.PI);
  ctx.font = `600 ${fontSize}px Segoe UI`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const textW = Math.min(w * 0.92, (ctx.measureText ? ctx.measureText(label).width : label.length * fontSize * 0.55) + 0.03);
  const textH = fontSize * 1.22;
  ctx.fillStyle = 'rgba(251, 252, 251, 0.82)';
  ctx.fillRect(-textW / 2, -textH / 2, textW, textH);

  ctx.fillStyle = COLORS.textDefault;
  ctx.fillText(label, 0, 0);
  ctx.restore();
}

function renderConstructionDetails(ctx, category, w, h) {
  if (category === 'panel_board') {
    drawLine(ctx, 0, h, w, 0);
  } else if (category === 'outlet') {
    const r = Math.min(w, h) * 0.28;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  } else if (category === 'plumbing') {
    const r = Math.min(w, h) * 0.34;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, r, 0, Math.PI * 2);
    ctx.stroke();
    drawLine(ctx, w / 2 - r * 0.7, h / 2 - r * 0.7, w / 2 + r * 0.7, h / 2 + r * 0.7);
    drawLine(ctx, w / 2 + r * 0.7, h / 2 - r * 0.7, w / 2 - r * 0.7, h / 2 + r * 0.7);
  } else {
    drawLine(ctx, 0, 0, w, h);
  }
}

function renderFurnitureDetails(ctx, type, w, h) {
  if (type === 'window') {
    drawLine(ctx, 0, 0, w, 0);
  } else if (type === 'bed') {
    ctx.strokeRect(0, 0, w, Math.min(0.08, h * 0.06));
    renderBedDetails(ctx, w, h);
  } else if (type === 'stairs') {
    renderStairsDetails(ctx, w, h);
  } else if (type === 'table') {
    const inset = Math.min(0.06, w * 0.06, h * 0.08);
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  } else if (type === 'chair') {
    const arm = Math.min(0.14, w * 0.18);
    const back = Math.min(0.16, h * 0.22);
    ctx.strokeRect(0, 0, w, back);
    ctx.strokeRect(0, back, arm, h - back);
    ctx.strokeRect(w - arm, back, arm, h - back);
  } else if (type === 'tv_stand') {
    const tvW = w * 0.68;
    const tvX = (w - tvW) / 2;
    drawLine(ctx, tvX, h * 0.25, tvX + tvW, h * 0.25);
    ctx.strokeRect(w * 0.36, h * 0.25, w * 0.28, h * 0.18);
    drawLine(ctx, w * 0.33, 0, w * 0.33, h);
    drawLine(ctx, w * 0.67, 0, w * 0.67, h);
  } else if (type === 'shoe_cabinet') {
    drawLine(ctx, 0, h * 0.25, w, h * 0.25);
    drawLine(ctx, w * 0.5, h * 0.25, w * 0.5, h);
    drawLine(ctx, 0, h, w * 0.5, h * 0.25);
    drawLine(ctx, w * 0.5, h, w, h * 0.25);
  } else if (type === 'deco_wall') {
    for (let i = 1; i < 4; i++) {
      drawLine(ctx, (w * i) / 4, 0, (w * i) / 4, h);
    }
    drawLine(ctx, 0, h * 0.5, w * 0.25, h * 0.5);
    drawLine(ctx, w * 0.5, h * 0.5, w * 0.75, h * 0.5);
  } else if (type === 'upper_kitchen') {
    ctx.save();
    ctx.setLineDash([0.07, 0.05]);
    ctx.strokeRect(0.03, 0.03, Math.max(0.05, w - 0.06), Math.max(0.05, h - 0.06));
    ctx.restore();
    drawLine(ctx, w / 3, 0, w / 3, h);
    drawLine(ctx, (w * 2) / 3, 0, (w * 2) / 3, h);
  } else if (type === 'lower_kitchen') {
    // Chậu rửa + vòi nước bên trái, bếp nấu 2 vùng bên phải
    ctx.strokeRect(w * 0.06, h * 0.14, w * 0.22, h * 0.72);
    ctx.strokeRect(w * 0.3, h * 0.14, w * 0.16, h * 0.72);
    drawLine(ctx, w * 0.17, h * 0.06, w * 0.17, h * 0.24);
    const stoveX = w * 0.6;
    const stoveW = w * 0.32;
    ctx.strokeRect(stoveX, h * 0.14, stoveW, h * 0.72);
    const r = Math.min(stoveW * 0.22, h * 0.22);
    ctx.beginPath();
    ctx.arc(stoveX + stoveW * 0.3, h * 0.5, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(stoveX + stoveW * 0.72, h * 0.5, r * 0.85, 0, Math.PI * 2);
    ctx.stroke();
  } else if (type === 'fridge') {
    drawLine(ctx, 0, h * 0.82, w, h * 0.82);
    drawLine(ctx, w * 0.5, h * 0.82, w * 0.5, h);
    drawLine(ctx, 0.06, 0.06, w - 0.06, h * 0.76);
    drawLine(ctx, w - 0.06, 0.06, 0.06, h * 0.76);
  } else if (type === 'wine_cabinet') {
    drawLine(ctx, 0, 0, w, h);
    drawLine(ctx, w, 0, 0, h);
    drawLine(ctx, w * 0.5, 0, w * 0.5, h);
  } else if (type === 'dining_table') {
    const cw = Math.min(0.36, w * 0.22);
    const ch = Math.min(0.18, h * 0.22);
    for (const cx of [w * 0.16, w * 0.62]) {
      ctx.strokeRect(cx, -ch, cw, ch);
      ctx.strokeRect(cx, h, cw, ch);
    }
    ctx.strokeRect(-ch, (h - cw) / 2, ch, cw);
    ctx.strokeRect(w, (h - cw) / 2, ch, cw);
  } else if (type === 'nightstand') {
    ctx.strokeRect(w * 0.1, h * 0.12, w * 0.8, h * 0.76);
    drawLine(ctx, w * 0.35, h * 0.88, w * 0.65, h * 0.88);
  } else if (type === 'wardrobe') {
    drawLine(ctx, 0, h * 0.5, w, h * 0.5);
    const cols = 3;
    for (let i = 1; i < cols; i++) {
      drawLine(ctx, (w * i) / cols, 0, (w * i) / cols, h);
    }
  } else if (type === 'study_desk') {
    ctx.strokeRect(w * 0.7, 0, w * 0.3, h);
    const r = Math.min(w, h) * 0.24;
    ctx.beginPath();
    ctx.arc(w * 0.36, h + r * 0.85, r, 0, Math.PI * 2);
    ctx.stroke();
  } else if (type === 'vanity_table') {
    ctx.beginPath();
    ctx.ellipse(w / 2, h * 0.22, w * 0.22, h * 0.14, 0, 0, Math.PI * 2);
    ctx.stroke();
    const r = Math.min(w, h) * 0.24;
    ctx.beginPath();
    ctx.arc(w / 2, h + r * 0.85, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function renderSymbol(ctx, item, active, items = []) {
  const [width, height] = getItemSize(item);
  ctx.rotate((item.angle * Math.PI) / 180);
  ctx.fillStyle = active ? COLORS.fillActive : COLORS.fillDefault;

  if (item.type === 'door') {
    const wallBand = getDoorWallBand(item, items, state.settings.wallThickness);
    renderDoor(ctx, width, height, wallBand, active, item.doorHingeRight);
    return;
  }

  if (item.type === 'opening') {
    const top = -height / 2;
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, top - 0.02, width, height + 0.04);
    ctx.strokeStyle = active ? COLORS.strokeActive : COLORS.strokeDefault;
    drawLine(ctx, 0, top, 0, top + height);
    drawLine(ctx, width, top, width, top + height);
    if (active) {
      ctx.save();
      ctx.setLineDash([0.08, 0.06]);
      ctx.strokeRect(0, top, width, height);
      ctx.restore();
    }
    return;
  }

  const top = item.type === 'window' ? -height / 2 : 0;
  ctx.fillRect(0, top, width, height);
  ctx.strokeRect(0, top, width, height);

  if (item.type === 'construction' || (item.type === 'wall_item' && item.modelType === 'construction')) {
    renderConstructionDetails(ctx, item.category, width, height);
  } else {
    renderFurnitureDetails(ctx, item.modelType || item.type, width, height);
  }
  drawSymbolLabel(ctx, item, width, height);
}

/** Vẽ một đối tượng ký hiệu đơn lẻ (cửa, nội thất) lên ngữ cảnh Canvas. */
function drawDxfGeometry(ctx, dxf, w, h) {
  if (!dxf?.shapes) return;
  for (const [x1, y1, x2, y2] of dxf.shapes.lines || []) {
    drawLine(ctx, x1 * w, y1 * h, x2 * w, y2 * h);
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
    ctx.arc(cx * w, cy * h, Math.max(0.01, ((rx + ry) / 2) * Math.min(w, h)), 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** Cột đánh dấu: hình chữ nhật tô đậm có gạch chéo chữ X (kiểu ký hiệu cột trên bản vẽ). */
function renderColumn(ctx, item, scale, active = false, preview = false) {
  const { w, h } = item;
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(((item.angle || 0) * Math.PI) / 180);
  ctx.globalAlpha = preview ? 0.55 : 1;
  ctx.fillStyle = active ? COLORS.strokeActive : '#1f2f2b';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.1 / scale;
  drawLine(ctx, 0, 0, w, h);
  drawLine(ctx, w, 0, 0, h);
  ctx.strokeStyle = active ? COLORS.strokeActive : '#1f2f2b';
  ctx.lineWidth = 1.4 / scale;
  if (preview) ctx.setLineDash([5 / scale, 3 / scale]);
  ctx.strokeRect(0, 0, w, h);
  ctx.restore();
}

export function renderItem(ctx, item, scale, active = false, items = []) {
  if (item.type === 'wall') {
    const poly = getWallCorners(
      item.x,
      item.y,
      item.a,
      item.b,
      item.align,
      item.thickness ?? state.settings.wallThickness
    );
    if (!poly) return;
    fillWallBody(ctx, poly.corners, scale, active);
    return;
  }

  if (item.type === 'column') {
    renderColumn(ctx, item, scale, active);
    return;
  }

  ctx.save();
  ctx.translate(item.x, item.y);
  const edgePx = Math.max(0.5, Math.min(4, (state.settings.modelEdgePt ?? 1) * (4 / 3)));
  ctx.lineWidth = edgePx / scale;
  ctx.strokeStyle = active ? COLORS.strokeActive : COLORS.strokeDefault;
  ctx.fillStyle = active ? COLORS.textActive : COLORS.textDefault;

  const cfgKey = item.type === 'wall_item' ? item.modelType : item.type;
  const cfg = cfgKey ? getModelConfig(cfgKey) : null;
  const dxf = state.viewMode === 'wall' ? cfg?.wallDxf : cfg?.planDxf;
  if (dxf?.shapes) {
    const [w, h] = getItemSize(item);
    ctx.rotate((item.angle * Math.PI) / 180);
    drawDxfGeometry(ctx, dxf, w, h);
    if (state.viewMode !== 'wall') {
      drawSymbolLabel(ctx, { ...item, label: cfg?.label || item.label }, w, h);
    }
    ctx.restore();
    return;
  }

  renderSymbol(ctx, item, active, items);
  ctx.restore();
}

/** Lỗ đục tường của cửa đi / cửa sổ đang ẩn: xóa thân tường trong đoạn cửa và vẽ 2 má tường. */
function renderOpeningCut(ctx, item, items, scale) {
  const thickness = state.settings.wallThickness;
  const onWall = items.some((w) => w.type === 'wall' && getWallOpenings(w, [item], thickness).length);
  if (!onWall) return;
  const [width] = getItemSize(item);
  const [minV, maxV] = getDoorWallBand(item, items, thickness);
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(((item.angle || 0) * Math.PI) / 180);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, minV - 0.02, width, maxV - minV + 0.04);
  ctx.strokeStyle = COLORS.strokeDefault;
  ctx.lineWidth = 1.4 / scale;
  drawLine(ctx, 0, minV, 0, maxV);
  drawLine(ctx, width, minV, width, maxV);
  ctx.restore();
}

function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Khối tường trên mặt bằng: khối lồi nhô ra khỏi mặt tường (tô như thân tường), khối lõm khoét vào thân
 * tường (xóa phần thân, vẽ 3 cạnh hốc). Mép hở của hốc lõm không có nét.
 */
function renderWallBlocksPlan(ctx, items, scale, selectedIndex) {
  const thickness = state.settings.wallThickness;
  const mitered = getMiteredWalls(items, thickness);
  // Điểm nằm trong thân một tường khác (không phải tường chủ của khối)
  const insideOtherWall = (p, host) => mitered.some((mw) => mw.item !== host && pointInPoly(p, mw.corners));
  items.forEach((block, index) => {
    if (block.type !== 'wall_block') return;
    const r = resolveWallBlock(block, items, thickness);
    if (!r) return;
    const [minOff, maxOff] = getWallBodyRange(r.host, thickness);
    const face = r.side > 0 ? maxOff : minOff;
    const far = r.mode === 'recess' ? face - r.side * r.depth : face + r.side * r.depth;
    const nx = -r.uy;
    const ny = r.ux;
    const P = (sv, o) => [r.host.x + r.ux * sv + nx * o, r.host.y + r.uy * sv + ny * o];
    const active = index === selectedIndex;
    ctx.save();
    if (r.mode === 'recess') {
      // Xóa thân tường trong hốc (lấn ra ngoài mặt tường 1 px để mất nét mặt tường ở miệng hốc)
      const lip = face + (r.side * 1.5) / scale;
      ctx.fillStyle = COLORS.background;
      fillPolygon(ctx, [P(r.s0, far), P(r.s1, far), P(r.s1, lip), P(r.s0, lip)]);
    }
    // Khối lồi cao bằng tường: liền với tường chủ, và liền với tường vuông góc nếu đầu khối áp sát tường đó
    const wallH = r.host.height ?? state.settings.wallHeight;
    const merged = r.mode !== 'recess' && r.zBot <= 0.005 && r.zTop >= wallH - 0.005;
    const mid = (face + far) / 2;
    const px = 2.5 / scale;
    const touches = (sv, dir) => merged && insideOtherWall(P(sv + dir * px * 1.6, mid), r.host);
    const joinStart = touches(r.s0, -1);
    const joinEnd = touches(r.s1, 1);
    if (r.mode !== 'recess') {
      const from = merged ? face - r.side * px : face;
      const a0 = r.s0 - (joinStart ? px : 0);
      const a1 = r.s1 + (joinEnd ? px : 0);
      fillWallBody(ctx, [P(a0, from), P(a1, from), P(a1, far), P(a0, far)], scale, active);
    }
    ctx.strokeStyle = active ? COLORS.strokeActive : COLORS.strokeDefault;
    ctx.lineWidth = (active ? 2 : 1.4) / scale;
    ctx.beginPath();
    // Viền 3 cạnh; bỏ cạnh đầu khối áp vào tường khác (không nét chia)
    if (joinStart) ctx.moveTo(...P(r.s0, far));
    else {
      ctx.moveTo(...P(r.s0, face));
      ctx.lineTo(...P(r.s0, far));
    }
    ctx.lineTo(...P(r.s1, far));
    if (!joinEnd) ctx.lineTo(...P(r.s1, face));
    ctx.stroke();
    ctx.restore();
  });
}

/** Vẽ toàn bộ bản vẽ: tường vát góc liền mạch, cửa/nội thất và dimension đa tầng. */
export function renderPlanItems(ctx, items, scale, selectedIndex = -1) {
  const miteredWalls = getMiteredWalls(items, state.settings.wallThickness);

  // Lớp 1 & 2: Tường (ẩn nếu Layer Tường bị tắt)
  if (isLayerVisible('Tường')) {
    const bodies = miteredWalls.map((wall) => wall.corners);
    if (bodies.length) fillWallBody(ctx, bodies.flat(), scale, false, bodies);
    const selected = miteredWalls.find((wall) => wall.index === selectedIndex);
    if (selected) fillWallBody(ctx, selected.corners, scale, true);
    strokeWallOutline(ctx, miteredWalls, scale, selectedIndex);
    renderWallBlocksPlan(ctx, items, scale, selectedIndex);
  }

  // Lớp 3: Cửa đi, cửa sổ & đồ nội thất (không vẽ wall_item trên mặt bằng, bỏ qua Layer đang ẩn).
  // Cửa đi / cửa sổ bị ẩn vẫn giữ lỗ đục trên tường (giống chế độ 3D), chỉ không vẽ model cửa.
  items.forEach((item, index) => {
    if (item.type !== 'wall' && item.type !== 'wall_item' && item.type !== 'wall_block' && item.type !== 'dimension') {
      const isOpening = item.type === 'door' || item.type === 'window' || item.type === 'opening';
      const hidden =
        !isLayerVisible(getItemLayer(item)) || (isOpening && !isModelVisibleInView(item.type, 'plan', 'door'));
      if (hidden) {
        if (isOpening && isLayerVisible('Tường')) renderOpeningCut(ctx, item, items, scale);
        return;
      }
      renderItem(ctx, item, scale, index === selectedIndex, items);
    }
  });

  // Lớp 4: Kích thước tường (tự chia đoạn khi có cửa đi / cửa sổ)
  if (state.settings.showDims) {
    const altWalls = getAltDimWalls(items);
    const recordDims = ctx.canvas?.id === 'plan';
    if (recordDims) {
      state.planDimSegs = [];
      state.dimHandles = [];
    }
    const coplanarGroups = getCoplanarWallDimGroups(items, state.settings.wallThickness);
    const groupByRep = new Map(coplanarGroups.map((g) => [g.repIndex, g.wall]));
    items.forEach((item, idx) => {
      if (item.type === 'dimension') {
        if (!isLayerVisible('Tường')) return;
        const editingFree = state.dimEditMode && state.dimEditWall === idx;
        const before = state.dimHandles?.length ?? 0;
        currentDimWall = recordDims ? idx : -1;
        dimColorOverride = null;
        drawFreeDimension(ctx, item, idx, scale);
        if (editingFree && recordDims) {
          for (const h of state.dimHandles.slice(before)) {
            ctx.save();
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = COLORS.strokeActive;
            ctx.lineWidth = 2 / scale;
            ctx.beginPath();
            ctx.arc(h.x, h.y, 6 / scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }
        }
        return;
      }
      if (item.type !== 'wall') return;
      const dimWall = groupByRep.get(idx);
      if (!dimWall) return;
      const editing = state.dimEditMode && state.dimEditWall === idx;
      dimColorOverride = altWalls.has(item) ? state.settings.dimColor2 || '#2563eb' : null;
      currentDimWall = recordDims ? idx : -1;
      const handlesBefore = state.dimHandles?.length ?? 0;
      if (!recordDims) {
        // Xuất ảnh / bản in: không ghi chân dim
        const saved = state.dimHandles;
        state.dimHandles = [];
        drawWallDimensions(ctx, dimWall, items, scale);
        state.dimHandles = saved;
      } else {
        drawWallDimensions(ctx, dimWall, items, scale);
      }
      // Dim đang sửa: vẽ 2 chân dim kéo được
      if (editing && recordDims) {
        for (const h of state.dimHandles.slice(handlesBefore).filter((hh) => hh.side === state.dimEditSide)) {
          ctx.save();
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = COLORS.strokeActive;
          ctx.lineWidth = 2 / scale;
          ctx.beginPath();
          ctx.arc(h.x, h.y, 6 / scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
    });
    currentDimWall = -1;
    dimColorOverride = null;
  }
}

function drawGrid(ctx, { scale, origin, width, height }) {
  if (state.settings.showGrid === false) return;

  let spacingMeters = Math.max(0.01, state.settings.gridSpacing ?? 0.25);
  while (spacingMeters * scale < 10) {
    spacingMeters *= 2;
  }
  const step = spacingMeters * scale;
  const majorSpan = Math.max(spacingMeters * 4, 1);
  const isMajorLine = (pos, originAxis) => {
    const meters = (pos - originAxis) / scale;
    const ratio = meters / majorSpan;
    return Math.abs(ratio - Math.round(ratio)) < 0.02;
  };

  for (let x = ((origin[0] % step) + step) % step; x < width; x += step) {
    ctx.strokeStyle = isMajorLine(x, origin[0]) ? COLORS.gridMajor : COLORS.gridMinor;
    drawLine(ctx, x, 0, x, height);
  }

  for (let y = ((origin[1] % step) + step) % step; y < height; y += step) {
    ctx.strokeStyle = isMajorLine(y, origin[1]) ? COLORS.gridMajor : COLORS.gridMinor;
    drawLine(ctx, 0, y, width, y);
  }
}

function drawStartMarker(ctx, point, scale) {
  ctx.fillStyle = COLORS.preview;
  ctx.beginPath();
  ctx.arc(point[0], point[1], 4 / scale, 0, Math.PI * 2);
  ctx.fill();
}

function drawAxisGuide(ctx, start, dir, scale) {
  if (!dir) return;
  ctx.save();
  ctx.strokeStyle = COLORS.preview;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1.25 / scale;
  ctx.setLineDash([6 / scale, 5 / scale]);
  drawLine(ctx, start[0], start[1], start[0] + dir[0] * 100, start[1] + dir[1] * 100);
  ctx.restore();
}

function resolveWallPreviewSegment(start, hover, lockedDir) {
  const rawSize = $('distance')?.value;
  const typed = state.hasTypedSize
    ? getPreviewSize('wall', rawSize, state.settings.unit)
    : null;
  const dir = lockedDir || getDirectionVector(start, hover);

  if (typed && dir) {
    const roughEnd = [start[0] + dir[0] * typed.length, start[1] + dir[1] * typed.length];
    if (!state.wallAutoSnap) return { start, end: roughEnd };
    const { start: s0 } = snapWallSegmentToExistingFaces(
      state.items,
      start,
      roughEnd,
      state.settings.wallThickness,
      { snapEnd: false }
    );
    const e0 = [s0[0] + dir[0] * typed.length, s0[1] + dir[1] * typed.length];
    return snapWallSegmentToExistingFaces(state.items, s0, e0, state.settings.wallThickness);
  }

  const rawEnd =
    lockedDir && hover ? projectPointOnRay(start, hover, lockedDir) : hover || start;
  if (!state.wallAutoSnap) return { start, end: rawEnd };
  return snapWallSegmentToExistingFaces(state.items, start, rawEnd, state.settings.wallThickness);
}

function drawObjectSnapMarker(ctx, vertex, scale) {
  if (!vertex) return;
  const half = 5 / scale;
  ctx.save();
  ctx.strokeStyle = COLORS.preview;
  ctx.lineWidth = 1.6 / scale;
  ctx.strokeRect(vertex[0] - half, vertex[1] - half, half * 2, half * 2);
  ctx.restore();
}

function drawWallAlignBadge(ctx, x, y, align, scale) {
  const label = align === 'freehand' ? 'Tay' : align === 'column' ? 'Cột' : align === 'outer' ? 'Ng' : 'Tr';
  const offsetX = 12 / scale;
  const offsetY = -12 / scale;
  const boxW = (align === 'column' || align === 'freehand' ? 32 : 24) / scale;
  const boxH = 18 / scale;

  ctx.save();
  ctx.translate(x + offsetX, y + offsetY);
  ctx.fillStyle = COLORS.textActive;
  ctx.fillRect(0, -boxH, boxW, boxH);
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${11 / scale}px Segoe UI`;
  ctx.textAlign = 'center';
  ctx.fillText(label, boxW / 2, -4.5 / scale);
  ctx.restore();
}

function drawWallPreview(ctx, start, end, scale) {
  const wall = getWallCorners(
    start[0],
    start[1],
    end[0],
    end[1],
    state.wallAlign,
    state.settings.wallThickness
  );

  if (wall) {
    // 1. Vẽ thân tường có độ dày dạng hình mờ
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = COLORS.preview;
    fillPolygon(ctx, wall.corners);
    ctx.restore();

    // 2. Vẽ đậm cạnh nhận làm chiều dài (mép Ngoài hoặc mép Trong)
    ctx.save();
    ctx.strokeStyle = COLORS.strokeActive;
    ctx.lineWidth = 3 / scale;
    drawLine(ctx, wall.refStart[0], wall.refStart[1], wall.refEnd[0], wall.refEnd[1]);
    ctx.restore();

    // 3. Nhãn chiều dài thực tế của cạnh chuẩn
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const len = Math.hypot(dx, dy);
    if (len >= 0.01) {
      const sign = state.wallAlign === 'outer' ? 1 : -1;
      const ux = dx / len;
      const uy = dy / len;
      drawDimText(
        ctx,
        (start[0] + end[0]) / 2,
        (start[1] + end[1]) / 2,
        ux,
        uy,
        -uy * sign,
        ux * sign,
        formatLength(len, state.settings),
        scale
      );
    }
  }

  drawStartMarker(ctx, start, scale);
  drawWallAlignBadge(ctx, end[0], end[1], state.wallAlign, scale);
}

function drawRotatePivots(ctx, item, scale) {
  if (!item || getRotateStep(item.type) === 0) return;
  const pivots = getSymbolRotatePivots(item);

  pivots.forEach(([px, py], idx) => {
    const isSelected = idx === state.rotatePivotIndex;
    const radius = (isSelected ? 6 : 4.5) / scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fillStyle = isSelected ? COLORS.strokeActive : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.8 / scale;
    ctx.strokeStyle = COLORS.strokeActive;
    ctx.stroke();
    ctx.restore();
  });
}

function drawScaleHandles(ctx, item, scale) {
  const handles = getModelScaleHandles(item);
  if (!handles.length) return;
  const [w, h] = getItemSize(item);
  const rad = ((item.angle || 0) * Math.PI) / 180;
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(rad);
  ctx.strokeStyle = COLORS.strokeActive;
  ctx.lineWidth = 1.2 / scale;
  ctx.setLineDash([4 / scale, 3 / scale]);
  ctx.strokeRect(0, 0, w, h);
  ctx.restore();

  const half = 4.5 / scale;
  const activeKey = state.scaleDrag?.handleKey;
  ctx.save();
  ctx.lineWidth = 1.6 / scale;
  ctx.strokeStyle = COLORS.strokeActive;
  for (const hd of handles) {
    ctx.fillStyle = activeKey === hd.key ? '#facc15' : '#ffffff';
    ctx.fillRect(hd.x - half, hd.y - half, half * 2, half * 2);
    ctx.strokeRect(hd.x - half, hd.y - half, half * 2, half * 2);
  }
  ctx.restore();
}

function drawPreview(ctx, scale) {
  const { mode, hover, start, lockedDir, snappedVertex, selected, items } = state;

  // Sửa dim: dấu điểm bắt dưới chuột (tròn = góc, vuông = cạnh, chữ X = giao đường suy ra) + đường suy ra
  if (state.dimEditMode && state.dimSnap) {
    const sn = state.dimSnap;
    ctx.save();
    ctx.strokeStyle = COLORS.strokeActive;
    ctx.fillStyle = COLORS.strokeActive;
    ctx.lineWidth = 1.6 / scale;
    const [qx, qy] = sn.p;
    const r6 = 5 / scale;
    if (sn.kind === 'point') {
      ctx.beginPath();
      ctx.arc(qx, qy, r6, 0, Math.PI * 2);
      ctx.fill();
    } else if (sn.kind === 'edge') {
      ctx.strokeRect(qx - r6, qy - r6, r6 * 2, r6 * 2);
    } else {
      drawLine(ctx, qx - r6, qy - r6, qx + r6, qy + r6);
      drawLine(ctx, qx - r6, qy + r6, qx + r6, qy - r6);
    }
    ctx.setLineDash([3 / scale, 3 / scale]);
    ctx.lineWidth = 1 / scale;
    for (const from of [sn.infer, sn.inferX, sn.inferY].filter(Boolean)) drawLine(ctx, from[0], from[1], qx, qy);
    ctx.restore();
  }

  // Sửa dim: đang tạo dim 2 điểm — đoạn đo từ điểm 1 tới chuột
  if (state.dimEditMode && state.dimDraft && hover) {
    const p1 = state.dimDraft.p1;
    ctx.save();
    ctx.strokeStyle = COLORS.strokeActive;
    ctx.fillStyle = COLORS.strokeActive;
    ctx.lineWidth = 1.4 / scale;
    ctx.setLineDash([5 / scale, 4 / scale]);
    drawLine(ctx, p1[0], p1[1], hover[0], hover[1]);
    ctx.setLineDash([]);
    for (const p of [p1, hover]) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], 4 / scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = `600 ${12 / scale}px Segoe UI`;
    ctx.fillText(formatLength(Math.hypot(hover[0] - p1[0], hover[1] - p1[1]), state.settings), hover[0] + 10 / scale, hover[1] - 10 / scale);
    ctx.restore();
  }
  const rawSize = $('distance')?.value;
  const unit = state.settings.unit;

  if (mode === 'rotate' && selected >= 0) {
    drawRotatePivots(ctx, items[selected], scale);
    return;
  }

  if ((state.viewMode === 'plan' || state.viewMode === 'top') && selected >= 0 && items[selected]) {
    drawScaleHandles(ctx, items[selected], scale);
  }

  // Đường dóng khi di chuyển tường bắt neo vào cạnh/góc tường khác (nét đứt màu xanh lá, hỗ trợ nhiều điểm)
  if (state.wallSnapGuides?.length) {
    ctx.save();
    ctx.strokeStyle = '#16a34a';
    ctx.fillStyle = '#16a34a';
    ctx.lineWidth = 1.4 / scale;
    const r = 4.5 / scale;
    for (const [gFrom, gTo] of state.wallSnapGuides) {
      ctx.setLineDash([5 / scale, 4 / scale]);
      drawLine(ctx, gFrom[0], gFrom[1], gTo[0], gTo[1]);
      ctx.setLineDash([]);
      ctx.strokeRect(gTo[0] - r, gTo[1] - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  const conMeta = getConstructionItemMeta(mode);
  const isCustom = isCustomModelKey(mode);
  const isSymbol = Boolean(SYMBOLS[mode]) || Boolean(conMeta) || isCustom;

  if (mode === 'wall' || mode === 'column' || isSymbol) {
    drawObjectSnapMarker(ctx, snappedVertex, scale);
  } else {
    return;
  }

  if (state.viewMode === 'wall' && state.activeWallView && isSymbol && hover) {
    const cfg = getModelConfig(mode, conMeta?.category, conMeta?.label);
    const parsedSize = getPreviewSize(mode, rawSize, unit);
    const w = parsedSize?.w ?? cfg?.w ?? 0.6;
    const h =
      mode === 'door'
        ? Math.min(2.1, state.settings.wallHeight)
        : mode === 'window'
          ? Math.min(1.2, state.settings.wallHeight * 0.45)
          : parsedSize?.h ?? cfg?.c ?? cfg?.h ?? 0.6;
    const scene = projectElevationScene(
      state.items,
      state.activeWallView,
      state.settings.wallHeight,
      state.settings.wallThickness
    );
    const placed = clampElevationPlacement(
      hover[0] - w / 2,
      hover[1] - h / 2,
      w,
      h,
      mode,
      scene,
      state.settings.wallHeight
    );
    ctx.save();
    ctx.globalAlpha = 0.65;
    if ((mode === 'door' || mode === 'window') && !cfg?.wallDxf) {
      drawElevationOpening(ctx, { type: mode, x: placed.x, y: placed.y, w: placed.w, h: placed.h }, scale, true);
    } else {
      renderItem(
        ctx,
        {
          type: 'wall_item',
          wallIndex: placed.wallIndex,
          modelType: conMeta ? 'construction' : mode,
          category: conMeta?.category || cfg?.group,
          label: conMeta?.label || cfg?.label || MODES[mode] || 'Model',
          code: conMeta?.code,
          x: placed.x,
          y: placed.y,
          angle: 0,
          w: placed.w,
          h: placed.h,
        },
        scale,
        true,
        state.items
      );
    }
    ctx.restore();
    return;
  }

  const buildPreviewItem = (x, y, angle) => {
    const cfg = getModelConfig(mode, conMeta?.category, conMeta?.label);
    const size = getPreviewSize(mode, rawSize, unit) || { w: cfg?.w ?? 0.6, h: cfg?.h ?? 0.6 };
    if (conMeta) {
      return {
        type: 'construction',
        category: conMeta.category,
        label: conMeta.label,
        code: conMeta.code,
        x,
        y,
        angle,
        w: size.w,
        h: size.h,
      };
    }
    const item = { type: mode, x, y, angle, ...size };
    if (mode === 'window') {
      return snapWindowToWall(item, [x, y], state.items, state.settings.wallThickness, 0.35);
    }
    return item;
  };

  if (mode === 'wall' && state.wallEraserMode) {
    const p = state.hoverRaw || hover;
    if (p) {
      const target = eraseWallSegmentAt(items, p, scale, state.settings.wallThickness);
      if (target) {
        const w = target.wall;
        const poly = getWallCorners(
          target.erasedStart[0],
          target.erasedStart[1],
          target.erasedEnd[0],
          target.erasedEnd[1],
          w.align,
          w.thickness ?? state.settings.wallThickness
        );
        ctx.save();
        ctx.fillStyle = 'rgba(217, 56, 41, 0.32)';
        fillPolygon(ctx, poly.corners);
        ctx.strokeStyle = '#d93829';
        ctx.lineWidth = 2.2 / scale;
        ctx.setLineDash([6 / scale, 4 / scale]);
        tracePolygon(ctx, poly.corners);
        ctx.stroke();
        ctx.restore();
      }
    }
    return;
  }

  if (mode === 'wall' && state.freehandMode) {
    const stroke = state.freeStroke;
    if (stroke) {
      if (stroke.pts.length > 1) {
        ctx.save();
        ctx.strokeStyle = COLORS.strokeActive;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 2 / scale;
        ctx.beginPath();
        stroke.pts.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.stroke();
        ctx.restore();
        const useSnap = Boolean(state.wallAutoSnap);
        const ortho = Boolean(state.freehandOrthoLock);
        const seg = recognizeFreehandWall(
          useSnap && stroke.endSnap ? [...stroke.pts, stroke.endSnap] : stroke.pts,
          stroke.start,
          { lockX: ortho, lockY: ortho }
        );
        if (seg) {
          const joined = useSnap
            ? connectFreehandWall(items, seg.start, seg.end)
            : { start: seg.start, end: seg.end };
          drawWallPreview(ctx, joined.start, joined.end, scale);
        }
      } else if (stroke.start) {
        ctx.save();
        ctx.fillStyle = COLORS.strokeActive;
        ctx.beginPath();
        ctx.arc(stroke.start[0], stroke.start[1], 4 / scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (hover) {
      drawWallAlignBadge(ctx, hover[0], hover[1], 'freehand', scale);
    }
    return;
  }

  if (mode === 'column') {
    // Xem trước cột vừa với tường dưới chuột
    const p = state.hoverRaw || hover;
    if (p) {
      const col = findColumnAt(items, p, state.settings.wallThickness);
      if (col) {
        renderColumn(ctx, col, scale, false, true);
        const label = `${formatLength(col.w, state.settings)} × ${formatLength(col.h, state.settings)}`;
        ctx.save();
        ctx.font = `600 ${12 / scale}px Segoe UI`;
        ctx.fillStyle = COLORS.textActive;
        ctx.fillText(label, p[0] + 14 / scale, p[1] + 26 / scale);
        ctx.restore();
      }
      drawWallAlignBadge(ctx, p[0], p[1], 'column', scale);
    }
    return;
  }

  if (!start) {
    if (mode === 'wall' && hover) {
      drawWallAlignBadge(ctx, hover[0], hover[1], state.wallAlign, scale);
    } else if (hover && isSymbol) {
      ctx.globalAlpha = 0.6;
      let previewItem = buildPreviewItem(hover[0], hover[1], 0);
      if (mode === 'window' || mode === 'opening') {
        previewItem = snapWindowToWall(previewItem, hover, items, state.settings.wallThickness, 1.5);
      } else if (mode === 'door') {
        const swIdx = state.doorSwingIndex || 0;
        const swing = swIdx >= 2 ? 'outward' : 'inward';
        const hingeRight = swIdx % 2 === 1;
        previewItem = snapDoorToWall(previewItem, hover, items, swing, state.settings.wallThickness, 1.5, hingeRight);
      }
      renderItem(ctx, previewItem, scale, true, state.items);
    }
    return;
  }

  const activeDir = lockedDir || getDirectionVector(start, hover);
  drawAxisGuide(ctx, start, lockedDir, scale);

  if (mode === 'wall') {
    const preview = resolveWallPreviewSegment(start, hover, lockedDir);
    drawWallPreview(ctx, preview.start, preview.end, scale);
    return;
  }

  if (isSymbol) {
    const angle = directionToAngle(activeDir);

    if (!lockedDir && activeDir) {
      drawAxisGuide(ctx, start, activeDir, scale);
    }

    ctx.save();
    ctx.globalAlpha = 0.65;
    renderItem(ctx, buildPreviewItem(start[0], start[1], angle), scale, true, state.items);
    ctx.restore();
    drawStartMarker(ctx, start, scale);
  }
}

function drawHoveredWallFace(ctx, face, scale) {
  if (!face) return;
  const { p1, p2, v, valid } = face;
  const mx = (p1[0] + p2[0]) / 2;
  const my = (p1[1] + p2[1]) / 2;
  const arrowLen = 0.45;
  const ax = mx - v[0] * arrowLen;
  const ay = my - v[1] * arrowLen;
  const color = valid ? '#d92d20' : '#9aa8a3';

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 4 / scale;
  ctx.lineCap = 'round';
  drawLine(ctx, p1[0], p1[1], p2[0], p2[1]);

  // Mũi tên hướng nhìn trên cạnh tường
  ctx.lineWidth = 2.2 / scale;
  drawLine(ctx, ax, ay, mx, my);
  const head = 10 / scale;
  const ang = Math.atan2(v[1], v[0]);
  ctx.beginPath();
  ctx.moveTo(mx, my);
  ctx.lineTo(mx - head * Math.cos(ang - 0.5), my - head * Math.sin(ang - 0.5));
  ctx.lineTo(mx - head * Math.cos(ang + 0.5), my - head * Math.sin(ang + 0.5));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawStandingWidget(ctx, standingPoint, hoveredFace, scale) {
  if (!standingPoint) return;
  const [sx, sy] = standingPoint;

  ctx.save();
  // Đường ngắm tự động từ vị trí đứng tới mặt tường đang hover hợp lệ
  if (hoveredFace?.valid) {
    const mx = (hoveredFace.p1[0] + hoveredFace.p2[0]) / 2;
    const my = (hoveredFace.p1[1] + hoveredFace.p2[1]) / 2;
    ctx.strokeStyle = '#d92d20';
    ctx.lineWidth = 1.6 / scale;
    ctx.setLineDash([5 / scale, 4 / scale]);
    drawLine(ctx, sx, sy, mx, my);
    ctx.setLineDash([]);
  }

  // Tâm vị trí đứng
  ctx.beginPath();
  ctx.arc(sx, sy, 10 / scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(13, 135, 109, 0.16)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(sx, sy, 6 / scale, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.strokeActive;
  ctx.fill();
  ctx.lineWidth = 2 / scale;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();
}

export function drawElevationOpening(ctx, op, scale, isSelected = false) {
  ctx.save();
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(op.x, op.y, op.w, op.h);

  ctx.strokeStyle = isSelected ? '#d92d20' : COLORS.strokeDefault;
  ctx.lineWidth = (isSelected ? 2.4 : 1.5) / scale;
  ctx.strokeRect(op.x, op.y, op.w, op.h);

  const frame = Math.min(0.05, op.w * 0.08);
  ctx.strokeRect(op.x + frame, op.y + frame, op.w - frame * 2, op.h - (op.type === 'door' ? frame : frame * 2));

  if (op.type === 'door') {
    // Ký hiệu nét đứt hướng mở cánh (đỉnh nhọn phía bản lề) + tay nắm cửa phía mở
    const hinge = op.hingeRight ? op.x + op.w - frame : op.x + frame;
    const latch = op.hingeRight ? op.x + frame : op.x + op.w - frame;
    ctx.save();
    ctx.setLineDash([4 / scale, 3 / scale]);
    ctx.lineWidth = 1 / scale;
    drawLine(ctx, latch, op.y + frame, hinge, op.y + op.h / 2);
    drawLine(ctx, latch, op.y + op.h, hinge, op.y + op.h / 2);
    ctx.restore();
    ctx.fillStyle = COLORS.strokeDefault;
    ctx.beginPath();
    ctx.arc(latch + Math.sign(hinge - latch) * frame * 1.2, op.y + op.h * 0.52, 3 / scale, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Chia đố giữa cửa sổ
    drawLine(ctx, op.x + op.w / 2, op.y + frame, op.x + op.w / 2, op.y + op.h - frame);
  }
  ctx.restore();
}

function drawElevationMinimap(wallView, items) {
  const miniWrap = $('elevation-minimap');
  const mini = $('elevation-minimap-canvas') || miniWrap;
  if (!miniWrap || !mini) return;

  const show = state.viewMode === 'wall' && Boolean(wallView);
  miniWrap.hidden = !show;
  if (!show) return;

  const activeLetter = getCardinalDirectionLetter(wallView.v);
  miniWrap.querySelectorAll?.('.minimap-dir')?.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset?.dir === activeLetter);
  });

  const ctx = mini.getContext?.('2d');
  if (!ctx) return;

  const w = mini.width || 112;
  const h = mini.height || 112;
  ctx.clearRect?.(0, 0, w, h);

  const [bx, by, ba, bb] = getPlanBounds(items, state.settings.wallThickness);
  const pad = 10;
  const scale = Math.min((w - pad * 2) / Math.max(ba - bx, 1), (h - pad * 2) / Math.max(bb - by, 1));
  const ox = w / 2 - ((bx + ba) * scale) / 2;
  const oy = h / 2 - ((by + bb) * scale) / 2;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  items.forEach((item) => {
    if (item.type !== 'wall') return;
    ctx.strokeStyle = COLORS.strokeDefault;
    ctx.lineWidth = 1.5 / scale;
    drawLine(ctx, item.x, item.y, item.a, item.b);
  });

  // Đoạn mặt tường đang nhìn thấy trên mặt đứng (đã trừ phần bị tường phía trước che)
  const scene = projectElevationScene(items, wallView, state.settings.wallHeight, state.settings.wallThickness);
  ctx.strokeStyle = '#d92d20';
  ctx.lineWidth = 2.8 / scale;
  for (const piece of scene.walls) {
    if (!piece.facePts) continue;
    const [fa, fb] = piece.facePts;
    const [ua, ub] = piece.faceU;
    const span = ub - ua;
    if (Math.abs(span) < 1e-6) continue;
    const at = (uv) => {
      const t = (uv - ua) / span;
      return [fa[0] + (fb[0] - fa[0]) * t, fa[1] + (fb[1] - fa[1]) * t];
    };
    const [x1, y1] = at(piece.minU);
    const [x2, y2] = at(piece.maxU);
    drawLine(ctx, x1, y1, x2, y2);
  }

  if (state.standingPoint) {
    const [sx, sy] = state.standingPoint;
    ctx.fillStyle = COLORS.strokeActive;
    ctx.beginPath();
    ctx.arc(sx, sy, 3.5 / scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#d92d20';
    ctx.lineWidth = 1.6 / scale;
    drawLine(ctx, sx, sy, sx + wallView.v[0] * 0.7, sy + wallView.v[1] * 0.7);
  }
  ctx.restore();
}

function drawElevationItemFourWayDims(ctx, item, itemIndex, scene, maxWallH, scale) {
  // Khung bao thật (đã tính góc xoay) để dim bám đúng model
  const box = item._elevBox || getElevationItemBox(item);
  const { w, h } = box;
  const itemX = box.x;
  const itemY = box.y;
  const midX = itemX + w / 2;
  const midY = itemY + h / 2;

  // Chỉ tính dim 4 hướng trong phạm vi mảng tường chứa đối tượng
  // Tường bị che một phần có nhiều mảng: lấy mảng chứa tâm đối tượng
  const inPiece = (entry) => !entry.isSideSection && midX >= entry.minU - 0.02 && midX <= entry.maxU + 0.02;
  const hostWall =
    (item.wallIndex != null &&
      (scene.walls.find((entry) => entry.index === item.wallIndex && inPiece(entry)) ||
        scene.walls.find((entry) => entry.index === item.wallIndex))) ||
    scene.walls.find(inPiece);
  const { minU: wallMinU, maxU: wallMaxU } = getElevationRoomSpan(scene, hostWall, midX);
  const wallH = hostWall ? hostWall.h : maxWallH;
  const wallTopY = maxWallH - wallH;

  const distLeft = Math.max(0, itemX - wallMinU);
  const distRight = Math.max(0, wallMaxU - (itemX + w));
  const distTop = Math.max(0, itemY - wallTopY);
  const distBottom = Math.max(0, maxWallH - (itemY + h));

  const hitboxes = state.elevationDimHitboxes || [];

  const drawGuideDim = (kind, x1, y1, x2, y2, valMeters, tx, ty, color = '#d92d20') => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.1 / scale;
    ctx.setLineDash([4 / scale, 3 / scale]);
    drawLine(ctx, x1, y1, x2, y2);
    ctx.setLineDash([]);

    const label = formatLength(valMeters, state.settings);
    const fontSize = state.settings.dimFontSize;
    ctx.font = `600 ${fontSize / scale}px Segoe UI`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textW =
      (ctx.measureText ? ctx.measureText(label).width : (label.length * fontSize * 0.6) / scale) +
      6 / scale;
    const textH = (fontSize + 4) / scale;
    ctx.fillStyle = 'rgba(251, 252, 251, 0.92)';
    ctx.fillRect(tx - textW / 2, ty - textH / 2, textW, textH);
    ctx.fillStyle = color;
    ctx.fillText(label, tx, ty);
    ctx.restore();

    hitboxes.push({
      kind,
      itemIndex,
      x: tx,
      y: ty,
      valueMeters: valMeters,
      minU: wallMinU,
      maxU: wallMaxU,
      wallHeight: wallH,
      maxWallH,
    });
  };

  drawGuideDim('left', wallMinU, midY, itemX, midY, distLeft, (wallMinU + itemX) / 2, midY);
  drawGuideDim('right', itemX + w, midY, wallMaxU, midY, distRight, (itemX + w + wallMaxU) / 2, midY);
  drawGuideDim('top', midX, wallTopY, midX, itemY, distTop, midX, (wallTopY + itemY) / 2);
  drawGuideDim('bottom', midX, itemY + h, midX, maxWallH, distBottom, midX, (itemY + h + maxWallH) / 2);

  // Kích thước Dài & Cao của chính đối tượng hiển thị màu xanh để dễ phân biệt
  drawGuideDim('width', itemX, itemY - 0.14, itemX + w, itemY - 0.14, w, midX, itemY - 0.14, COLORS.strokeActive);
  drawGuideDim('height', itemX + w + 0.16, itemY, itemX + w + 0.16, itemY + h, h, itemX + w + 0.16, midY, COLORS.strokeActive);

  state.elevationDimHitboxes = hitboxes;
}

function drawWallElevation(ctx, wallView, items, scale, selectedIndex) {
  const defaultWallH = state.settings.wallHeight;
  const scene = projectElevationScene(
    items,
    wallView,
    defaultWallH,
    state.settings.wallThickness
  );
  const maxWallH = scene.maxWallH || defaultWallH;
  state.elevationDimHitboxes = [];

  // Vẽ tất cả các bức tường lộ diện theo hướng nhìn với chiều cao riêng từng mảng tường
  for (const w of scene.walls) {
    const width = w.maxU - w.minU;
    const topY = maxWallH - w.h;
    ctx.save();
    ctx.fillStyle = w.isSideSection ? '#e5eeea' : w.isPrimary ? '#f4f8f6' : '#f8fbfa';
    ctx.fillRect(w.minU, topY, width, w.h);
    ctx.strokeStyle = w.isPrimary ? COLORS.strokeActive : COLORS.strokeDefault;
    ctx.lineWidth = (w.isPrimary ? 2 : 1.3) / scale;
    ctx.strokeRect(w.minU, topY, width, w.h);
    ctx.restore();
  }

  // Đường sàn đậm ở đáy toàn bộ mặt đứng
  ctx.save();
  ctx.strokeStyle = COLORS.strokeDefault;
  ctx.lineWidth = 2.6 / scale;
  drawLine(ctx, scene.minU - 0.25, maxWallH, scene.maxU + 0.25, maxWallH);
  ctx.restore();

  // Hiển thị cửa đi & cửa sổ tương ứng trên mặt đứng theo cấu hình Model 2D & Layer
  const visibleOpenings = scene.openings.filter(
    (op) =>
      isModelVisibleInView(op.type, 'wall', 'door') &&
      isLayerVisible(getItemLayer(items[op.itemIndex]))
  );
  for (const op of visibleOpenings) {
    // Cửa bị tường phía trước che một phần: chỉ vẽ phần nhìn thấy
    const clipped = op.vx0 > op.x + 0.005 || op.vx1 < op.x + op.w - 0.005;
    ctx.save();
    if (clipped) {
      ctx.beginPath();
      ctx.rect(op.vx0, op.y - 1, op.vx1 - op.vx0, op.h + 2);
      ctx.clip();
    }
    drawElevationOpening(ctx, op, scale, op.itemIndex === selectedIndex);
    ctx.restore();
  }

  // Khối tường lồi / lõm trên mặt đứng (chỉ phần nhìn thấy)
  if (isLayerVisible('Tường')) {
    for (const bl of scene.blocks || []) {
      const active = bl.itemIndex === selectedIndex;
      ctx.save();
      ctx.beginPath();
      ctx.rect(bl.vx0, bl.y - 1, bl.vx1 - bl.vx0, bl.h + 2);
      ctx.clip();
      ctx.fillStyle = bl.mode === 'recess' ? '#dde6e2' : '#eef3f1';
      ctx.fillRect(bl.x, bl.y, bl.w, bl.h);
      ctx.strokeStyle = active ? '#d92d20' : COLORS.strokeDefault;
      ctx.lineWidth = (active ? 2.2 : 1.3) / scale;
      ctx.strokeRect(bl.x, bl.y, bl.w, bl.h);
      if (bl.mode === 'recess') {
        // Viền trong thể hiện chiều sâu hốc
        const inset = Math.min(0.05, bl.w * 0.1, bl.h * 0.1);
        ctx.lineWidth = 0.9 / scale;
        ctx.strokeRect(bl.x + inset, bl.y + inset, bl.w - inset * 2, bl.h - inset * 2);
      }
      ctx.restore();
    }
  }

  // Vẽ các model đặt trên mặt đứng tường
  const visibleWalls = new Set(scene.walls.map((w) => w.index));
  visibleWalls.add(wallView.wallIndex);
  items.forEach((item, idx) => {
    if (
      item.type === 'wall_item' &&
      visibleWalls.has(item.wallIndex) &&
      isElevationWallItemVisible(item, scene, wallView.wallIndex) &&
      isLayerVisible(getItemLayer(item))
    ) {
      renderItem(ctx, item, scale, idx === selectedIndex, items);
    }
  });

  // Dim các cạnh giống mặt bằng: dim từng đoạn tường/cửa (Tầng 1) + dim tổng (Tầng 2) + chiều cao
  if (state.settings.showDims) {
    const gap = Math.max(0, state.settings.dimOffset);
    const tier1Dist = gap + 0.25;
    const extOver = 0.05;

    // Thu thập các điểm chia trên trục U từ tường và cửa đi/cửa sổ
    const splitPoints = new Set([scene.minU, scene.maxU]);
    for (const w of scene.walls) {
      splitPoints.add(w.minU);
      splitPoints.add(w.maxU);
    }
    for (const op of scene.openings) {
      splitPoints.add(op.vx0);
      splitPoints.add(op.vx1);
    }
    for (const bl of scene.blocks || []) {
      splitPoints.add(bl.vx0);
      splitPoints.add(bl.vx1);
    }
    const sortedSplits = [...splitPoints].sort((a, b) => a - b);
    const segments = [];
    for (let i = 0; i < sortedSplits.length - 1; i++) {
      if (sortedSplits[i + 1] - sortedSplits[i] > 0.02) {
        segments.push([sortedSplits[i], sortedSplits[i + 1]]);
      }
    }

    for (const [s, e] of segments) {
      const isWholeUnsplitWall =
        scene.walls.length > 1 &&
        scene.walls.some((w) => Math.abs(w.minU - s) < 0.02 && Math.abs(w.maxU - e) < 0.02);
      if (isWholeUnsplitWall) continue;
      drawDimSegment(ctx, 0, 0, 1, 0, 0, -1, s, e, tier1Dist, gap, tier1Dist + extOver, scale);
    }

    if (scene.walls.length > 1) {
      // Tầng 2: Dim tổng từng mảng tường (cùng cao độ dim)
      const tier2Dist = tier1Dist + 0.28;
      for (const w of scene.walls) {
        drawDimSegment(ctx, 0, 0, 1, 0, 0, -1, w.minU, w.maxU, tier2Dist, gap, tier2Dist + extOver, scale);
      }
      // Tầng 3: Dim tổng toàn bộ mặt đứng
      const tier3Dist = tier2Dist + 0.28;
      drawDimSegment(
        ctx,
        0,
        0,
        1,
        0,
        0,
        -1,
        scene.minU,
        scene.maxU,
        tier3Dist,
        gap,
        tier3Dist + extOver,
        scale
      );
    } else if (segments.length > 1) {
      const tier2Dist = tier1Dist + 0.28;
      drawDimSegment(
        ctx,
        0,
        0,
        1,
        0,
        0,
        -1,
        scene.minU,
        scene.maxU,
        tier2Dist,
        gap,
        tier2Dist + extOver,
        scale
      );
    }

    // Dim chiều cao riêng của mảng tường trái & mảng tường phải (click để sửa độc lập)
    const sortedWallsByU = [...scene.walls].sort((a, b) => a.minU - b.minU);
    const leftWall = sortedWallsByU[0];
    const rightWall = sortedWallsByU[sortedWallsByU.length - 1];
    const leftH = leftWall ? leftWall.h : defaultWallH;
    const rightH = rightWall ? rightWall.h : defaultWallH;
    const leftTop = maxWallH - leftH;
    const rightTop = maxWallH - rightH;

    drawDimSegment(ctx, scene.minU, 0, 0, 1, -1, 0, leftTop, maxWallH, tier1Dist, gap, tier1Dist + extOver, scale);
    drawDimSegment(ctx, scene.maxU, 0, 0, 1, 1, 0, rightTop, maxWallH, tier1Dist, gap, tier1Dist + extOver, scale);
    state.elevationDimHitboxes.push(
      {
        kind: 'wall_height',
        itemIndex: leftWall ? leftWall.index : -1,
        x: scene.minU - tier1Dist,
        y: (leftTop + maxWallH) / 2,
        valueMeters: leftH,
        minU: scene.minU,
        maxU: scene.maxU,
        wallHeight: leftH,
      },
      {
        kind: 'wall_height',
        itemIndex: rightWall ? rightWall.index : -1,
        x: scene.maxU + tier1Dist,
        y: (rightTop + maxWallH) / 2,
        valueMeters: rightH,
        minU: scene.minU,
        maxU: scene.maxU,
        wallHeight: rightH,
      }
    );
  }

  // Dim 4 hướng & kích thước của model / cửa khi chọn hoặc di chuyển
  const activeItem = selectedIndex >= 0 ? items[selectedIndex] : null;
  if (activeItem?.type === 'wall_item') {
    drawElevationItemFourWayDims(ctx, activeItem, selectedIndex, scene, maxWallH, scale);
  } else if (activeItem?.type === 'window' || activeItem?.type === 'door' || activeItem?.type === 'opening') {
    const op = scene.openings.find((entry) => entry.itemIndex === selectedIndex);
    if (op) {
      drawElevationItemFourWayDims(
        ctx,
        { ...activeItem, wallIndex: op.wallIndex, _elevBox: { x: op.x, y: op.y, w: op.w, h: op.h } },
        selectedIndex,
        scene,
        maxWallH,
        scale
      );
    }
  }
}

/**
 * Vẽ cửa sổ kính lúp hình tròn phóng to 2× gần vị trí đặt tay thực tế khi vẽ tay,
 * giúp quan sát rõ điểm đặt (điểm I / góc tường) không bị ngón tay che khuất.
 */
function drawFreehandLoupe(ctx, viewport, items, selected) {
  if (state.viewMode !== 'plan' || state.mode !== 'wall' || !state.freehandMode) return;
  const stroke = state.freeStroke;
  if (!stroke?.pointer) return;

  const [px, py] = stroke.pointer;
  const { width, height, origin, scale } = viewport;
  const radius = Math.min(64, Math.max(46, Math.round(Math.min(width, height) * 0.15)));
  const margin = 12;
  const fingerGap = 48;

  // Đặt cửa sổ ngay phía trên ngón tay; nếu sát mép trên thì tự lật xuống dưới hoặc lệch ngang
  let cx = Math.max(radius + margin, Math.min(width - radius - margin, px));
  let cy = py - radius - fingerGap;
  if (cy - radius < margin) {
    cy = py + radius + fingerGap;
  }
  cy = Math.max(radius + margin, Math.min(height - radius - margin, cy));

  // Nếu vẫn quá gần ngón tay (góc màn hình hẹp), dịch sang trái hoặc phải ngón tay
  if (Math.hypot(cx - px, cy - py) < radius + 24) {
    const leftX = px - radius - fingerGap;
    const rightX = px + radius + fingerGap;
    if (leftX - radius >= margin) cx = leftX;
    else if (rightX + radius <= width - margin) cx = rightX;
  }

  const zoom = 2;
  const loupeScale = scale * zoom;
  const focusWorld = [(px - origin[0]) / scale, (py - origin[1]) / scale];
  const loupeOrigin = [cx - focusWorld[0] * loupeScale, cy - focusWorld[1] * loupeScale];

  // Đổ bóng mềm phía sau cửa sổ tròn
  ctx.save();
  ctx.shadowColor = 'rgba(15, 36, 33, 0.28)';
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = COLORS.background;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Cắt khung hình tròn và vẽ lại cảnh mặt bằng ở tỷ lệ 2×
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();

  ctx.fillStyle = COLORS.background;
  ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

  drawGrid(ctx, { scale: loupeScale, origin: loupeOrigin, width, height });

  ctx.save();
  ctx.translate(loupeOrigin[0], loupeOrigin[1]);
  ctx.scale(loupeScale, loupeScale);
  renderPlanItems(ctx, items, loupeScale, selected);
  drawPreview(ctx, loupeScale);

  // Đánh dấu điểm bắt dính (nếu đang bắt vào góc/đỉnh tường)
  const snapPt = stroke.endSnap || (stroke.pts.length <= 1 && stroke.startSnapped ? stroke.start : null);
  if (snapPt) {
    ctx.save();
    ctx.strokeStyle = '#d93829';
    ctx.lineWidth = 2 / loupeScale;
    ctx.beginPath();
    ctx.arc(snapPt[0], snapPt[1], 7 / loupeScale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Tâm ngắm chữ thập (+) sắc nét tại đúng điểm đặt tay (điểm I)
  const armOuter = 13;
  const armInner = 3.5;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - armOuter, cy);
  ctx.lineTo(cx - armInner, cy);
  ctx.moveTo(cx + armInner, cy);
  ctx.lineTo(cx + armOuter, cy);
  ctx.moveTo(cx, cy - armOuter);
  ctx.lineTo(cx, cy - armInner);
  ctx.moveTo(cx, cy + armInner);
  ctx.lineTo(cx, cy + armOuter);
  ctx.stroke();

  ctx.strokeStyle = '#d93829';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - armOuter, cy);
  ctx.lineTo(cx - armInner, cy);
  ctx.moveTo(cx + armInner, cy);
  ctx.lineTo(cx + armOuter, cy);
  ctx.moveTo(cx, cy - armOuter);
  ctx.lineTo(cx, cy - armInner);
  ctx.moveTo(cx, cy + armInner);
  ctx.lineTo(cx, cy + armOuter);
  ctx.stroke();

  ctx.fillStyle = '#d93829';
  ctx.beginPath();
  ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
  ctx.fill();

  // Nhãn nhỏ "2×" ở đáy cửa sổ tròn
  ctx.fillStyle = 'rgba(22, 46, 43, 0.82)';
  ctx.beginPath();
  ctx.roundRect?.(cx - 15, cy + radius - 22, 30, 16, 8);
  if (!ctx.roundRect) ctx.rect(cx - 15, cy + radius - 22, 30, 16);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 10px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('2×', cx, cy + radius - 14);
  ctx.restore();

  ctx.restore();

  // Viền kép sắc nét cho cửa sổ kính lúp
  ctx.save();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#162e2b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius + 1, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Vẽ lại toàn bộ khung bản vẽ chính (Mặt bằng hoặc Mặt đứng tường). */
export function draw() {
  const canvas = $('plan');
  const { viewport, items, selected, viewMode, activeWallView, hoveredWallFace } = state;
  if (!canvas || !viewport.width) return;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, viewport.width, viewport.height);

  if (viewMode === '3d' || viewMode === 'top') {
    state.elevationDimHitboxes = [];
    drawTop3DView(ctx, viewport, items);
    if (viewMode === 'top') {
      ctx.save();
      ctx.translate(...viewport.origin);
      ctx.scale(viewport.scale, viewport.scale);
      drawPreview(ctx, viewport.scale);
      ctx.restore();
    }
    drawElevationMinimap(null, items);
    return;
  }

  drawGrid(ctx, viewport);

  ctx.save();
  ctx.translate(...viewport.origin);
  ctx.scale(viewport.scale, viewport.scale);

  if (viewMode === 'wall' && activeWallView) {
    drawWallElevation(ctx, activeWallView, items, viewport.scale, selected);
  } else {
    state.elevationDimHitboxes = [];
    renderPlanItems(ctx, items, viewport.scale, selected);
    if (viewMode === 'wall') {
      if (hoveredWallFace) drawHoveredWallFace(ctx, hoveredWallFace, viewport.scale);
      drawStandingWidget(ctx, state.standingPoint, hoveredWallFace, viewport.scale);
    }
  }

  drawPreview(ctx, viewport.scale);
  ctx.restore();

  drawFreehandLoupe(ctx, viewport, items, selected);
  drawElevationMinimap(activeWallView, items);
}

/** Đăng ký tự động vẽ lại mỗi khi trạng thái ứng dụng thay đổi. */
export function initRenderer() {
  onSync(draw);
}
