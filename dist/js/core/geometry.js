/**
 * Các hàm tính toán hình học: bắt điểm lưới, kích thước đối tượng, khung bao và dò chọn.
 */

import { SYMBOLS, VIEWPORT_CONFIG, WALL_THICKNESS } from './config.js';
import { unitToMeters } from './units.js';

/**
 * Tính 4 góc thân tường có độ dày `WALL_THICKNESS` theo chế độ:
 * - `outer` (Ng): thân tường lệch về phía `-n` (bên trái hướng vẽ).
 * - `inner` (Tr): thân tường lệch về phía `+n` (bên phải hướng vẽ).
 * - `center`: chia đều 2 bên tim tường (tương thích bản vẽ cũ).
 */
export function getWallCorners(x, y, a, b, align = 'center', thickness = WALL_THICKNESS) {
  const dx = a - x;
  const dy = b - y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;

  const nx = -dy / len;
  const ny = dx / len;
  const t = thickness;

  let offsetA = -t / 2;
  let offsetB = t / 2;
  if (align === 'outer') {
    offsetA = 0;
    offsetB = -t;
  } else if (align === 'inner') {
    offsetA = 0;
    offsetB = t;
  }

  return {
    refStart: [x, y],
    refEnd: [a, b],
    corners: [
      [x + nx * offsetA, y + ny * offsetA],
      [a + nx * offsetA, b + ny * offsetA],
      [a + nx * offsetB, b + ny * offsetB],
      [x + nx * offsetB, y + ny * offsetB],
    ],
  };
}

function intersectLines(p1, d1, p2, d2) {
  const det = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(det) < 1e-4) return null;
  const rx = p2[0] - p1[0];
  const ry = p2[1] - p1[1];
  const s = (rx * d2[1] - ry * d2[0]) / det;
  return [p1[0] + s * d1[0], p1[1] + s * d1[1]];
}

/**
 * Tính các đa giác tường đã vát góc (miter) tại điểm giao nhau giữa 2 bức tường,
 * giúp đường bao và hatch liền mạch từ đầu đến cuối không bị đường cắt ngang.
 */
export function getMiteredWalls(items, defaultThickness = WALL_THICKNESS) {
  const walls = items
    .map((item, index) => {
      if (item.type !== 'wall') return null;
      const thickness = item.thickness ?? defaultThickness;
      const poly = getWallCorners(item.x, item.y, item.a, item.b, item.align, thickness);
      if (!poly) return null;
      const dx = item.a - item.x;
      const dy = item.b - item.y;
      const len = Math.hypot(dx, dy);
      return {
        index,
        item,
        thickness,
        u: [dx / len, dy / len],
        corners: poly.corners.map((c) => [...c]),
        drawStartCap: true,
        drawEndCap: true,
      };
    })
    .filter(Boolean);

  const eps = 0.005;

  const getEndRef = (w, isEnd) => (isEnd ? [w.item.a, w.item.b] : [w.item.x, w.item.y]);
  const getEndIndices = (isEnd) => (isEnd ? [1, 2] : [0, 3]);

  for (let i = 0; i < walls.length; i++) {
    const w1 = walls[i];
    for (const isEnd1 of [false, true]) {
      const p1 = getEndRef(w1, isEnd1);
      const matches = [];

      for (let j = 0; j < walls.length; j++) {
        if (i === j) continue;
        const w2 = walls[j];
        for (const isEnd2 of [false, true]) {
          const p2 = getEndRef(w2, isEnd2);
          if (Math.hypot(p1[0] - p2[0], p1[1] - p2[1]) <= eps) {
            matches.push({ wall: w2, isEnd: isEnd2 });
          }
        }
      }

      if (!matches.length) continue;

      if (isEnd1) w1.drawEndCap = false;
      else w1.drawStartCap = false;

      if (matches.length !== 1) continue;

      const { wall: w2, isEnd: isEnd2 } = matches[0];
      const [idx1A, idx1B] = getEndIndices(isEnd1);
      const otherIndices = getEndIndices(isEnd2);
      const bothSameEnd = isEnd1 === isEnd2;
      const reversedBody = (w1.item.align === 'outer') !== (w2.item.align === 'outer');
      const [idx2A, idx2B] = bothSameEnd !== reversedBody ? [...otherIndices].reverse() : otherIndices;
      const maxMiter = Math.max(w1.thickness, w2.thickness) * 4;

      const c1A = w1.corners[idx1A];
      const c1B = w1.corners[idx1B];
      const c2A = w2.corners[idx2A];
      const c2B = w2.corners[idx2B];

      if (Math.hypot(c1A[0] - c2A[0], c1A[1] - c2A[1]) > eps) {
        const mA = intersectLines(c1A, w1.u, c2A, w2.u);
        if (mA && Math.hypot(mA[0] - p1[0], mA[1] - p1[1]) <= maxMiter) {
          w1.corners[idx1A] = mA;
        }
      }

      const mB = intersectLines(c1B, w1.u, c2B, w2.u);
      if (mB && Math.hypot(mB[0] - p1[0], mB[1] - p1[1]) <= maxMiter) {
        w1.corners[idx1B] = mB;
      }
    }
  }

  return walls;
}

/** Các cạnh ngoài của hợp các thân tường, kể cả tại giao T và phần chồng nhau. */
export function getWallPlanOutline(walls) {
  const eps = 1e-6;
  const cross = (ax, ay, bx, by) => ax * by - ay * bx;
  const edges = (poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
  const bodies = walls.map(({ corners, index }) => ({
    index,
    edges: edges(corners),
    minX: Math.min(...corners.map(([x]) => x)),
    maxX: Math.max(...corners.map(([x]) => x)),
    minY: Math.min(...corners.map(([, y]) => y)),
    maxY: Math.max(...corners.map(([, y]) => y)),
  }));
  const outline = new Map();
  for (const body of bodies) {
    for (const [[ax, ay], [bx, by]] of body.edges) {
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len <= eps) continue;
      const near = bodies.filter((other) => other !== body &&
        other.minX <= Math.max(ax, bx) + eps && other.maxX >= Math.min(ax, bx) - eps &&
        other.minY <= Math.max(ay, by) + eps && other.maxY >= Math.min(ay, by) - eps);
      const cuts = [0, 1];
      const addCut = (t) => { if (t > eps && t < 1 - eps) cuts.push(t); };
      for (const other of near) {
        for (const [[cx, cy], [ex, ey]] of other.edges) {
          const sx = ex - cx, sy = ey - cy;
          const qx = cx - ax, qy = cy - ay;
          const den = cross(dx, dy, sx, sy);
          if (Math.abs(den) > eps * len) {
            const alongOther = cross(qx, qy, dx, dy) / den;
            if (alongOther >= -eps && alongOther <= 1 + eps) addCut(cross(qx, qy, sx, sy) / den);
          } else if (Math.abs(cross(qx, qy, dx, dy)) <= eps * len) {
            addCut((qx * dx + qy * dy) / (len * len));
            addCut(((ex - ax) * dx + (ey - ay) * dy) / (len * len));
          }
        }
      }
      cuts.sort((a, b) => a - b);
      const covered = (x, y) => [body, ...near].some((other) => {
        let inside = false;
        for (const [[cx, cy], [ex, ey]] of other.edges) {
          if ((cy > y) !== (ey > y) && x < cx + (ex - cx) * (y - cy) / (ey - cy)) inside = !inside;
        }
        return inside;
      });
      const nx = -dy / len * eps, ny = dx / len * eps;
      for (let i = 1; i < cuts.length; i++) {
        const a = cuts[i - 1], b = cuts[i];
        if ((b - a) * len <= eps) continue;
        const mid = (a + b) / 2;
        const x = ax + dx * mid, y = ay + dy * mid;
        if (covered(x + nx, y + ny) === covered(x - nx, y - ny)) continue;
        const start = [ax + dx * a, ay + dy * a], end = [ax + dx * b, ay + dy * b];
        const key = [start, end].map((p) => p.map((v) => Math.round(v / eps)).join(',')).sort().join('|');
        if (!outline.has(key)) outline.set(key, { start, end, indices: new Set() });
        outline.get(key).indices.add(body.index);
      }
    }
  }
  return [...outline.values()];
}

/**
 * Tìm danh sách các khoảng cửa đi / cửa sổ nằm trên một đoạn tường theo thứ tự từ đầu đến cuối.
 */
export function getWallOpenings(wallItem, items, defaultThickness = WALL_THICKNESS) {
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [];

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const t = wallItem.thickness ?? defaultThickness;

  let minOff = -t / 2;
  let maxOff = t / 2;
  if (wallItem.align === 'outer') {
    minOff = -t;
    maxOff = 0;
  } else if (wallItem.align === 'inner') {
    minOff = 0;
    maxOff = t;
  }

  const raw = [];
  for (const item of items) {
    if (item.type !== 'door' && item.type !== 'window' && item.type !== 'opening') continue;
    const [w] = getItemSize(item);
    const rad = (item.angle * Math.PI) / 180;
    const ox = Math.cos(rad);
    const oy = Math.sin(rad);

    if (Math.abs(ux * ox + uy * oy) < 0.9) continue;

    const n1 = (item.x - wallItem.x) * nx + (item.y - wallItem.y) * ny;
    if (n1 < minOff - 0.08 || n1 > maxOff + 0.08) continue;

    const t1 = (item.x - wallItem.x) * ux + (item.y - wallItem.y) * uy;
    const t2 = (item.x + w * ox - wallItem.x) * ux + (item.y + w * oy - wallItem.y) * uy;
    const start = Math.max(0, Math.min(t1, t2));
    const end = Math.min(len, Math.max(t1, t2));

    if (end - start > 0.05) {
      raw.push({ start, end });
    }
  }

  raw.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const seg of raw) {
    const prev = merged.at(-1);
    if (prev && seg.start <= prev.end + 0.01) {
      prev.end = Math.max(prev.end, seg.end);
    } else {
      merged.push({ ...seg, isWallDivider: false });
    }
  }

  return merged;
}

/**
 * Tìm cả cửa đi/cửa sổ lẫn các vách tường ngăn chạm vào khoảng giữa của `wallItem`
 * để tự động chia lại dim thành từng đoạn như phần cửa.
 */
export function getWallDimBreaks(wallItem, items, defaultThickness = WALL_THICKNESS, trimStart = 0, trimEnd = null, blockSide = null) {
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [];

  const tStart = trimStart;
  const tEnd = trimEnd ?? len;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const t = wallItem.thickness ?? defaultThickness;

  let minOff = -t / 2;
  let maxOff = t / 2;
  if (wallItem.align === 'outer') {
    minOff = -t;
    maxOff = 0;
  } else if (wallItem.align === 'inner') {
    minOff = 0;
    maxOff = t;
  }

  const breaks = getWallOpenings(wallItem, items, defaultThickness)
    .map((op) => ({
      start: Math.max(tStart, op.start),
      end: Math.min(tEnd, op.end),
      isWallDivider: false,
    }))
    .filter((op) => op.end - op.start > 0.01);

  const eps = 0.02;
  for (const other of items) {
    if (other === wallItem || other.type !== 'wall') continue;
    const odx = other.a - other.x;
    const ody = other.b - other.y;
    const olen = Math.hypot(odx, ody);
    if (olen < 1e-6) continue;

    // Bỏ qua tường song song
    const cross = Math.abs((ux * ody - uy * odx) / olen);
    if (cross < 0.25) continue;

    // Kiểm tra xem một đầu của `other` có chạm vào thân của `wallItem` (trong khoảng tStart..tEnd) không
    let hitsInterior = false;
    for (const [px, py] of [
      [other.x, other.y],
      [other.a, other.b],
    ]) {
      const u = (px - wallItem.x) * ux + (py - wallItem.y) * uy;
      const n = (px - wallItem.x) * nx + (py - wallItem.y) * ny;
      if (u > tStart + 0.05 && u < tEnd - 0.05 && n >= minOff - eps && n <= maxOff + eps) {
        hitsInterior = true;
        break;
      }
    }
    if (!hitsInterior) continue;

    const poly = getWallCorners(
      other.x,
      other.y,
      other.a,
      other.b,
      other.align,
      other.thickness ?? defaultThickness
    );
    if (!poly) continue;

    let minU = Infinity;
    let maxU = -Infinity;
    for (const [cx, cy] of poly.corners) {
      const u = (cx - wallItem.x) * ux + (cy - wallItem.y) * uy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
    }

    const s = Math.max(tStart, minU);
    const e = Math.min(tEnd, maxU);
    if (e - s > 0.01) {
      breaks.push({ start: s, end: e, isWallDivider: true });
    }
  }

  // Khối tường lồi / lõm trên tường này: dim tự tách đoạn như gặp cửa
  for (const block of items) {
    if (block.type !== 'wall_block') continue;
    const r = resolveWallBlock(block, items, defaultThickness);
    if (!r || r.host !== wallItem) continue;
    // blockSide (+1 / -1 theo pháp tuyến (-uy, ux)): chỉ tính khối nằm ở bên tường đang ghi dim
    if (blockSide != null && r.side !== blockSide) continue;
    const s = Math.max(tStart, r.s0);
    const e = Math.min(tEnd, r.s1);
    if (e - s > 0.01) breaks.push({ start: s, end: e, isWallDivider: false });
  }

  // Khối lồi của tường khác áp sát mặt tường này (VD khối ở góc trong): tách dim theo cạnh còn lại của khối
  for (const t of getBumpsTouchingWall(wallItem, items, defaultThickness)) {
    const s = Math.max(tStart, t.s0);
    const e = Math.min(tEnd, t.s1);
    if (e - s > 0.01) breaks.push({ start: s, end: e, isWallDivider: false });
  }

  // Cột đánh dấu nằm trên thân tường này: tách dim theo bề rộng cột
  for (const col of items) {
    if (col.type !== 'column') continue;
    const rad = ((col.angle || 0) * Math.PI) / 180;
    const cs = Math.cos(rad);
    const sn = Math.sin(rad);
    const pts = [[0, 0], [col.w, 0], [col.w, col.h], [0, col.h]].map(([u, v]) => [col.x + u * cs - v * sn, col.y + u * sn + v * cs]);
    const offs = pts.map(([px, py]) => (px - wallItem.x) * nx + (py - wallItem.y) * ny);
    if (Math.max(...offs) < minOff - eps || Math.min(...offs) > maxOff + eps) continue;
    const alongs = pts.map(([px, py]) => (px - wallItem.x) * ux + (py - wallItem.y) * uy);
    const s = Math.max(tStart, Math.min(...alongs));
    const e = Math.min(tEnd, Math.max(...alongs));
    if (e - s > 0.01) breaks.push({ start: s, end: e, isWallDivider: false });
  }

  // Mé tường phẳng: chỉ có tường giao ở đúng 2 đầu khoảng dim (VD kéo chân dim ra góc ngoài) thì không chia
  // dim đoạn — giữ một dim duy nhất
  const touchesEnd = (b) => b.start <= tStart + 0.005 || b.end >= tEnd - 0.005;
  if (breaks.length && breaks.every((b) => b.isWallDivider && touchesEnd(b))) return [];

  breaks.sort((a, b) => a.start - b.start);
  return breaks;
}

/**
 * Các mé tường đang ghi dim: mé chính (ngoài, hoặc đã đảo vế) và mé thêm (`dimExtraSide`), bỏ mé đã xóa dim.
 * Mỗi mé: { sign (+1 / -1 theo pháp tuyến (-uy, ux)), seg (hiện dim đoạn), total (hiện dim tổng) }.
 * `dimHide[sign]` = { all, seg, total } lưu dim đã xóa.
 */
export function getWallDimSides(wallItem, items) {
  const base = getOutwardWallSign(wallItem, items);
  const main = wallItem.dimFlip ? -base : base;
  const hide = wallItem.dimHide || {};
  const out = [];
  for (const sign of wallItem.dimExtraSide ? [main, -main] : [main]) {
    const h = hide[sign] || {};
    if (h.all || (h.seg && h.total)) continue;
    out.push({ sign, seg: !h.seg, total: !h.total, main: sign === main });
  }
  return out;
}

/** Đa giác mặt bằng của khối lồi (4 góc) theo tường chủ. */
export function getBumpFootprint(r, defaultThickness = WALL_THICKNESS) {
  const [minOff, maxOff] = getWallBodyRange(r.host, defaultThickness);
  const face = r.side > 0 ? maxOff : minOff;
  const far = face + r.side * r.depth;
  const nx = -r.uy;
  const ny = r.ux;
  const P = (sv, o) => [r.host.x + r.ux * sv + nx * o, r.host.y + r.uy * sv + ny * o];
  return [P(r.s0, face), P(r.s1, face), P(r.s1, far), P(r.s0, far)];
}

/**
 * Khối lồi của các tường khác áp sát mặt thân tường này (đầu khối chạm mặt tường, VD khối đặt ở góc trong):
 * trả về [{ r, side, s0, s1 }] — side là mặt tường bị áp (+1 / -1 theo pháp tuyến (-uy, ux)), s0..s1 là phần
 * khối chiếu lên trục tường này.
 */
export function getBumpsTouchingWall(wallItem, items, defaultThickness = WALL_THICKNESS) {
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [];
  const ux = dx / len;
  const uy = dy / len;
  const [minOff, maxOff] = getWallBodyRange(wallItem, defaultThickness);
  const out = [];
  for (const it of items) {
    if (it.type !== 'wall_block' || it.mode === 'recess') continue;
    const r = resolveWallBlock(it, items, defaultThickness);
    if (!r || r.host === wallItem) continue;
    const pts = getBumpFootprint(r, defaultThickness);
    const offs = pts.map(([px, py]) => (px - wallItem.x) * -uy + (py - wallItem.y) * ux);
    const alongs = pts.map(([px, py]) => (px - wallItem.x) * ux + (py - wallItem.y) * uy);
    const lo = Math.min(...offs);
    const hi = Math.max(...offs);
    let side = 0;
    if (Math.abs(lo - maxOff) < 0.012) side = 1;
    else if (Math.abs(hi - minOff) < 0.012) side = -1;
    if (!side) continue;
    const s0 = Math.min(...alongs);
    const s1 = Math.max(...alongs);
    if (s1 < -0.01 || s0 > len + 0.01) continue;
    out.push({ r, block: it, side, s0, s1 });
  }
  return out;
}

/**
 * Khối tường lồi / lõm (`wall_block`) — lưu theo hình học để không phụ thuộc chỉ số tường:
 * - x, y: điểm trên trục tường tại đầu khối; angle: hướng trục tường (độ); w: chiều dài dọc tường;
 * - zBot, h: cao độ đáy & chiều cao khối; depth: độ dày lồi (bump) / độ sâu lõm (recess);
 * - nx, ny: pháp tuyến mặt tường đặt khối (hướng ra ngoài mặt đó); mode: 'bump' | 'recess'.
 * Trả về tường chủ cùng s0, s1 (dọc tường tính từ điểm đầu tường), side (+1 / -1 theo pháp tuyến (-uy, ux)).
 */
export function resolveWallBlock(block, items, defaultThickness = WALL_THICKNESS) {
  const rad = ((block.angle || 0) * Math.PI) / 180;
  const dirx = Math.cos(rad);
  const diry = Math.sin(rad);
  const bw = Math.max(0.01, block.w || 0);
  let best = null;
  items.forEach((wall, index) => {
    if (wall.type !== 'wall') return;
    const dx = wall.a - wall.x;
    const dy = wall.b - wall.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const ux = dx / len;
    const uy = dy / len;
    const dot = ux * dirx + uy * diry;
    if (Math.abs(dot) < 0.99) return;
    const t = wall.thickness ?? defaultThickness;
    const along = (block.x - wall.x) * ux + (block.y - wall.y) * uy;
    const off = Math.abs((block.x - wall.x) * -uy + (block.y - wall.y) * ux);
    if (off > t / 2 + 0.02) return;
    const s0 = dot > 0 ? along : along - bw;
    if (s0 < -0.02 || s0 + bw > len + 0.02) return;
    if (best && off >= best.off) return;
    const side = (block.nx ?? 0) * -uy + (block.ny ?? 0) * ux >= 0 ? 1 : -1;
    best = { off, host: wall, hostIndex: index, len, ux, uy, s0, s1: s0 + bw, side };
  });
  if (!best) return null;
  const zBot = Math.max(0, block.zBot ?? 0);
  return {
    host: best.host,
    hostIndex: best.hostIndex,
    len: best.len,
    ux: best.ux,
    uy: best.uy,
    s0: best.s0,
    s1: best.s1,
    side: best.side,
    zBot,
    zTop: zBot + Math.max(0.01, block.h ?? 0.1),
    depth: Math.max(0.005, block.depth ?? 0.1),
    mode: block.mode === 'recess' ? 'recess' : 'bump',
  };
}

/** Tường có khối lồi / lõm ở bên `side` (+1 / -1 theo pháp tuyến (-uy, ux)) không — để ghi thêm dim bên đó. */
export function wallHasBlocksOnSide(wallItem, items, side, defaultThickness = WALL_THICKNESS) {
  return items.some((it) => {
    if (it.type !== 'wall_block') return false;
    const r = resolveWallBlock(it, items, defaultThickness);
    return Boolean(r && r.host === wallItem && r.side === side);
  });
}

/** Độ nhô lớn nhất của khối lồi ở bên `side` của tường (để đẩy dim bên đó ra ngoài khối). */
export function getWallSideBumpDepth(wallItem, items, side, defaultThickness = WALL_THICKNESS) {
  let depth = 0;
  for (const it of items) {
    if (it.type !== 'wall_block' || it.mode === 'recess') continue;
    const r = resolveWallBlock(it, items, defaultThickness);
    if (r && r.host === wallItem && r.side === side) depth = Math.max(depth, r.depth);
  }
  return depth;
}

/**
 * Nhận diện nét vẽ tay thành một đoạn tường thẳng:
 * - Khi bật `lockX` và `lockY`: khoá vào trục gần nhất trong 2 trục ngang (0°/180°) hoặc dọc (90°/270°).
 * - Khi chỉ bật `lockX`: khoá cứng song song cạnh ngang màn hình (trục X).
 * - Khi chỉ bật `lockY`: khoá cứng vuông góc cạnh ngang màn hình (trục Y).
 * - Khi tắt cả 2: hướng theo đường thẳng khớp nhất với nét vẽ (PCA, bắt góc 0° / 45° / 90°… nếu lệch dưới 8°).
 * Trả về { start, end, length } hoặc null.
 */
export function recognizeFreehandWall(points, start = points?.[0], options = {}) {
  if (!points || points.length < 2 || !start) return null;
  const last = points[points.length - 1];
  const dx = last[0] - start[0];
  const dy = last[1] - start[1];
  const lockX = Boolean(options?.lockX);
  const lockY = Boolean(options?.lockY);

  let ux;
  let uy;

  if (lockX && lockY) {
    // Khoá vuông góc / song song với cạnh màn hình (chọn trục có độ dịch chuyển lớn hơn)
    if (Math.abs(dx) >= Math.abs(dy)) {
      ux = dx >= 0 ? 1 : -1;
      uy = 0;
    } else {
      ux = 0;
      uy = dy >= 0 ? 1 : -1;
    }
  } else if (lockX) {
    ux = dx >= 0 ? 1 : -1;
    uy = 0;
  } else if (lockY) {
    ux = 0;
    uy = dy >= 0 ? 1 : -1;
  } else {
    // Hướng chính tự do: phân tích thành phần chính (PCA) của các điểm nét vẽ
    const n = points.length;
    const cx = points.reduce((sum, p) => sum + p[0], 0) / n;
    const cy = points.reduce((sum, p) => sum + p[1], 0) / n;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const [x, y] of points) {
      sxx += (x - cx) ** 2;
      syy += (y - cy) ** 2;
      sxy += (x - cx) * (y - cy);
    }
    let ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    ux = Math.cos(ang);
    uy = Math.sin(ang);
    // Chiều: từ điểm đầu tới điểm cuối nét vẽ
    if (dx * ux + dy * uy < 0) {
      ux = -ux;
      uy = -uy;
    }
    ang = Math.atan2(uy, ux);
    const step = Math.PI / 4;
    const snapped = Math.round(ang / step) * step;
    if (Math.abs(snapped - ang) < (8 * Math.PI) / 180) {
      ux = Math.cos(snapped);
      uy = Math.sin(snapped);
    }
  }

  const len = Math.round((dx * ux + dy * uy) * 100) / 100;
  if (len < 0.1) return null;
  return { start: [start[0], start[1]], end: [start[0] + ux * len, start[1] + uy * len], length: len };
}

/**
 * Cục tẩy đoạn tường: tìm tường gần điểm `point` nhất, xác định tất cả các điểm giao / góc tường
 * cắt ngang hoặc chạm vào tường đó, rồi chỉ xoá đoạn nằm giữa 2 góc gần nhất chứa `point`
 * (giữ lại các đoạn còn lại ở 2 phía nếu có). Trả về null nếu không chạm tường nào.
 */
export function eraseWallSegmentAt(items, point, scale = 80, defaultThickness = WALL_THICKNESS) {
  if (!Array.isArray(items) || !point) return null;
  const [px, py] = point;
  const tol = Math.max(0.18, 16 / Math.max(scale || 80, 1));

  let best = null;
  items.forEach((item, index) => {
    if (item?.type !== 'wall') return;
    const dx = item.a - item.x;
    const dy = item.b - item.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const t = (px - item.x) * ux + (py - item.y) * uy;
    const n = (px - item.x) * nx + (py - item.y) * ny;
    const [minOff, maxOff] = getWallBodyRange(item, defaultThickness);
    const dt = t < 0 ? -t : t > len ? t - len : 0;
    const dn = n < minOff ? minOff - n : n > maxOff ? n - maxOff : 0;
    const dist = Math.hypot(dt, dn);
    if (dist <= tol && (!best || dist < best.dist)) {
      best = { index, item, len, ux, uy, nx, ny, t };
    }
  });

  if (!best) return null;

  const { index: wallIdx, item: W, len, ux, uy, nx, ny } = best;
  const tW = W.thickness ?? defaultThickness;
  const cuts = [0, len];

  items.forEach((O, j) => {
    if (j === wallIdx || O?.type !== 'wall') return;
    const odx = O.a - O.x;
    const ody = O.b - O.y;
    const olen = Math.hypot(odx, ody);
    if (olen < 1e-6) return;
    const oux = odx / olen;
    const ouy = ody / olen;
    const tO = O.thickness ?? defaultThickness;
    const reach = Math.max(tW, tO) + 0.08;
    const den = ux * ouy - uy * oux;

    if (Math.abs(den) >= 0.05) {
      const qx = O.x - W.x;
      const qy = O.y - W.y;
      const tHit = (qx * ouy - qy * oux) / den;
      const kHit = (qx * uy - qy * ux) / den;
      if (tHit > 0.02 && tHit < len - 0.02 && kHit >= -reach && kHit <= olen + reach) {
        cuts.push(tHit);
      }
    } else {
      // Tường song song / trùng đường trục: kiểm tra đầu mút nằm trong thân tường W
      const perp = Math.abs((O.x - W.x) * nx + (O.y - W.y) * ny);
      if (perp <= Math.max(tW, tO) + 0.05) {
        const tA = (O.x - W.x) * ux + (O.y - W.y) * uy;
        const tB = (O.a - W.x) * ux + (O.b - W.y) * uy;
        if (tA > 0.02 && tA < len - 0.02) cuts.push(tA);
        if (tB > 0.02 && tB < len - 0.02) cuts.push(tB);
      }
    }
  });

  cuts.sort((a, b) => a - b);
  const uniq = [cuts[0]];
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - uniq[uniq.length - 1] > 0.02) {
      uniq.push(cuts[i]);
    } else if (i === cuts.length - 1) {
      uniq[uniq.length - 1] = cuts[i];
    }
  }

  const tClick = Math.max(0, Math.min(len, best.t));
  let segIdx = uniq.length - 2;
  for (let i = 0; i < uniq.length - 1; i++) {
    if (tClick <= uniq[i + 1] + 1e-6) {
      segIdx = i;
      break;
    }
  }

  const t0 = uniq[segIdx];
  const t1 = uniq[segIdx + 1];
  const erasedStart = [W.x + ux * t0, W.y + uy * t0];
  const erasedEnd = [W.x + ux * t1, W.y + uy * t1];

  const replacements = [];
  if (t0 > 0.03) {
    replacements.push({
      ...W,
      a: erasedStart[0],
      b: erasedStart[1],
    });
  }
  if (len - t1 > 0.03) {
    replacements.push({
      ...W,
      x: erasedEnd[0],
      y: erasedEnd[1],
    });
  }

  const nextItems = [];
  items.forEach((it, idx) => {
    if (idx === wallIdx) {
      for (const r of replacements) nextItems.push(r);
    } else {
      nextItems.push(it);
    }
  });

  return {
    items: nextItems,
    wallIndex: wallIdx,
    wall: W,
    erasedStart,
    erasedEnd,
    erasedLength: t1 - t0,
    partial: replacements.length > 0,
  };
}

/**
 * Nối liền đoạn tường vẽ tay với tường có sẵn: mỗi đầu (trong phạm vi `reach`) được kéo / cắt tới giao điểm
 * với đường trục tường có sẵn gần nhất (không song song); nếu tường có sẵn chưa chạm tới giao điểm (ngắn hơn
 * một chút) thì kéo dài tường đó tới góc — thành khối tường liền. Trả về { start, end, items }.
 */
export function connectFreehandWall(items, start, end, reach = 0.6) {
  const len = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (len < 1e-6) return { start, end, items };
  const ux = (end[0] - start[0]) / len;
  const uy = (end[1] - start[1]) / len;
  let next = items;
  const result = { start: [...start], end: [...end] };
  for (const which of ['start', 'end']) {
    const tWant = which === 'start' ? 0 : len;
    let best = null;
    items.forEach((w, i) => {
      if (w.type !== 'wall') return;
      const wl = Math.hypot(w.a - w.x, w.b - w.y);
      if (wl < 1e-6) return;
      const wx = (w.a - w.x) / wl;
      const wy = (w.b - w.y) / wl;
      const den = ux * wy - uy * wx;
      if (Math.abs(den) < 0.2) return;
      // Giao: start + u*t = w0 + wdir*k
      const qx = w.x - start[0];
      const qy = w.y - start[1];
      const t = (qx * wy - qy * wx) / den;
      const k = (qx * uy - qy * ux) / den;
      if (Math.abs(t - tWant) > reach) return;
      if (k < -reach || k > wl + reach) return;
      const d = Math.abs(t - tWant);
      if (!best || d < best.d) best = { d, t, k, i, wl };
    });
    if (!best) continue;
    let p = [start[0] + ux * best.t, start[1] + uy * best.t];
    // Nếu nối vào thân tường có sẵn (giao chữ T), đặt đầu tường lên bề mặt tường cùng bên vẽ
    if (best.k > 0.015 && best.k < best.wl - 0.015) {
      const w = items[best.i];
      const otherPt = which === 'start' ? result.end : result.start;
      p = projectRayOntoWallNearFace(p, [ux, uy], otherPt, w, WALL_THICKNESS) || p;
    }
    result[which] = p;
    // Tường có sẵn chưa chạm tới góc: kéo dài đầu gần nhất của nó tới giao điểm
    if (best.k < 0 || best.k > best.wl) {
      next = next.map((w, i) => {
        if (i !== best.i) return w;
        return best.k < 0 ? { ...w, x: p[0], y: p[1] } : { ...w, a: p[0], b: p[1] };
      });
    }
  }
  return { ...result, items: next };
}

function getWallOffsetBounds(wall, defaultThickness = WALL_THICKNESS) {
  const t = wall.thickness ?? defaultThickness;
  if (wall.align === 'outer') return [-t, 0];
  if (wall.align === 'inner') return [0, t];
  return [-t / 2, t / 2];
}

function projectRayOntoWallNearFace(pt, rayDir, otherPt, wall, defaultThickness = WALL_THICKNESS) {
  const wdx = wall.a - wall.x;
  const wdy = wall.b - wall.y;
  const wl = Math.hypot(wdx, wdy);
  if (wl < 1e-6) return null;
  const wu = [wdx / wl, wdy / wl];
  const wn = [-wu[1], wu[0]];
  const denom = rayDir[0] * wn[0] + rayDir[1] * wn[1];
  if (Math.abs(denom) < 0.25) return null;

  const [minOff, maxOff] = getWallOffsetBounds(wall, defaultThickness);
  const nMid = (minOff + maxOff) / 2;
  const nOther = (otherPt[0] - wall.x) * wn[0] + (otherPt[1] - wall.y) * wn[1];
  const targetOff = nOther >= nMid ? maxOff : minOff;
  const nPt = (pt[0] - wall.x) * wn[0] + (pt[1] - wall.y) * wn[1];
  const s = (targetOff - nPt) / denom;
  return [pt[0] + rayDir[0] * s, pt[1] + rayDir[1] * s];
}

/**
 * Khi vẽ tường nối chữ T vào thân tường đã có, hiệu chỉnh đầu chạm về đúng bề mặt tường
 * cùng bên vẽ thay vì dính vào tim tường hay bề mặt đối diện.
 */
export function snapWallSegmentToExistingFaces(
  items,
  start,
  end,
  defaultThickness = WALL_THICKNESS,
  { snapStart = true, snapEnd = true } = {}
) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { start: [...start], end: [...end] };
  const u = [dx / len, dy / len];

  const adjustEndpoint = (pt, otherPt) => {
    let bestPt = pt;
    let bestDist = Infinity;
    for (const w of items) {
      if (w.type !== 'wall') continue;
      const wdx = w.a - w.x;
      const wdy = w.b - w.y;
      const wl = Math.hypot(wdx, wdy);
      if (wl < 1e-6) continue;
      const wu = [wdx / wl, wdy / wl];
      const wn = [-wu[1], wu[0]];
      if (Math.abs(u[0] * wn[0] + u[1] * wn[1]) < 0.25) continue;

      const uPt = (pt[0] - w.x) * wu[0] + (pt[1] - w.y) * wu[1];
      if (uPt <= 0.015 || uPt >= wl - 0.015) continue;

      const [minOff, maxOff] = getWallOffsetBounds(w, defaultThickness);
      const nPt = (pt[0] - w.x) * wn[0] + (pt[1] - w.y) * wn[1];
      const tol = 0.02;
      if (nPt < minOff - tol || nPt > maxOff + tol) continue;

      const nOther = (otherPt[0] - w.x) * wn[0] + (otherPt[1] - w.y) * wn[1];
      if (nOther >= minOff - 1e-4 && nOther <= maxOff + 1e-4) continue;

      const snapped = projectRayOntoWallNearFace(pt, u, otherPt, w, defaultThickness);
      if (!snapped) continue;
      const d = Math.hypot(snapped[0] - pt[0], snapped[1] - pt[1]);
      if (d < bestDist) {
        bestDist = d;
        bestPt = snapped;
      }
    }
    return bestPt;
  };

  let nextStart = [...start];
  let nextEnd = [...end];
  if (snapStart) nextStart = adjustEndpoint(nextStart, nextEnd);
  if (snapEnd) nextEnd = adjustEndpoint(nextEnd, nextStart);
  return { start: nextStart, end: nextEnd };
}

/**
 * Đặt lại chiều dài một tường theo số đo dim (mé `side`): giữ điểm đầu tường, dời điểm cuối dọc trục tường.
 * - Tường nối ở điểm cuối được dời theo, các tường liên quan giữ nguyên góc (dài / ngắn theo);
 * - nếu tường nối và tường kế tiếp đều đã khóa chiều dài (đã nhập số) thì đổi góc để giữ đúng các chiều dài đó;
 * - chiều dài mới nhỏ hơn các thành phần cố định bên trong (cửa, khối, cột, vách giao) thì báo lỗi.
 * Trả về { items } hoặc { error }.
 */
/**
 * Tìm nhóm tường thẳng hàng (coplanar) đại diện cho `wallIndex` khi sửa dim,
 * đồng thời tìm đúng đoạn tường thành viên ở đầu trái/phải để kéo giãn / thu ngắn.
 */
function resolveCoplanarDimWall(items, wallIndex, defaultThickness = WALL_THICKNESS) {
  const wall = items[wallIndex];
  if (!wall || wall.type !== 'wall') return null;
  const group = getCoplanarWallDimGroups(items, defaultThickness).find(
    (g) => g.repIndex === wallIndex || g.memberIndices.includes(wallIndex)
  );
  const refWall = group ? group.wall : wall;
  const memberIndices = group ? group.memberIndices : [wallIndex];

  const findEndWall = (atStart) => {
    const targetPt = atStart ? [refWall.x, refWall.y] : [refWall.a, refWall.b];
    let best = { index: wallIndex, isStart: atStart, dist: Infinity };
    for (const idx of memberIndices) {
      const m = items[idx];
      if (!m || m.type !== 'wall') continue;
      const d0 = Math.hypot(m.x - targetPt[0], m.y - targetPt[1]);
      if (d0 < best.dist) best = { index: idx, isStart: true, dist: d0 };
      const d1 = Math.hypot(m.a - targetPt[0], m.b - targetPt[1]);
      if (d1 < best.dist) best = { index: idx, isStart: false, dist: d1 };
    }
    return best;
  };

  return { refWall, memberIndices, findEndWall };
}

/**
 * Kiểm tra xem sau khi sửa dim, có đối tượng / tường nào ĐÃ KHOÁ (không nằm trong `editedInfo`)
 * bị tự động nhảy kích thước hay không. Trả về mô tả lỗi nếu có vi phạm, hoặc null nếu hợp lệ.
 */
function findViolatedLockedDims(beforeItems, afterItems, editedInfo = {}) {
  const editedWalls = new Set(editedInfo.wallIndices || []);
  const editedItems = new Set(editedInfo.itemIndices || []);
  const tol = 0.002;

  for (let i = 0; i < beforeItems.length; i++) {
    const prev = beforeItems[i];
    const next = afterItems[i];
    if (!prev || !next) continue;

    if (prev.type === 'wall' && next.type === 'wall' && prev.lengthLocked && !editedWalls.has(i)) {
      const oldLen = Math.hypot(prev.a - prev.x, prev.b - prev.y);
      const newLen = Math.hypot(next.a - next.x, next.b - next.y);
      if (Math.abs(newLen - oldLen) > tol) {
        return `Không thể sửa vì sẽ làm thay đổi tường đã khoá (${Math.round(oldLen * 1000)}mm 🔒). Hãy mở khoá tường đó trước khi sửa.`;
      }
    }

    if (prev.dimLocked && !editedItems.has(i)) {
      if (prev.type === 'dimension' && next.type === 'dimension') {
        const oldL = Math.hypot(prev.x2 - prev.x1, prev.y2 - prev.y1);
        const newL = Math.hypot(next.x2 - next.x1, next.y2 - next.y1);
        if (Math.abs(newL - oldL) > tol) {
          return `Không thể sửa vì sẽ làm thay đổi dim đã khoá (${Math.round(oldL * 1000)}mm 🔒). Hãy mở khoá dim đó trước.`;
        }
      } else if (prev.type === 'wall_block' && next.type === 'wall_block') {
        if (Math.abs((next.w || 0) - (prev.w || 0)) > tol || Math.abs((next.depth || 0) - (prev.depth || 0)) > tol) {
          return 'Không thể sửa vì sẽ làm thay đổi khối tường đã khoá 🔒. Hãy mở khoá trước khi sửa.';
        }
      } else if (
        (prev.type === 'door' || prev.type === 'window' || prev.type === 'opening' || prev.type === 'column') &&
        (Math.abs((next.w || 0) - (prev.w || 0)) > tol || Math.abs((next.h || 0) - (prev.h || 0)) > tol)
      ) {
        return 'Không thể sửa vì sẽ làm thay đổi đối tượng đã khoá 🔒. Hãy mở khoá trước khi sửa.';
      }
    }
  }
  return null;
}

export function setWallLengthByDim(
  items,
  wallIndex,
  newValue,
  side = null,
  defaultThickness = WALL_THICKNESS,
  options = {}
) {
  const lockAfterEdit = options.lockAfterEdit !== false;
  const resolved = resolveCoplanarDimWall(items, wallIndex, defaultThickness);
  if (!resolved) return { error: 'Không tìm thấy tường.' };
  const { refWall, memberIndices, findEndWall } = resolved;
  const len = Math.hypot(refWall.a - refWall.x, refWall.b - refWall.y);
  if (len < 1e-6) return { error: 'Tường không hợp lệ.' };
  const thickness = refWall.thickness ?? defaultThickness;
  const [t0, t1] = getWallDimTrimRange(refWall, items, defaultThickness, side);
  const delta = newValue - (t1 - t0);
  if (Math.abs(delta) < 0.0005) {
    const updated = items.map((w, i) =>
      memberIndices.includes(i) ? { ...w, lengthLocked: lockAfterEdit } : w
    );
    return { items: updated };
  }

  const endB = findEndWall(false);
  const endA = findEndWall(true);

  // Kiểm tra xem dời đầu `end` có làm co giãn tường khác đã khoá chiều dài (lengthLocked) hay không
  const endAffectsLockedNeighbor = (endInfo) => {
    const w = items[endInfo.index];
    if (!w) return false;
    const pt = endInfo.isStart ? [w.x, w.y] : [w.a, w.b];
    const eps = 0.01;
    const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= eps;
    const rIdx = items.findIndex((other, i) => {
      if (memberIndices.includes(i) || other?.type !== 'wall') return false;
      return near([other.x, other.y], pt) || near([other.a, other.b], pt);
    });
    if (rIdx < 0) return false;
    const R = items[rIdx];
    const otherPt = near([R.x, R.y], pt) ? [R.a, R.b] : [R.x, R.y];
    return items.some(
      (s, i) =>
        i !== rIdx &&
        !memberIndices.includes(i) &&
        s?.type === 'wall' &&
        s.lengthLocked &&
        (near([s.x, s.y], otherPt) || near([s.a, s.b], otherPt))
    );
  };

  // Cột và tường lân cận đã khoá luôn được ưu tiên giữ nguyên
  let targetEnd = endB;
  let fromStart = false;
  const bBlocked =
    wallEndHeldByColumn(items, endB.index, endB.isStart, defaultThickness) ||
    endAffectsLockedNeighbor(endB);
  const aBlocked =
    wallEndHeldByColumn(items, endA.index, endA.isStart, defaultThickness) ||
    endAffectsLockedNeighbor(endA);
  if (bBlocked && !aBlocked) {
    targetEnd = endA;
    fromStart = true;
  } else if (
    wallEndHeldByColumn(items, endB.index, endB.isStart, defaultThickness) &&
    wallEndHeldByColumn(items, endA.index, endA.isStart, defaultThickness)
  ) {
    return { error: 'Hai đầu tường đều gắn cột (cố định) — không đổi được chiều dài tường này.' };
  }

  // Thành phần cố định bên trong (tính từ đầu giữ nguyên): không được ngắn hơn
  const breaks = getWallDimBreaks(refWall, items, thickness, t0, t1);
  const fixed = fromStart
    ? breaks.filter((b) => !(b.isWallDivider && b.start <= t0 + 0.005))
    : breaks.filter((b) => !(b.isWallDivider && b.end >= t1 - 0.005));
  const minLen = fixed.length ? (fromStart ? t1 - Math.min(...fixed.map((b) => b.start)) : Math.max(...fixed.map((b) => b.end)) - t0) : 0;
  if (newValue < minLen - 0.0005) {
    return { error: `Chiều dài mới nhỏ hơn các thành phần cố định bên trong tường (tối thiểu ${minLen.toFixed(3)} m).` };
  }
  if (len + delta < 0.05) return { error: 'Chiều dài mới quá nhỏ.' };

  const tryEnd = (endInfo) => {
    const r = resizeWallEnd(items, endInfo.index, delta, endInfo.isStart, defaultThickness);
    if (r.error) return r;
    const viol = findViolatedLockedDims(items, r.items, { wallIndices: memberIndices });
    if (viol) return { error: viol };
    return r;
  };

  let res = tryEnd(targetEnd);
  const otherEnd = fromStart ? endB : endA;
  if (
    (res.error || res.needsConfirm) &&
    !wallEndHeldByColumn(items, otherEnd.index, otherEnd.isStart, defaultThickness)
  ) {
    const alt = tryEnd(otherEnd);
    if (!alt.error && (!alt.needsConfirm || res.error)) res = alt;
  }
  if (res.error) return res;
  return {
    ...res,
    items: res.items.map((w, i) =>
      memberIndices.includes(i) ? { ...w, lengthLocked: lockAfterEdit } : w
    ),
  };
}

/**
 * Sau khi tường đổi vị trí / chiều dài: dời các chân dim đã chỉnh tay (`dimRange`, `dimStart` / `dimEnd`) của
 * tường theo đúng phần tường tương ứng (nội suy theo hai đầu tường), và dời chân dim vẽ thêm (`dimension`) đang
 * đặt ở góc tường tới góc mới.
 */
export function followDimFeet(prevItems, nextItems, defaultThickness = WALL_THICKNESS) {
  if (prevItems.length !== nextItems.length) return nextItems;
  let changed = false;
  const moveVal = (pw, nw, v) => {
    const ol = Math.hypot(pw.a - pw.x, pw.b - pw.y);
    const nl = Math.hypot(nw.a - nw.x, nw.b - nw.y);
    if (ol < 1e-6 || nl < 1e-6 || !Number.isFinite(v)) return v;
    // Chân dim ngoài hai đầu tường (VD ở góc ngoài) đi theo đúng đầu tường gần nó, không ngoại suy
    const t = Math.max(0, Math.min(1, v / ol));
    const px = pw.x + ((pw.a - pw.x) / ol) * v + (nw.x - pw.x) * (1 - t) + (nw.a - pw.a) * t;
    const py = pw.y + ((pw.b - pw.y) / ol) * v + (nw.y - pw.y) * (1 - t) + (nw.b - pw.b) * t;
    return Math.round(((px - nw.x) * ((nw.a - nw.x) / nl) + (py - nw.y) * ((nw.b - nw.y) / nl)) * 10000) / 10000;
  };
  let out = nextItems.map((nw, i) => {
    const pw = prevItems[i];
    if (nw.type !== 'wall' || pw?.type !== 'wall' || pw === nw) return nw;
    if (pw.x === nw.x && pw.y === nw.y && pw.a === nw.a && pw.b === nw.b) return nw;
    if (!nw.dimRange && !Number.isFinite(nw.dimStart) && !Number.isFinite(nw.dimEnd)) return nw;
    changed = true;
    const next = { ...nw };
    if (nw.dimRange) {
      next.dimRange = {};
      for (const [side, r] of Object.entries(nw.dimRange)) {
        next.dimRange[side] = { ...r, start: moveVal(pw, nw, r.start), end: moveVal(pw, nw, r.end) };
      }
    }
    if (Number.isFinite(nw.dimStart)) next.dimStart = moveVal(pw, nw, nw.dimStart);
    if (Number.isFinite(nw.dimEnd)) next.dimEnd = moveVal(pw, nw, nw.dimEnd);
    return next;
  });
  // Chân dim vẽ thêm nằm ở góc tường đã dời: dời theo góc mới (theo thứ tự góc của cùng tường)
  const oldW = getMiteredWalls(prevItems, defaultThickness);
  const newW = getMiteredWalls(nextItems, defaultThickness);
  const pairs = [];
  for (const ow of oldW) {
    const nw = newW.find((w) => w.index === ow.index);
    if (!nw) continue;
    ow.corners.forEach((c, k) => {
      const d = nw.corners[k];
      if (Math.hypot(c[0] - d[0], c[1] - d[1]) > 1e-6) pairs.push([c, d]);
    });
  }
  if (pairs.length) {
    out = out.map((it) => {
      if (it.type !== 'dimension') return it;
      let n2 = it;
      for (const [kx, ky] of [['x1', 'y1'], ['x2', 'y2']]) {
        const hit = pairs.find(([c]) => Math.hypot(c[0] - it[kx], c[1] - it[ky]) <= 0.003);
        if (hit) {
          n2 = { ...n2, [kx]: hit[1][0], [ky]: hit[1][1] };
          changed = true;
        }
      }
      return n2;
    });
  }
  return changed ? out : nextItems;
}

/**
 * Hình học dim vẽ thêm: hướng đo (dx, dy) cố định từ lúc tạo, đường dim là đường thẳng n·p = lc (n = pháp tuyến
 * trái của hướng đo). Hai chân dim kéo từ mỗi điểm đo tới đường dim nên có thể dài ngắn khác nhau.
 * Dữ liệu cũ (chỉ có off) được quy đổi.
 */
export function getFreeDimGeometry(d) {
  let ux = d.dx;
  let uy = d.dy;
  if (!Number.isFinite(ux) || !Number.isFinite(uy)) {
    const l0 = Math.hypot(d.x2 - d.x1, d.y2 - d.y1) || 1;
    ux = (d.x2 - d.x1) / l0;
    uy = (d.y2 - d.y1) / l0;
  }
  const nx = -uy;
  const ny = ux;
  const o1 = d.x1 * nx + d.y1 * ny;
  const o2 = d.x2 * nx + d.y2 * ny;
  const lc = Number.isFinite(d.lc) ? d.lc : o1 + (d.off ?? 0.35);
  const q1 = [d.x1 + nx * (lc - o1), d.y1 + ny * (lc - o1)];
  const q2 = [d.x2 + nx * (lc - o2), d.y2 + ny * (lc - o2)];
  const base = (o1 + o2) / 2;
  return { ux, uy, nx, ny, lc, q1, q2, o1, o2, base, side: lc >= base ? 1 : -1, L: Math.hypot(q2[0] - q1[0], q2[1] - q1[1]) };
}

/** Điểm p nằm trong (hoặc sát) một cột đánh dấu. */
function columnAtPoint(items, p, tol = 0.02) {
  return items.some((c) => {
    if (c.type !== 'column') return false;
    const rad = ((c.angle || 0) * Math.PI) / 180;
    const dx = p[0] - c.x;
    const dy = p[1] - c.y;
    const u = dx * Math.cos(rad) + dy * Math.sin(rad);
    const v = -dx * Math.sin(rad) + dy * Math.cos(rad);
    return u >= -tol && u <= c.w + tol && v >= -tol && v <= c.h + tol;
  });
}

/** Đầu tường (đầu / cuối) bị cột giữ: có cột ngay tại đầu đó, hoặc tường nối ở đầu đó có cột trên thân. */
function wallEndHeldByColumn(items, wallIndex, fromStart, defaultThickness = WALL_THICKNESS) {
  const wall = items[wallIndex];
  const P = fromStart ? [wall.x, wall.y] : [wall.a, wall.b];
  if (columnAtPoint(items, P)) return true;
  const near = (q) => Math.hypot(q[0] - P[0], q[1] - P[1]) <= 0.005;
  for (const [i, w] of items.entries()) {
    if (i === wallIndex || w.type !== 'wall' || (!near([w.x, w.y]) && !near([w.a, w.b]))) continue;
    // Tường nối sẽ bị dời: không được có cột trên thân
    const wl = Math.hypot(w.a - w.x, w.b - w.y);
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      if (columnAtPoint(items, [w.x + (w.a - w.x) * t, w.y + (w.b - w.y) * t], (w.thickness ?? defaultThickness) / 2)) return wl > 0;
    }
  }
  return false;
}

/** Kiểm tra tường có đang song song với cạnh màn hình (ngang 0°/180° hoặc dọc 90°/270°) hay không. */
function isScreenParallelWall(w) {
  if (!w || w.type !== 'wall') return false;
  const dx = Math.abs(w.a - w.x);
  const dy = Math.abs(w.b - w.y);
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return true;
  return dx / len < 0.015 || dy / len < 0.015;
}

/**
 * Dời một đầu tường (đầu cuối, hoặc đầu đầu nếu `fromStart`) dọc trục tường thêm `delta` (dương = dài thêm):
 * tường nối ở đầu đó dời theo (giữ góc), hoặc đổi góc khi tường nối & tường kế đều đã khóa chiều dài.
 */
function resizeWallEnd(items, wallIndex, delta, fromStart, defaultThickness = WALL_THICKNESS) {
  const wall = items[wallIndex];
  const len = Math.hypot(wall.a - wall.x, wall.b - wall.y);
  const ux = ((wall.a - wall.x) / len) * (fromStart ? -1 : 1);
  const uy = ((wall.b - wall.y) / len) * (fromStart ? -1 : 1);
  const kx = fromStart ? 'x' : 'a';
  const ky = fromStart ? 'y' : 'b';
  const B = [wall[kx], wall[ky]];
  const newB = [B[0] + ux * delta, B[1] + uy * delta];
  const eps = 0.005;
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= eps;
  const otherEnd = (w, p) => (near([w.x, w.y], p) ? [w.a, w.b] : [w.x, w.y]);
  const rIndex = items.findIndex((w, i) => {
    if (i === wallIndex || w.type !== 'wall') return false;
    if (!near([w.x, w.y], B) && !near([w.a, w.b], B)) return false;
    const wl = Math.hypot(w.a - w.x, w.b - w.y);
    return wl > 1e-6 && Math.abs((ux * (w.b - w.y) - uy * (w.a - w.x)) / wl) > 0.2;
  });
  const lock = (arr) => arr.map((w, i) => (i === wallIndex ? { ...w, lengthLocked: true } : w));

  if (rIndex < 0) {
    // Đầu tường tự do: chỉ kéo dài / rút ngắn tường
    return { items: lock(items.map((w, i) => (i === wallIndex ? { ...w, [kx]: newB[0], [ky]: newB[1] } : w))) };
  }

  const R = items[rIndex];
  const C = otherEnd(R, B);
  const sIndex = items.findIndex((w, i) => i !== rIndex && i !== wallIndex && w.type === 'wall' && (near([w.x, w.y], C) || near([w.a, w.b], C)));
  const S = sIndex >= 0 ? items[sIndex] : null;

  if (R.lengthLocked && S?.lengthLocked) {
    // Mọi tường đã nhập chiều dài: giữ chiều dài tường nối R và tường kế S, đổi góc (giao hai đường tròn)
    const D = otherEnd(S, C);
    const r1 = Math.hypot(R.a - R.x, R.b - R.y);
    const r2 = Math.hypot(S.a - S.x, S.b - S.y);
    const dx = D[0] - newB[0];
    const dy = D[1] - newB[1];
    const d = Math.hypot(dx, dy);
    if (d > r1 + r2 + 1e-6 || d < Math.abs(r1 - r2) - 1e-6 || d < 1e-9) {
      return { error: 'Không dựng được hình với các chiều dài tường đã nhập — hãy kiểm tra lại số đo.' };
    }
    if (columnAtPoint(items, C)) return { error: 'Góc tường có cột (cố định) — không đổi góc được.' };
    const aa = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r1 * r1 - aa * aa));
    const mx = newB[0] + (dx * aa) / d;
    const my = newB[1] + (dy * aa) / d;
    const c1 = [mx + (-dy * h) / d, my + (dx * h) / d];
    const c2 = [mx - (-dy * h) / d, my - (dx * h) / d];
    const newC = Math.hypot(c1[0] - C[0], c1[1] - C[1]) <= Math.hypot(c2[0] - C[0], c2[1] - C[1]) ? c1 : c2;
    const moveEnd = (w, from, to) => {
      if (near([w.x, w.y], from)) return { ...w, x: to[0], y: to[1] };
      if (near([w.a, w.b], from)) return { ...w, a: to[0], b: to[1] };
      return w;
    };
    const next = items.map((w, i) => {
      if (i === wallIndex) return { ...w, [kx]: newB[0], [ky]: newB[1] };
      if (i === rIndex) return moveEnd(moveEnd(w, B, newB), C, newC);
      if (i === sIndex) return moveEnd(w, C, newC);
      return w;
    });
    // Kiểm tra xem có cạnh tường nào đang song song với cạnh màn hình bị đổi thành góc lệch hay không
    // (các tường vốn đã thiết lập góc xiên không song song màn hình thì không tính vào)
    const breaksOrtho = [rIndex, sIndex].some(
      (idx) => idx >= 0 && isScreenParallelWall(items[idx]) && !isScreenParallelWall(next[idx])
    );
    if (breaksOrtho) {
      return {
        items: lock(next),
        needsConfirm: true,
        confirmMessage:
          'Các cạnh tường liên quan đều đã khoá kích thước. Sửa dim này sẽ tạo góc tường không còn song song với cạnh màn hình. Bạn có đồng ý tiếp tục vẽ không?',
      };
    }
    return { items: lock(next) };
  }

  // Dời tường nối R theo hướng trục tường (giữ nguyên góc, các cạnh song song màn hình vẫn giữ song song,
  // và tự tịnh tiến cứng các tường đã khoá phía sau thay vì làm nhảy số)
  const moved = moveWallWithConnected(items, rIndex, ux * delta, uy * delta, 'keep_angle', defaultThickness, [wallIndex]);
  const synced = followTJunctions(items, moved, rIndex, defaultThickness);
  const breaksOrtho = synced.some(
    (w, i) => i !== wallIndex && isScreenParallelWall(items[i]) && !isScreenParallelWall(w)
  );
  if (breaksOrtho) {
    return {
      items: lock(synced),
      needsConfirm: true,
      confirmMessage:
        'Các cạnh tường liên quan đã khoá kích thước. Sửa dim này sẽ tạo góc tường không còn song song với cạnh màn hình. Bạn có đồng ý tiếp tục vẽ không?',
    };
  }
  return { items: lock(synced) };
}

/**
 * Các phần tử trên trục một tường (tính dọc tường từ điểm đầu): cửa đi / cửa sổ, khối lồi / lõm, cột, tường
 * giao (vách). Dùng để sửa từng dim đoạn.
 */
export function getWallElements(wall, items, defaultThickness = WALL_THICKNESS, memberIndices = null) {
  const len = Math.hypot(wall.a - wall.x, wall.b - wall.y);
  if (len < 1e-6) return [];
  const ux = (wall.a - wall.x) / len;
  const uy = (wall.b - wall.y) / len;
  const nx = -uy;
  const ny = ux;
  const [minOff, maxOff] = getWallBodyRange(wall, defaultThickness);
  const along = (p) => (p[0] - wall.x) * ux + (p[1] - wall.y) * uy;
  const memberSet = memberIndices ? new Set(memberIndices) : null;
  const isMemberWall = (it, idx) => it === wall || (memberSet ? memberSet.has(idx) : false);
  const out = [];
  items.forEach((it, index) => {
    if (it.type === 'door' || it.type === 'window' || it.type === 'opening') {
      const seg = getWallOpenings(wall, [it], defaultThickness)[0];
      if (seg) out.push({ kind: 'opening', index, start: seg.start, end: seg.end });
    } else if (it.type === 'wall_block') {
      const r = resolveWallBlock(it, items, defaultThickness);
      if (r && (r.host === wall || (memberSet && memberSet.has(items.indexOf(r.host))))) {
        // Quy đổi s0, s1 về trục của `wall` đại diện
        const p0 = [r.host.x + r.ux * r.s0, r.host.y + r.uy * r.s0];
        const p1 = [r.host.x + r.ux * r.s1, r.host.y + r.uy * r.s1];
        const a0 = along(p0);
        const a1 = along(p1);
        out.push({ kind: 'block', index, start: Math.min(a0, a1), end: Math.max(a0, a1), r });
      }
    } else if (it.type === 'column') {
      const rad = ((it.angle || 0) * Math.PI) / 180;
      const cs = Math.cos(rad);
      const sn = Math.sin(rad);
      const pts = [[0, 0], [it.w, 0], [it.w, it.h], [0, it.h]].map(([u, v]) => [it.x + u * cs - v * sn, it.y + u * sn + v * cs]);
      const offs = pts.map(([px, py]) => (px - wall.x) * nx + (py - wall.y) * ny);
      if (Math.max(...offs) < minOff - 0.02 || Math.min(...offs) > maxOff + 0.02) return;
      const al = pts.map(along);
      out.push({ kind: 'column', index, start: Math.min(...al), end: Math.max(...al) });
    } else if (it.type === 'wall' && !isMemberWall(it, index)) {
      const ol = Math.hypot(it.a - it.x, it.b - it.y);
      if (ol < 1e-6 || Math.abs((ux * (it.b - it.y) - uy * (it.a - it.x)) / ol) < 0.25) return;
      // Tường giao chạm thân tường này ở giữa (vách)
      const touch = [[it.x, it.y], [it.a, it.b]].some((p) => {
        const t = along(p);
        const o = (p[0] - wall.x) * nx + (p[1] - wall.y) * ny;
        return t > 0.04 && t < len - 0.04 && o >= minOff - 0.04 && o <= maxOff + 0.04;
      });
      if (!touch) return;
      const poly = getWallCorners(it.x, it.y, it.a, it.b, it.align, it.thickness ?? defaultThickness);
      if (!poly) return;
      const al = poly.corners.map(along);
      out.push({ kind: 'divider', index, start: Math.min(...al), end: Math.max(...al) });
    }
  });

  // Khối lồi của tường khác áp sát mặt tường này (VD khối ở góc trong)
  for (const tb of getBumpsTouchingWall(wall, items, defaultThickness)) {
    const bIdx = items.findIndex((it) => {
      if (it?.type !== 'wall_block') return false;
      const r = resolveWallBlock(it, items, defaultThickness);
      if (!r || r.mode === 'recess') return false;
      const fp = getBumpFootprint(r, defaultThickness);
      const als = fp.map(along);
      return Math.abs(Math.min(...als) - tb.s0) < 0.03 && Math.abs(Math.max(...als) - tb.s1) < 0.03;
    });
    if (bIdx >= 0) {
      const r = resolveWallBlock(items[bIdx], items, defaultThickness);
      out.push({ kind: 'touching_bump', index: bIdx, start: tb.s0, end: tb.s1, r });
    }
  }

  return out.sort((a, b) => a.start - b.start);
}

/**
 * Sửa một dim đoạn [s0, s1] của tường (mé `side`) thành `newValue`:
 * - hỗ trợ đầy đủ cả nhóm tường thẳng hàng (coplanar);
 * - đoạn là chính một phần tử (cửa, tường thủng, khối, cột): đổi bề rộng phần tử, giữ mép đầu;
 * - đoạn khoảng trống kết thúc ở cuối dim: đổi chiều dài tường;
 * - đoạn khoảng trống khác: dời phần tử ngay sau đoạn đó (cửa, tường thủng, khối, vách) theo độ chênh.
 * Trả về { items } hoặc { error }.
 */
export function setWallSegmentByDim(
  items,
  wallIndex,
  side,
  s0,
  s1,
  newValue,
  defaultThickness = WALL_THICKNESS,
  options = {}
) {
  const lockAfterEdit = options.lockAfterEdit !== false;
  const resolved = resolveCoplanarDimWall(items, wallIndex, defaultThickness);
  if (!resolved) return { error: 'Không tìm thấy tường.' };
  const { refWall: wall, memberIndices, findEndWall } = resolved;
  const len = Math.hypot(wall.a - wall.x, wall.b - wall.y);
  if (len < 1e-6) return { error: 'Tường không hợp lệ.' };
  const ux = (wall.a - wall.x) / len;
  const uy = (wall.b - wall.y) / len;
  const [t0, t1] = getWallDimTrimRange(wall, items, defaultThickness, side);
  const delta = newValue - (s1 - s0);
  const eps = 0.03;
  const els = getWallElements(wall, items, defaultThickness, memberIndices).map((e) => ({
    ...e,
    cStart: Math.max(t0, e.start),
    cEnd: Math.min(t1, e.end),
  }));

  const endB = findEndWall(false);
  const endA = findEndWall(true);

  const shiftItem = (arr, el, d) =>
    arr.map((it, i) => {
      if (i !== el.index) return it;
      if (el.kind === 'block') {
        const r = el.r;
        const dirSign = r.ux * ux + r.uy * uy >= 0 ? 1 : -1;
        return {
          ...it,
          ...makeWallBlock(r.host, {
            s0: r.s0 + d * dirSign,
            s1: r.s1 + d * dirSign,
            zBot: r.zBot,
            zTop: r.zTop,
            side: r.side,
            depth: r.depth,
            mode: r.mode,
          }),
        };
      }
      return { ...it, x: it.x + ux * d, y: it.y + uy * d };
    });

  // Kiểm tra có đoạn / phần tử nào phía sau vị trí `pos` đang được khoá kích thước hay không
  const existingLocks = Array.isArray(items[wallIndex]?.lockedSegs) ? items[wallIndex].lockedSegs : [];
  const hasLockedAfter = (pos) =>
    existingLocks.some((lk) => lk.s0 >= pos - eps) ||
    els.some((e) => e.cStart >= pos - eps && items[e.index]?.dimLocked);

  // Ghi nhận / cập nhật danh sách các đoạn đã khoá trên tường sau khi sửa
  const applySegmentLock = (arr, segStart, segEnd, shiftAfterPos = null, shiftDelta = 0) => {
    const prevLocks = Array.isArray(arr[wallIndex]?.lockedSegs) ? arr[wallIndex].lockedSegs : [];
    const nextLocks = prevLocks
      .filter((lk) => !(Math.abs(lk.s0 - s0) < eps && Math.abs(lk.s1 - s1) < eps))
      .map((lk) =>
        shiftAfterPos != null && lk.s0 >= shiftAfterPos - eps
          ? { s0: lk.s0 + shiftDelta, s1: lk.s1 + shiftDelta, len: lk.len }
          : lk
      );
    if (lockAfterEdit) {
      nextLocks.push({ s0: segStart, s1: segEnd, len: segEnd - segStart });
    }
    return arr.map((it, idx) => (idx === wallIndex ? { ...it, lockedSegs: nextLocks } : it));
  };

  // Dời đồng loạt tất cả phần tử từ vị trí `fromPos` trở về cuối + kéo giãn/thu ngắn đầu cuối tường theo `d`
  const cascadeShiftRight = (baseItems, fromPos, d, skipIndex = -1) => {
    if (baseItems[endB.index]?.lengthLocked) {
      return {
        error:
          'Tường đang khoá tổng chiều dài 🔒 — không thể tăng thêm vì sẽ làm nhảy số tổng. Hãy mở khoá dim tổng trước khi sửa.',
      };
    }
    let cur = baseItems;
    const toMove = els.filter((e) => e.cStart >= fromPos - eps && e.index !== skipIndex && e.kind !== 'touching_bump');
    for (const el of toMove) {
      if (el.kind === 'divider') {
        const moved = moveWallWithConnected(cur, el.index, ux * d, uy * d, 'keep_angle', defaultThickness, memberIndices);
        cur = followTJunctions(cur, moved, el.index, defaultThickness);
      } else {
        cur = shiftItem(cur, el, d);
      }
    }
    const rEnd = resizeWallEnd(cur, endB.index, d, endB.isStart, defaultThickness);
    if (rEnd.error) return rEnd;
    // Giữ nguyên trạng thái lengthLocked cũ của tường (không tự khoá dim tổng khi chỉ sửa dim đoạn)
    const nextItems = rEnd.items.map((w, i) =>
      i === endB.index ? { ...w, lengthLocked: Boolean(baseItems[endB.index]?.lengthLocked) } : w
    );
    const viol = findViolatedLockedDims(baseItems, nextItems, {
      wallIndices: memberIndices,
      itemIndices: skipIndex >= 0 ? [skipIndex] : [],
    });
    if (viol) return { error: viol };
    return { ...rEnd, items: nextItems };
  };

  // 1. Đoạn chính là một phần tử (cửa, tường thủng `opening`, khối, cột): đổi bề rộng
  const self = els.find(
    (e) =>
      e.kind !== 'divider' &&
      ((Math.abs(e.start - s0) < eps && Math.abs(e.end - s1) < eps) ||
        (Math.abs(e.cStart - s0) < eps && Math.abs(e.cEnd - s1) < eps))
  );
  if (self) {
    if (Math.abs(delta) < 0.0005) {
      let out = items.map((x, i) => (i === self.index ? { ...x, dimLocked: lockAfterEdit } : x));
      out = applySegmentLock(out, s0, s1);
      return { items: out };
    }
    const next = els.find((e) => e.cStart >= s1 - eps && e !== self);
    const limit = next ? next.cStart : t1;
    const needCascade = s0 + newValue > limit + 0.0005 || hasLockedAfter(s1);

    let updated = items;
    if (self.kind === 'opening') {
      let it = { ...items[self.index], w: newValue, dimLocked: lockAfterEdit };
      const seg = getWallOpenings(wall, [it], defaultThickness)[0];
      if (seg) it = { ...it, x: it.x + ux * (s0 - seg.start), y: it.y + uy * (s0 - seg.start) };
      updated = items.map((x, i) => (i === self.index ? it : x));
    } else if (self.kind === 'block') {
      const r = self.r;
      const it = {
        ...items[self.index],
        ...makeWallBlock(r.host, { s0: r.s0, s1: r.s0 + newValue, zBot: r.zBot, zTop: r.zTop, side: r.side, depth: r.depth, mode: r.mode }),
        dimLocked: lockAfterEdit,
      };
      updated = items.map((x, i) => (i === self.index ? it : x));
    } else if (self.kind === 'touching_bump' && self.r) {
      const r = self.r;
      const it = {
        ...items[self.index],
        ...makeWallBlock(r.host, { s0: r.s0, s1: r.s1, zBot: r.zBot, zTop: r.zTop, side: r.side, depth: newValue, mode: r.mode }),
        dimLocked: lockAfterEdit,
      };
      updated = items.map((x, i) => (i === self.index ? it : x));
    } else if (self.kind === 'column') {
      const col = items[self.index];
      const rad = ((col.angle || 0) * Math.PI) / 180;
      const alignW = Math.abs(Math.cos(rad) * ux + Math.sin(rad) * uy) >= 0.7;
      const nextCol = alignW ? { ...col, w: newValue, dimLocked: lockAfterEdit } : { ...col, h: newValue, dimLocked: lockAfterEdit };
      updated = items.map((x, i) => (i === self.index ? nextCol : x));
    }

    if (needCascade) {
      const cas = cascadeShiftRight(updated, s1, delta, self.index);
      if (cas.error) return cas;
      return { ...cas, items: applySegmentLock(cas.items, s0, s0 + newValue, s1, delta) };
    }
    return { items: applySegmentLock(updated, s0, s0 + newValue) };
  }

  if (Math.abs(delta) < 0.0005) {
    return { items: applySegmentLock(items, s0, s1) };
  }

  // Phía trước đoạn (phần tử kết thúc ở s0, hoặc đầu dim)
  const shiftBefore = () => {
    const prev = [...els].reverse().find((e) => Math.abs(e.end - s0) < eps + 0.02 || Math.abs(e.cEnd - s0) < eps + 0.02);
    if (!prev) {
      if (s0 > t0 + eps + 0.02) return null;
      if (items[endA.index]?.lengthLocked) {
        return { error: 'Tường đang khoá tổng chiều dài 🔒 — hãy mở khoá dim tổng trước khi sửa.' };
      }
      if (wallEndHeldByColumn(items, endA.index, endA.isStart, defaultThickness)) {
        return { error: 'Hai bên đoạn dim đều cố định (cột) — không đổi được đoạn này.' };
      }
      const rA = resizeWallEnd(items, endA.index, delta, endA.isStart, defaultThickness);
      if (rA.error) return rA;
      const kept = rA.items.map((w, i) =>
        i === endA.index ? { ...w, lengthLocked: Boolean(items[endA.index]?.lengthLocked) } : w
      );
      const viol = findViolatedLockedDims(items, kept, { wallIndices: memberIndices });
      if (viol) return { error: viol };
      return { ...rA, items: applySegmentLock(kept, s0, s0 + newValue) };
    }
    if (prev.kind === 'column') return { error: 'Hai bên đoạn dim đều là cột (cố định) — không đổi được đoạn này.' };
    const before = [...els].reverse().find((e) => e.cEnd <= prev.cStart + eps && e !== prev);
    const minStart = before ? before.cEnd : t0;
    if (prev.cStart - delta < minStart - 0.0005) {
      const cas = cascadeShiftRight(items, s1, delta);
      if (cas.error) return cas;
      return { ...cas, items: applySegmentLock(cas.items, s0, s0 + newValue, s1, delta) };
    }
    if (prev.kind === 'divider') {
      const segMembers = memberIndices.filter((mIdx) => {
        const mw = items[mIdx];
        if (!mw || mw.type !== 'wall') return false;
        const a0 = (mw.x - wall.x) * ux + (mw.y - wall.y) * uy;
        const a1 = (mw.a - wall.x) * ux + (mw.b - wall.y) * uy;
        return Math.max(a0, a1) > s0 + 0.02 && Math.min(a0, a1) < s1 - 0.02;
      });
      const moved = moveWallWithConnected(items, prev.index, -ux * delta, -uy * delta, 'keep_angle', defaultThickness, segMembers);
      const synced = followTJunctions(items, moved, prev.index, defaultThickness);
      const viol = findViolatedLockedDims(items, synced, { wallIndices: segMembers });
      if (viol) return { error: viol };
      return { items: applySegmentLock(synced, s0 - delta, s1) };
    }
    if (prev.kind === 'touching_bump') return null;
    return { items: applySegmentLock(shiftItem(items, prev, -delta), s0 - delta, s1) };
  };

  // 2. Khoảng trống kết thúc ở cuối dim: đổi chiều dài đoạn tường ở đầu cuối
  if (s1 >= t1 - eps) {
    if (items[endB.index]?.lengthLocked || wallEndHeldByColumn(items, endB.index, endB.isStart, defaultThickness)) {
      const res = shiftBefore();
      if (res) return res;
      if (items[endB.index]?.lengthLocked) {
        return { error: 'Tường đang khoá tổng chiều dài 🔒 — hãy mở khoá dim tổng trước khi sửa.' };
      }
    }
    const rB = resizeWallEnd(items, endB.index, delta, endB.isStart, defaultThickness);
    if (rB.error) return rB;
    const kept = rB.items.map((w, i) =>
      i === endB.index ? { ...w, lengthLocked: Boolean(items[endB.index]?.lengthLocked) } : w
    );
    const viol = findViolatedLockedDims(items, kept, { wallIndices: [endB.index] });
    if (viol) return { error: viol };
    return { ...rB, items: applySegmentLock(kept, s0, s0 + newValue) };
  }

  // 3. Khoảng trống khác: dời phần tử ngay sau đoạn (nếu phía sau có đoạn đã khoá hoặc không đủ chỗ thì dời cả cụm + đầu cuối tường)
  const target =
    els.find((e) => Math.abs(e.start - s1) < eps || Math.abs(e.cStart - s1) < eps) ||
    els.find((e) => Math.abs(e.start - s1) < 0.06 || Math.abs(e.cStart - s1) < 0.06);
  if (target?.kind === 'column' || target?.kind === 'touching_bump') {
    const res = shiftBefore();
    if (res) return res;
  }
  if (target && target.kind !== 'column' && target.kind !== 'touching_bump') {
    const after = els.find((e) => e.cStart >= target.cEnd - eps && e !== target);
    const maxEnd = after ? after.cStart : t1;
    if (newValue < 0) return { error: 'Khoảng cách không hợp lệ.' };
    if (target.cEnd + delta > maxEnd + 0.0005 || hasLockedAfter(target.cEnd)) {
      const cas = cascadeShiftRight(items, s1, delta);
      if (cas.error) return cas;
      return { ...cas, items: applySegmentLock(cas.items, s0, s0 + newValue, s1, delta) };
    }
    if (target.kind === 'divider') {
      const segMembers = memberIndices.filter((mIdx) => {
        const mw = items[mIdx];
        if (!mw || mw.type !== 'wall') return false;
        const a0 = (mw.x - wall.x) * ux + (mw.y - wall.y) * uy;
        const a1 = (mw.a - wall.x) * ux + (mw.b - wall.y) * uy;
        return Math.max(a0, a1) > s0 + 0.02 && Math.min(a0, a1) < s1 - 0.02;
      });
      const moved = moveWallWithConnected(items, target.index, ux * delta, uy * delta, 'keep_angle', defaultThickness, segMembers);
      const synced = followTJunctions(items, moved, target.index, defaultThickness);
      const viol = findViolatedLockedDims(items, synced, { wallIndices: segMembers });
      if (viol) return { error: viol };
      return { items: applySegmentLock(synced, s0, s0 + newValue) };
    }
    return { items: applySegmentLock(shiftItem(items, target, delta), s0, s0 + newValue) };
  }

  // 4. Dự phòng: kéo giãn / thu ngắn đầu cuối tường
  if (s1 >= t1 - (wall.thickness ?? defaultThickness) - 0.06) {
    if (items[endB.index]?.lengthLocked) {
      return { error: 'Tường đang khoá tổng chiều dài 🔒 — hãy mở khoá dim tổng trước khi sửa.' };
    }
    const rB = resizeWallEnd(items, endB.index, delta, endB.isStart, defaultThickness);
    if (rB.error) return rB;
    const kept = rB.items.map((w, i) =>
      i === endB.index ? { ...w, lengthLocked: Boolean(items[endB.index]?.lengthLocked) } : w
    );
    const viol = findViolatedLockedDims(items, kept, { wallIndices: memberIndices });
    if (viol) return { error: viol };
    return { ...rB, items: applySegmentLock(kept, s0, s0 + newValue) };
  }
  const beforeRes = shiftBefore();
  if (beforeRes && !beforeRes.error) return beforeRes;
  if (items[endB.index]?.lengthLocked) {
    return { error: 'Tường đang khoá tổng chiều dài 🔒 — hãy mở khoá dim tổng trước khi sửa.' };
  }
  const rFallback = resizeWallEnd(items, endB.index, delta, endB.isStart, defaultThickness);
  if (rFallback.error) return rFallback;
  const kept = rFallback.items.map((w, i) =>
    i === endB.index ? { ...w, lengthLocked: Boolean(items[endB.index]?.lengthLocked) } : w
  );
  const viol = findViolatedLockedDims(items, kept, { wallIndices: memberIndices });
  if (viol) return { error: viol };
  return { ...rFallback, items: applySegmentLock(kept, s0, s0 + newValue) };
}

/**
 * Sửa giá trị của một dim tự do (`type: 'dimension'`) đặt ngang độ dày:
 * 1. Tường dày / khối lồi / khối lõm (`wall_block`): chỉnh độ dày riêng chỗ đặt dim (độ lồi hoặc tổng dày tường + lồi).
 * 2. Đoạn tường (`wall`): chỉnh riêng độ dày (`thickness`) của đúng đoạn tường tại chỗ đặt dim.
 * 3. Cột (`column`): chỉnh chiều rộng / độ dày cột theo phương đặt dim.
 * Đồng thời cập nhật lại vị trí 2 đầu dim khớp với mặt mới.
 */
export function setFreeDimValue(items, dimIndex, newValue, defaultThickness = WALL_THICKNESS) {
  const dim = items[dimIndex];
  if (!dim || dim.type !== 'dimension') return { error: 'Không tìm thấy dim.' };
  if (!(newValue > 0.01)) return { error: 'Kích thước phải lớn hơn 0.' };

  const p1 = [dim.x1, dim.y1];
  const p2 = [dim.x2, dim.y2];
  const rawDx = p2[0] - p1[0];
  const rawDy = p2[1] - p1[1];
  const rawLen = Math.hypot(rawDx, rawDy);
  const uxDim = Number.isFinite(dim.dx) ? dim.dx : rawLen > 1e-6 ? rawDx / rawLen : 1;
  const uyDim = Number.isFinite(dim.dy) ? dim.dy : rawLen > 1e-6 ? rawDy / rawLen : 0;
  const tolOff = 0.06;

  // 1. Kiểm tra dim đặt trên khối tường dày (wall_block: bump / recess)
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it?.type !== 'wall_block') continue;
    const r = resolveWallBlock(it, items, defaultThickness);
    if (!r) continue;
    // Dim phải vuông góc với trục tường chủ
    if (Math.abs(uxDim * r.ux + uyDim * r.uy) > 0.18) continue;
    const s1 = (p1[0] - r.host.x) * r.ux + (p1[1] - r.host.y) * r.uy;
    const s2 = (p2[0] - r.host.x) * r.ux + (p2[1] - r.host.y) * r.uy;
    if (s1 < r.s0 - 0.18 || s1 > r.s1 + 0.18 || s2 < r.s0 - 0.18 || s2 > r.s1 + 0.18) continue;

    const nx = -r.uy;
    const ny = r.ux;
    const [minOff, maxOff] = getWallBodyRange(r.host, defaultThickness);
    const wallT = r.host.thickness ?? defaultThickness;
    const face = r.side > 0 ? maxOff : minOff;
    const backFace = r.side > 0 ? minOff : maxOff;
    const far = r.mode === 'recess' ? face - r.side * r.depth : face + r.side * r.depth;
    const o1 = (p1[0] - r.host.x) * nx + (p1[1] - r.host.y) * ny;
    const o2 = (p2[0] - r.host.x) * nx + (p2[1] - r.host.y) * ny;

    const isFaceFar =
      (Math.abs(o1 - face) <= tolOff && Math.abs(o2 - far) <= tolOff) ||
      (Math.abs(o2 - face) <= tolOff && Math.abs(o1 - far) <= tolOff);
    const isTotalThick =
      r.mode !== 'recess' &&
      ((Math.abs(o1 - backFace) <= tolOff && Math.abs(o2 - far) <= tolOff) ||
        (Math.abs(o2 - backFace) <= tolOff && Math.abs(o1 - far) <= tolOff));

    if (!isFaceFar && !isTotalThick) continue;

    let nextDepth = newValue;
    if (isTotalThick) {
      if (newValue <= wallT + 0.01) {
        return { error: `Tổng độ dày phải lớn hơn độ dày tường gốc (${Math.round(wallT * 1000)}mm).` };
      }
      nextDepth = newValue - wallT;
    } else if (r.mode === 'recess' && newValue >= wallT - 0.01) {
      return { error: `Độ sâu khối lõm phải nhỏ hơn độ dày tường (${Math.round(wallT * 1000)}mm).` };
    }

    const nextFar = r.mode === 'recess' ? face - r.side * nextDepth : face + r.side * nextDepth;
    const shiftFar = nextFar - far;
    const p1IsFar = Math.abs(o1 - far) <= Math.abs(o2 - far);
    const nextDim = {
      ...dim,
      x1: p1IsFar ? dim.x1 + nx * shiftFar : dim.x1,
      y1: p1IsFar ? dim.y1 + ny * shiftFar : dim.y1,
      x2: !p1IsFar ? dim.x2 + nx * shiftFar : dim.x2,
      y2: !p1IsFar ? dim.y2 + ny * shiftFar : dim.y2,
    };
    const nextBlock = {
      ...it,
      ...makeWallBlock(r.host, {
        s0: r.s0,
        s1: r.s1,
        zBot: r.zBot,
        zTop: r.zTop,
        side: r.side,
        depth: nextDepth,
        mode: r.mode,
      }),
    };
    return {
      items: items.map((x, idx) => (idx === i ? nextBlock : idx === dimIndex ? nextDim : x)),
      label: isTotalThick ? 'độ dày vị trí tường dày' : r.mode === 'recess' ? 'độ sâu khối lõm' : 'độ dày khối lồi',
    };
  }

  // 2. Kiểm tra dim đặt ngang qua 2 mặt của một đoạn tường riêng lẻ -> chỉnh độ dày riêng đoạn tường đó
  for (let i = 0; i < items.length; i++) {
    const wall = items[i];
    if (wall?.type !== 'wall') continue;
    const len = Math.hypot(wall.a - wall.x, wall.b - wall.y);
    if (len < 1e-6) continue;
    const ux = (wall.a - wall.x) / len;
    const uy = (wall.b - wall.y) / len;
    if (Math.abs(uxDim * ux + uyDim * uy) > 0.18) continue;

    const s1 = (p1[0] - wall.x) * ux + (p1[1] - wall.y) * uy;
    const s2 = (p2[0] - wall.x) * ux + (p2[1] - wall.y) * uy;
    if (s1 < -0.18 || s1 > len + 0.18 || s2 < -0.18 || s2 > len + 0.18) continue;

    const nx = -uy;
    const ny = ux;
    const [minOff, maxOff] = getWallBodyRange(wall, defaultThickness);
    const o1 = (p1[0] - wall.x) * nx + (p1[1] - wall.y) * ny;
    const o2 = (p2[0] - wall.x) * nx + (p2[1] - wall.y) * ny;
    const spansWall =
      (Math.abs(o1 - minOff) <= tolOff && Math.abs(o2 - maxOff) <= tolOff) ||
      (Math.abs(o2 - minOff) <= tolOff && Math.abs(o1 - maxOff) <= tolOff);
    if (!spansWall) continue;

    if (newValue < 0.04 || newValue > 2.5) {
      return { error: 'Độ dày tường phải nằm trong khoảng 40mm – 2500mm.' };
    }
    const nextWall = { ...wall, thickness: newValue };
    const [newMin, newMax] = getWallBodyRange(nextWall, defaultThickness);
    const p1IsMin = Math.abs(o1 - minOff) <= Math.abs(o2 - minOff);
    const d1 = p1IsMin ? newMin - minOff : newMax - maxOff;
    const d2 = p1IsMin ? newMax - maxOff : newMin - minOff;
    const nextDim = {
      ...dim,
      x1: dim.x1 + nx * d1,
      y1: dim.y1 + ny * d1,
      x2: dim.x2 + nx * d2,
      y2: dim.y2 + ny * d2,
    };
    return {
      items: items.map((x, idx) => (idx === i ? nextWall : idx === dimIndex ? nextDim : x)),
      label: 'độ dày tường',
    };
  }

  // 3. Kiểm tra dim đặt ngang qua chiều rộng / độ dày của cột (column)
  for (let i = 0; i < items.length; i++) {
    const col = items[i];
    if (col?.type !== 'column') continue;
    const rad = ((col.angle || 0) * Math.PI) / 180;
    const cs = Math.cos(rad);
    const sn = Math.sin(rad);
    const toLocal = (pt) => {
      const dx = pt[0] - col.x;
      const dy = pt[1] - col.y;
      return [dx * cs + dy * sn, -dx * sn + dy * cs];
    };
    const [u1, v1] = toLocal(p1);
    const [u2, v2] = toLocal(p2);
    const inU = u1 >= -0.08 && u1 <= col.w + 0.08 && u2 >= -0.08 && u2 <= col.w + 0.08;
    const inV = v1 >= -0.08 && v1 <= col.h + 0.08 && v2 >= -0.08 && v2 <= col.h + 0.08;
    if (!inU || !inV) continue;

    const spansW =
      Math.abs(v1 - v2) <= tolOff &&
      ((Math.abs(u1) <= tolOff && Math.abs(u2 - col.w) <= tolOff) ||
        (Math.abs(u2) <= tolOff && Math.abs(u1 - col.w) <= tolOff));
    const spansH =
      Math.abs(u1 - u2) <= tolOff &&
      ((Math.abs(v1) <= tolOff && Math.abs(v2 - col.h) <= tolOff) ||
        (Math.abs(v2) <= tolOff && Math.abs(v1 - col.h) <= tolOff));

    if (spansW) {
      const dw = newValue - col.w;
      const p1IsEnd = u1 > u2;
      const nextCol = { ...col, w: newValue };
      const nextDim = {
        ...dim,
        x1: p1IsEnd ? dim.x1 + cs * dw : dim.x1,
        y1: p1IsEnd ? dim.y1 + sn * dw : dim.y1,
        x2: !p1IsEnd ? dim.x2 + cs * dw : dim.x2,
        y2: !p1IsEnd ? dim.y2 + sn * dw : dim.y2,
      };
      return {
        items: items.map((x, idx) => (idx === i ? nextCol : idx === dimIndex ? nextDim : x)),
        label: 'kích thước cột',
      };
    }
    if (spansH) {
      const dh = newValue - col.h;
      const p1IsEnd = v1 > v2;
      const nextCol = { ...col, h: newValue };
      const nextDim = {
        ...dim,
        x1: p1IsEnd ? dim.x1 - sn * dh : dim.x1,
        y1: p1IsEnd ? dim.y1 + cs * dh : dim.y1,
        x2: !p1IsEnd ? dim.x2 - sn * dh : dim.x2,
        y2: !p1IsEnd ? dim.y2 + cs * dh : dim.y2,
      };
      return {
        items: items.map((x, idx) => (idx === i ? nextCol : idx === dimIndex ? nextDim : x)),
        label: 'kích thước cột',
      };
    }
  }

  // 4. Kiểm tra dim đặt giữa 2 tường song song (khoảng thông thủy giữa 2 tường) -> dời tường ở đầu p2
  const findWallAtPointPerp = (pt) => {
    for (let i = 0; i < items.length; i++) {
      const w = items[i];
      if (w?.type !== 'wall') continue;
      const wLen = Math.hypot(w.a - w.x, w.b - w.y);
      if (wLen < 1e-6) continue;
      const wux = (w.a - w.x) / wLen;
      const wuy = (w.b - w.y) / wLen;
      // Tường phải vuông góc với hướng dim
      if (Math.abs(uxDim * wux + uyDim * wuy) > 0.18) continue;
      const s = (pt[0] - w.x) * wux + (pt[1] - w.y) * wuy;
      if (s < -0.18 || s > wLen + 0.18) continue;
      const wnx = -wuy;
      const wny = wux;
      const o = (pt[0] - w.x) * wnx + (pt[1] - w.y) * wny;
      const [minO, maxO] = getWallBodyRange(w, defaultThickness);
      if (o >= minO - tolOff && o <= maxO + tolOff) return i;
    }
    return -1;
  };
  const wallAtP1 = findWallAtPointPerp(p1);
  const wallAtP2 = findWallAtPointPerp(p2);
  if (wallAtP2 >= 0 && wallAtP2 !== wallAtP1) {
    const curDist = Math.abs(rawDx * uxDim + rawDy * uyDim);
    const signDir = rawDx * uxDim + rawDy * uyDim >= 0 ? 1 : -1;
    const delta = (newValue - curDist) * signDir;
    const moved = moveWallWithConnected(items, wallAtP2, uxDim * delta, uyDim * delta, 'keep_angle', defaultThickness, wallAtP1 >= 0 ? [wallAtP1] : []);
    const synced = followTJunctions(items, moved, wallAtP2, defaultThickness);
    const nextDim = {
      ...dim,
      x2: dim.x2 + uxDim * delta,
      y2: dim.y2 + uyDim * delta,
    };
    const outItems = synced.map((x, idx) => (idx === dimIndex ? nextDim : x));
    const viol = findViolatedLockedDims(items, outItems, { itemIndices: [dimIndex] });
    if (viol) return { error: viol };
    return { items: outItems, label: 'khoảng cách tường' };
  }
  if (wallAtP1 >= 0 && wallAtP2 < 0) {
    const curDist = Math.abs(rawDx * uxDim + rawDy * uyDim);
    const signDir = rawDx * uxDim + rawDy * uyDim >= 0 ? 1 : -1;
    const delta = (newValue - curDist) * signDir;
    const moved = moveWallWithConnected(items, wallAtP1, -uxDim * delta, -uyDim * delta, 'keep_angle', defaultThickness);
    const synced = followTJunctions(items, moved, wallAtP1, defaultThickness);
    const nextDim = {
      ...dim,
      x1: dim.x1 - uxDim * delta,
      y1: dim.y1 - uyDim * delta,
    };
    const outItems = synced.map((x, idx) => (idx === dimIndex ? nextDim : x));
    const viol = findViolatedLockedDims(items, outItems, { itemIndices: [dimIndex] });
    if (viol) return { error: viol };
    return { items: outItems, label: 'khoảng cách tường' };
  }

  // 5. Dim đặt dọc theo 1 tường -> co giãn đầu cuối tường đó
  for (let i = 0; i < items.length; i++) {
    const w = items[i];
    if (w?.type !== 'wall') continue;
    const wLen = Math.hypot(w.a - w.x, w.b - w.y);
    if (wLen < 1e-6) continue;
    const wux = (w.a - w.x) / wLen;
    const wuy = (w.b - w.y) / wLen;
    if (Math.abs(uxDim * wux + uyDim * wuy) < 0.95) continue;
    const wnx = -wuy;
    const wny = wux;
    const [minO, maxO] = getWallBodyRange(w, defaultThickness);
    const o1 = (p1[0] - w.x) * wnx + (p1[1] - w.y) * wny;
    const o2 = (p2[0] - w.x) * wnx + (p2[1] - w.y) * wny;
    if (o1 < minO - 0.1 || o1 > maxO + 0.1 || o2 < minO - 0.1 || o2 > maxO + 0.1) continue;
    const curDist = Math.abs(rawDx * uxDim + rawDy * uyDim);
    const delta = newValue - curDist;
    const res = resizeWallEnd(items, i, delta, false, defaultThickness);
    if (res && !res.error) {
      const signDir = rawDx * uxDim + rawDy * uyDim >= 0 ? 1 : -1;
      const nextDim = {
        ...dim,
        x2: dim.x2 + uxDim * delta * signDir,
        y2: dim.y2 + uyDim * delta * signDir,
      };
      const outItems = res.items.map((x, idx) => (idx === dimIndex ? nextDim : x));
      const viol = findViolatedLockedDims(items, outItems, { wallIndices: [i], itemIndices: [dimIndex] });
      if (viol) return { error: viol };
      return { ...res, items: outItems, label: 'chiều dài tường' };
    }
  }

  return { error: 'Dim tự do này không gắn với tường / tường dày / cột nào.' };
}

/**
 * Điểm bắt khi thêm dim (chế độ Sửa dim): chỉ nhận điểm thật trên bản vẽ —
 * 'point': góc tường lộ ra (bỏ góc nằm khuất trong thân tường khác), góc cột, góc khối, mép cửa trên mặt tường;
 * 'edge': điểm trên cạnh mặt tường (có thể kèm thẳng hàng với một góc);
 * 'infer': giao của hai đường suy ra (thẳng hàng ngang / dọc với hai góc).
 * Trả về { p, kind } hoặc null nếu không có điểm bắt trong phạm vi.
 */
export function findDimSnapPoint(items, p, scale, defaultThickness = WALL_THICKNESS) {
  const tolP = 12 / scale;
  const tolE = 9 / scale;
  const walls = getMiteredWalls(items, defaultThickness);
  const inside = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const distSeg = (q, a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2));
    return { d: Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]), q: [a[0] + dx * t, a[1] + dy * t] };
  };
  const hidden = (pt, own) =>
    walls.some((w) => w !== own && inside(pt, w.corners) && w.corners.every((c, i) => distSeg(pt, c, w.corners[(i + 1) % 4]).d > 0.003));
  const pts = [];
  for (const w of walls) for (const c of w.corners) if (!hidden(c, w)) pts.push(c);
  // Giao điểm cạnh của hai tường (góc lộ ra ở chỗ nối chữ T / chữ thập — không phải góc của tường nào)
  const segX = (a1, a2, b1, b2) => {
    const rx = a2[0] - a1[0];
    const ry = a2[1] - a1[1];
    const sx = b2[0] - b1[0];
    const sy = b2[1] - b1[1];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) return null;
    const qx = b1[0] - a1[0];
    const qy = b1[1] - a1[1];
    const t = (qx * sy - qy * sx) / den;
    const u = (qx * ry - qy * rx) / den;
    if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
    return [a1[0] + rx * t, a1[1] + ry * t];
  };
  for (let wi = 0; wi < walls.length; wi++) {
    for (let wj = wi + 1; wj < walls.length; wj++) {
      const A = walls[wi].corners;
      const B = walls[wj].corners;
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          const x = segX(A[i], A[(i + 1) % 4], B[j], B[(j + 1) % 4]);
          if (x && !walls.some((w) => inside(x, w.corners) && w.corners.every((c, k) => distSeg(x, c, w.corners[(k + 1) % 4]).d > 0.003))) pts.push(x);
        }
      }
    }
  }
  for (const it of items) {
    if (it.type === 'column') {
      const rad = ((it.angle || 0) * Math.PI) / 180;
      const cs = Math.cos(rad);
      const sn = Math.sin(rad);
      for (const [u, v] of [[0, 0], [it.w, 0], [it.w, it.h], [0, it.h]]) pts.push([it.x + u * cs - v * sn, it.y + u * sn + v * cs]);
    } else if (it.type === 'wall_block') {
      const r = resolveWallBlock(it, items, defaultThickness);
      if (!r) continue;
      if (r.mode === 'recess') {
        const [minOff, maxOff] = getWallBodyRange(r.host, defaultThickness);
        const face = r.side > 0 ? maxOff : minOff;
        const back = face - r.side * r.depth;
        for (const sv of [r.s0, r.s1]) for (const o of [face, back]) pts.push([r.host.x + r.ux * sv - r.uy * o, r.host.y + r.uy * sv + r.ux * o]);
      } else {
        pts.push(...getBumpFootprint(r, defaultThickness));
      }
    }
  }
  for (const w of walls) {
    const [minOff, maxOff] = getWallBodyRange(w.item, defaultThickness);
    for (const op of getWallOpenings(w.item, items, defaultThickness)) {
      for (const sv of [op.start, op.end]) for (const o of [minOff, maxOff]) {
        pts.push([w.item.x + w.u[0] * sv - w.u[1] * o, w.item.y + w.u[1] * sv + w.u[0] * o]);
      }
    }
  }
  // 1. Điểm
  let best = null;
  for (const c of pts) {
    const d = Math.hypot(c[0] - p[0], c[1] - p[1]);
    if (d < tolP && (!best || d < best.d)) best = { d, p: c, kind: 'point' };
  }
  if (best) return { p: best.p, kind: 'point' };
  // Đường suy ra: thẳng hàng ngang / dọc với một điểm bắt
  let ax = null;
  let ay = null;
  for (const c of pts) {
    const dx = Math.abs(c[0] - p[0]);
    const dy = Math.abs(c[1] - p[1]);
    if (dx < tolE && (!ax || dx < ax.d)) ax = { d: dx, v: c[0], from: c };
    if (dy < tolE && (!ay || dy < ay.d)) ay = { d: dy, v: c[1], from: c };
  }
  // 2. Cạnh mặt tường (phần lộ ra)
  let edge = null;
  for (const w of walls) {
    for (let i = 0; i < 4; i++) {
      const a = w.corners[i];
      const b = w.corners[(i + 1) % 4];
      const h = distSeg(p, a, b);
      if (h.d < tolE && !hidden(h.q, w) && (!edge || h.d < edge.d)) edge = { d: h.d, q: h.q, a, b };
    }
  }
  if (edge) {
    // Trên cạnh + thẳng hàng với một góc: lấy giao của cạnh và đường suy ra
    const ex = edge.b[0] - edge.a[0];
    const ey = edge.b[1] - edge.a[1];
    if (ax && Math.abs(ex) > 1e-6) {
      const t = (ax.v - edge.a[0]) / ex;
      if (t >= 0 && t <= 1) return { p: [ax.v, edge.a[1] + ey * t], kind: 'edge', infer: ax.from };
    }
    if (ay && Math.abs(ey) > 1e-6) {
      const t = (ay.v - edge.a[1]) / ey;
      if (t >= 0 && t <= 1) return { p: [edge.a[0] + ex * t, ay.v], kind: 'edge', infer: ay.from };
    }
    return { p: edge.q, kind: 'edge' };
  }
  // Không nhận điểm ảo (giao của hai đường dóng không nằm trên vật thể nào)
  return null;
}

/**
 * Sau khi dời tường `wallIndex`: các tường có đầu chạm vào giữa thân tường đó (nối chữ T, VD vách ngăn) được
 * kéo dài / rút ngắn theo hướng của chính chúng tới vị trí mới của tường, để không bị hở.
 */
function followTJunctions(before, after, wallIndex, defaultThickness = WALL_THICKNESS) {
  const oldW = before[wallIndex];
  const newW = after[wallIndex];
  const ol = Math.hypot(oldW.a - oldW.x, oldW.b - oldW.y);
  const nl = Math.hypot(newW.a - newW.x, newW.b - newW.y);
  if (ol < 1e-6 || nl < 1e-6) return after;
  const oux = (oldW.a - oldW.x) / ol;
  const ouy = (oldW.b - oldW.y) / ol;
  const nux = (newW.a - newW.x) / nl;
  const nuy = (newW.b - newW.y) / nl;
  const tol = (oldW.thickness ?? defaultThickness) / 2 + 0.01;
  const onOld = (p) => {
    const t = (p[0] - oldW.x) * oux + (p[1] - oldW.y) * ouy;
    const d = Math.abs((p[0] - oldW.x) * -ouy + (p[1] - oldW.y) * oux);
    return t > 0.01 && t < ol - 0.01 && d <= tol;
  };
  return after.map((w, i) => {
    if (i === wallIndex || w.type !== 'wall' || before[i] !== w) return w;
    const wl = Math.hypot(w.a - w.x, w.b - w.y);
    if (wl < 1e-6) return w;
    const dx = (w.a - w.x) / wl;
    const dy = (w.b - w.y) / wl;
    if (Math.abs(dx * nuy - dy * nux) < 0.2) return w;
    let next = w;
    for (const [kx, ky] of [['x', 'y'], ['a', 'b']]) {
      const p = [w[kx], w[ky]];
      if (!onOld(p)) continue;
      // Khoảng lệch của đầu tường so với trục tường cũ giữ nguyên trên tường mới
      const offOld = (p[0] - oldW.x) * -ouy + (p[1] - oldW.y) * oux;
      const hit = intersectLines(p, [dx, dy], [newW.x + -nuy * offOld, newW.y + nux * offOld], [nux, nuy]);
      if (hit) next = { ...next, [kx]: hit[0], [ky]: hit[1] };
    }
    return next;
  });
}

/**
 * Cột đánh dấu tại điểm p trên tường (chế độ "Cột" khi vẽ tường):
 * - p nằm ở chỗ giao của hai tường (góc chữ L, chữ T, chữ thập): cột phủ đúng phần giao, kích thước
 *   = chiều dày tường này × chiều dày tường kia (tường dày bằng nhau thì cột vuông);
 * - p ở đoạn tường thẳng: cột vuông cạnh = chiều dày tường, tâm tại p (không vượt khỏi hai đầu tường).
 * Trả về đối tượng { type: 'column', x, y (góc), angle, w (dọc tường), h (ngang tường) } hoặc null.
 */
export function findColumnAt(items, p, defaultThickness = WALL_THICKNESS) {
  const infos = items
    .map((wall, index) => {
      if (wall.type !== 'wall') return null;
      const dx = wall.a - wall.x;
      const dy = wall.b - wall.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return null;
      const ux = dx / len;
      const uy = dy / len;
      const [minOff, maxOff] = getWallBodyRange(wall, defaultThickness);
      const along = (p[0] - wall.x) * ux + (p[1] - wall.y) * uy;
      const off = (p[0] - wall.x) * -uy + (p[1] - wall.y) * ux;
      const outBand = off < minOff ? minOff - off : off > maxOff ? off - maxOff : 0;
      const outLen = along < 0 ? -along : along > len ? along - len : 0;
      return { wall, index, len, ux, uy, nx: -uy, ny: ux, minOff, maxOff, t: maxOff - minOff, along, off, dist: Math.hypot(outBand, outLen) };
    })
    .filter(Boolean);
  const A = infos.filter((w) => w.dist <= 0.08).sort((a, b) => a.dist - b.dist)[0];
  if (!A) return null;

  // Giao với tường không song song: khoảng s trên trục A nằm trong dải thân tường B
  let best = null;
  for (const B of infos) {
    if (B === A) continue;
    const k = A.ux * B.nx + A.uy * B.ny;
    if (Math.abs(k) < 0.3) continue;
    const off0 = (A.wall.x - B.wall.x) * B.nx + (A.wall.y - B.wall.y) * B.ny;
    const sA = (B.minOff - off0) / k;
    const sB = (B.maxOff - off0) / k;
    const s0 = Math.min(sA, sB);
    const s1 = Math.max(sA, sB);
    if (s1 < -A.t || s0 > A.len + A.t) continue;
    // Tường B phải thật sự chạm tới chỗ giao
    const mid = (s0 + s1) / 2;
    const midOffA = (A.minOff + A.maxOff) / 2;
    const qx = A.wall.x + A.ux * mid + A.nx * midOffA;
    const qy = A.wall.y + A.uy * mid + A.ny * midOffA;
    const alongB = (qx - B.wall.x) * B.ux + (qy - B.wall.y) * B.uy;
    if (alongB < -A.t || alongB > B.len + A.t) continue;
    // Điểm chọn ở gần chỗ giao (trong phạm vi chiều dày)
    const gap = A.along < s0 ? s0 - A.along : A.along > s1 ? A.along - s1 : 0;
    if (gap > Math.max(A.t, B.t) * 0.6) continue;
    if (!best || gap < best.gap) best = { gap, s0, s1 };
  }

  let s0;
  let s1;
  if (best) {
    s0 = best.s0;
    s1 = best.s1;
  } else {
    const side = Math.min(A.t, A.len);
    s0 = Math.max(0, Math.min(A.len - side, A.along - side / 2));
    s1 = s0 + side;
  }
  let o0 = A.minOff;
  let o1 = A.maxOff;
  const toA = ([px, py]) => [(px - A.wall.x) * A.ux + (py - A.wall.y) * A.uy, (px - A.wall.x) * A.nx + (py - A.wall.y) * A.ny];
  for (let pass = 0; pass < 2; pass++) {
    for (const it of items) {
      if (it.type !== 'wall_block' || it.mode === 'recess') continue;
      const r = resolveWallBlock(it, items, defaultThickness);
      if (!r) continue;
      const pts = getBumpFootprint(r, defaultThickness).map(toA);
      const bs0 = Math.min(...pts.map((q) => q[0]));
      const bs1 = Math.max(...pts.map((q) => q[0]));
      const bo0 = Math.min(...pts.map((q) => q[1]));
      const bo1 = Math.max(...pts.map((q) => q[1]));
      const eps = 0.012;
      // Chỉ gộp khối chạm / chồng lên cột ở cả hai trục (kề sát, không cách)
      if (bs1 < s0 - eps || bs0 > s1 + eps || bo1 < o0 - eps || bo0 > o1 + eps) continue;
      s0 = Math.min(s0, bs0);
      s1 = Math.max(s1, bs1);
      o0 = Math.min(o0, bo0);
      o1 = Math.max(o1, bo1);
    }
  }
  const w = s1 - s0;
  const h = o1 - o0;
  if (w < 0.01 || h < 0.01) return null;
  return {
    type: 'column',
    label: 'Cột',
    x: A.wall.x + A.ux * s0 + A.nx * o0,
    y: A.wall.y + A.uy * s0 + A.ny * o0,
    angle: (Math.atan2(A.uy, A.ux) * 180) / Math.PI,
    w,
    h,
  };
}

/** Tạo dữ liệu khối tường từ tường chủ + vị trí dọc tường / cao độ / mặt tường. */
export function makeWallBlock(host, { s0, s1, zBot, zTop, side, depth, mode }) {
  const dx = host.a - host.x;
  const dy = host.b - host.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const a = Math.min(s0, s1);
  const b = Math.max(s0, s1);
  return {
    type: 'wall_block',
    mode: mode === 'recess' ? 'recess' : 'bump',
    label: mode === 'recess' ? 'Khối lõm' : 'Khối lồi',
    x: host.x + ux * a,
    y: host.y + uy * a,
    angle: (Math.atan2(uy, ux) * 180) / Math.PI,
    w: b - a,
    zBot: Math.min(zBot, zTop),
    h: Math.abs(zTop - zBot),
    depth,
    nx: -uy * side,
    ny: ux * side,
  };
}

/**
 * Tìm dải tọa độ Y cục bộ [minV, maxV] của đoạn tường nằm dưới cửa đi (để xóa đúng thân tường
 * và vẽ khuôn cửa 2 bên khít với 2 mép tường). Trả về mặc định quanh tim nếu không nằm trên tường.
 */
export function getDoorWallBand(door, items, defaultThickness = WALL_THICKNESS) {
  const [w] = getItemSize(door);
  const rad = (door.angle * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -uy;
  const vy = ux;

  for (const item of items) {
    if (item.type !== 'wall') continue;
    const t = item.thickness ?? defaultThickness;
    const poly = getWallCorners(item.x, item.y, item.a, item.b, item.align, t);
    if (!poly) continue;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (const [cx, cy] of poly.corners) {
      const dx = cx - door.x;
      const dy = cy - door.y;
      const u = dx * ux + dy * uy;
      const v = dx * vx + dy * vy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const overlapsX = maxU >= -0.05 && minU <= w + 0.05;
    const nearY = minV <= t + 0.03 && maxV >= -(t + 0.03);
    const aligned = maxV - minV <= t + 0.05;

    if (overlapsX && nearY && aligned) {
      return [minV, maxV];
    }
  }

  return [-defaultThickness / 2, defaultThickness / 2];
}

/** Lấy kích thước [dài, rộng] thực tế của một đối tượng ký hiệu. */
export function getItemSize(item) {
  if (item.w != null && item.h != null) return [item.w, item.h];
  const [defaultW, defaultH] = SYMBOLS[item.type] || [0.4, 0.4];
  return [item.w ?? defaultW, item.h ?? defaultH];
}

/**
 * Khung bao (trục ngang / đứng) của model đặt trên mặt đứng sau khi xoay: model vẽ từ góc (x, y) rồi xoay
 * quanh góc đó theo `angle`, nên khi xoay 90° khung thật lệch khỏi (x, y, w, h). Dùng cho dim 4 hướng.
 */
export function getElevationItemBox(item) {
  const [w, h] = getItemSize(item);
  const rad = ((item.angle || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const x0 = item.x ?? 0;
  const y0 = item.y ?? 0;
  const pts = [[0, 0], [w, 0], [w, h], [0, h]].map(([u, v]) => [x0 + u * cos - v * sin, y0 + u * sin + v * cos]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * Phân tích chuỗi kích thước người dùng nhập theo chế độ vẽ và đơn vị hiện tại (`m`, `cm`, `mm`).
 * Kết quả trả về luôn được quy đổi về mét nội bộ.
 */
export function parseDrawingSize(mode, rawValue, unit = 'm') {
  const text = String(rawValue ?? '').trim().replaceAll(',', '.');

  if (mode === 'wall') {
    if (!text || /[x*×]/i.test(text) || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) {
      throw Error('Tường chỉ nhập một giá trị chiều dài.');
    }
    const length = unitToMeters(Number(text), unit);
    if (!(length > 0 && length <= 1000)) {
      throw Error('Chiều dài quy đổi phải lớn hơn 0 và tối đa 1000 m.');
    }
    return { length };
  }

  const parts = text.split(/\s*[x*×]\s*/i);
  if (parts.length !== 2 || parts.some((p) => !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(p))) {
    throw Error('Nhập kích thước dạng Dài x Rộng.');
  }

  const w = unitToMeters(Number(parts[0]), unit);
  const h = unitToMeters(Number(parts[1]), unit);
  if (!(w > 0 && w <= 1000 && h > 0 && h <= 1000)) {
    throw Error('Dài và rộng quy đổi phải lớn hơn 0 và tối đa 1000 m.');
  }
  return { w, h };
}

/** Phân tích kích thước an toàn để hiển thị bản xem trước (không ném lỗi khi đang gõ). */
export function getPreviewSize(mode, rawValue, unit = 'm') {
  try {
    return parseDrawingSize(mode, rawValue, unit);
  } catch {
    if (SYMBOLS[mode]) {
      const [w, h] = SYMBOLS[mode];
      return { w, h };
    }
    return null;
  }
}

function closestPointOnSegment(point, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return [a[0], a[1]];
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lenSq));
  return [a[0] + t * dx, a[1] + t * dy];
}

/**
 * Tìm điểm bắt dính gần nhất trong bán kính ~12 px:
 * - Ưu tiên 4 góc của mỗi tường và điểm neo các model.
 * - Bắt dính lên cả 4 cạnh xung quanh thân tường (mép ngoài, mép trong, 2 đầu) để đặt model khít tường.
 */
export function findObjectSnapPoint(items, point, scale, defaultThickness = WALL_THICKNESS,
  miteredWalls = getMiteredWalls(items, defaultThickness)) {
  const maxDist = 12 / scale;
  let bestVertex = null;
  let bestVertexDist = maxDist;
  let bestEdge = null;
  let bestEdgeDist = maxDist;

  const checkVertex = (pt) => {
    const dist = Math.hypot(pt[0] - point[0], pt[1] - point[1]);
    if (dist <= bestVertexDist) {
      bestVertexDist = dist;
      bestVertex = [pt[0], pt[1]];
    }
  };

  // 1. Bắt điểm theo tất cả các góc tường tự hoàn thiện (góc vát nối + mép tường)
  for (const w of miteredWalls) {
    for (const corner of w.corners) checkVertex(corner);
    // Trung điểm của 2 bề mặt tường (không bắt vào tim tường)
    checkVertex([(w.corners[0][0] + w.corners[1][0]) / 2, (w.corners[0][1] + w.corners[1][1]) / 2]);
    checkVertex([(w.corners[2][0] + w.corners[3][0]) / 2, (w.corners[2][1] + w.corners[3][1]) / 2]);
    for (let i = 0; i < 4; i++) {
      const edgePt = closestPointOnSegment(point, w.corners[i], w.corners[(i + 1) % 4]);
      const dist = Math.hypot(edgePt[0] - point[0], edgePt[1] - point[1]);
      if (dist <= bestEdgeDist) {
        bestEdgeDist = dist;
        bestEdge = edgePt;
      }
    }
  }

  for (const item of items) {
    if (item.type === 'wall') {
      checkVertex([item.x, item.y]);
      checkVertex([item.a, item.b]);
      const poly = getWallCorners(
        item.x,
        item.y,
        item.a,
        item.b,
        item.align,
        item.thickness ?? defaultThickness
      );
      if (poly) {
        for (const corner of poly.corners) checkVertex(corner);
      }
    } else {
      // 2. Bắt điểm theo 4 điểm góc + tâm của model
      const [w, h] = getItemSize(item);
      const top = item.type === 'window' || item.type === 'opening' ? -h / 2 : 0;
      const rad = ((item.angle || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const localPts = [
        [0, top],
        [w, top],
        [w, top + h],
        [0, top + h],
        [w / 2, top + h / 2],
      ];
      const worldCorners = localPts.slice(0, 4).map(([u, v]) => [
        item.x + u * cos - v * sin,
        item.y + u * sin + v * cos,
      ]);
      for (const [u, v] of localPts) {
        checkVertex([item.x + u * cos - v * sin, item.y + u * sin + v * cos]);
      }
      // Bắt điểm lên 4 cạnh khung của model khác
      for (let i = 0; i < 4; i++) {
        const edgePt = closestPointOnSegment(point, worldCorners[i], worldCorners[(i + 1) % 4]);
        const dist = Math.hypot(edgePt[0] - point[0], edgePt[1] - point[1]);
        if (dist <= bestEdgeDist) {
          bestEdgeDist = dist;
          bestEdge = edgePt;
        }
      }
    }
  }

  return bestVertex || bestEdge;
}

/** Kiểm tra model có hỗ trợ 2 cặp điểm scale 2D kiểu SketchUp (không tính tường, cửa, cột, dim). */
export function isScalableFurniture(item) {
  return Boolean(
    item &&
      !['wall', 'door', 'window', 'opening', 'column', 'dimension', 'wall_block', 'wall_item'].includes(item.type)
  );
}

/** Trả về 4 điểm tay nắm scale (2 cặp: Dài và Rộng) nằm ở trung điểm 4 cạnh của model. */
export function getModelScaleHandles(item) {
  if (!isScalableFurniture(item)) return [];
  const [w, h] = getItemSize(item);
  const rad = ((item.angle || 0) * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -Math.sin(rad);
  const vy = Math.cos(rad);
  return [
    { key: 'left', axis: 'w', x: item.x + vx * (h / 2), y: item.y + vy * (h / 2) },
    { key: 'right', axis: 'w', x: item.x + ux * w + vx * (h / 2), y: item.y + uy * w + vy * (h / 2) },
    { key: 'top', axis: 'h', x: item.x + ux * (w / 2), y: item.y + uy * (w / 2) },
    { key: 'bottom', axis: 'h', x: item.x + ux * (w / 2) + vx * h, y: item.y + uy * (w / 2) + vy * h },
  ];
}

/** Tìm điểm bắt dính gần nhất trên tường hoặc khung model khác (bỏ qua chính model đang kéo/scale). */
export function findModelSnapTarget(items, excludeIndex, point, scale, defaultThickness = WALL_THICKNESS) {
  const others = items.filter((_, i) => i !== excludeIndex);
  return findObjectSnapPoint(others, point, scale, defaultThickness);
}

/** Bắt dính 4 góc và 4 trung điểm cạnh của model đang di chuyển vào tường / khung model khác. */
export function snapMovedModelToObjects(item, items, excludeIndex, scale, defaultThickness = WALL_THICKNESS) {
  const [w, h] = getItemSize(item);
  const rad = ((item.angle || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const testLocal = [
    [0, 0], [w, 0], [w, h], [0, h],
    [w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2],
  ];
  const others = items.filter((_, i) => i !== excludeIndex);
  let bestDist = Infinity;
  let bestDx = 0;
  let bestDy = 0;
  let bestSnapPt = null;
  for (const [lu, lv] of testLocal) {
    const wx = item.x + lu * cos - lv * sin;
    const wy = item.y + lu * sin + lv * cos;
    const snap = findObjectSnapPoint(others, [wx, wy], scale, defaultThickness);
    if (!snap) continue;
    const d = Math.hypot(snap[0] - wx, snap[1] - wy);
    if (d < bestDist) {
      bestDist = d;
      bestDx = snap[0] - wx;
      bestDy = snap[1] - wy;
      bestSnapPt = snap;
    }
  }
  if (!bestSnapPt) return { item, snapPt: null };
  return {
    item: { ...item, x: item.x + bestDx, y: item.y + bestDy },
    snapPt: bestSnapPt,
  };
}

/** Bắt góc hoặc đầu tường khi kéo, giữ phương dịch vuông góc với trục tường. */
export function snapWallTranslation(items, index, dx, dy, scale, thickness = WALL_THICKNESS) {
  const wall = items[index];
  const length = Math.hypot(wall.a - wall.x, wall.b - wall.y);
  if (length < 1e-6) return { dx, dy, guides: [] };
  const ux = (wall.a - wall.x) / length;
  const uy = (wall.b - wall.y) / length;
  const offset = -uy * dx + ux * dy;
  if (Math.abs(offset) < 0.0005) return { dx, dy, guides: [] };
  const anchors = [
    [wall.x, wall.y], [wall.a, wall.b],
    ...getWallCorners(wall.x, wall.y, wall.a, wall.b, wall.align, wall.thickness ?? thickness).corners,
  ];
  const others = items.filter((_, i) => i !== index);
  const targetWalls = getMiteredWalls(others, thickness);
  let best = offset;
  let bestDistance = 12 / scale;
  const candidates = [];

  for (const [x, y] of anchors) {
    const consider = (tx, ty) => {
      const candidate = -uy * (tx - x) + ux * (ty - y);
      const distance = Math.abs(candidate - offset);
      if (distance > bestDistance) return;
      candidates.push({ x, y, tx, ty, candidate, distance });
      if (distance < Math.abs(best - offset) || bestDistance === 12 / scale) {
        best = candidate;
        bestDistance = distance;
      }
    };
    const point = findObjectSnapPoint(others, [x - uy * offset, y + ux * offset], scale, thickness, targetWalls);
    if (point && Math.abs(ux * (point[0] - x) + uy * (point[1] - y)) <= 0.001) consider(...point);

    for (const { corners } of targetWalls) {
      for (let i = 0; i < corners.length; i++) {
        const [ax, ay] = corners[i];
        const [bx, by] = corners[(i + 1) % corners.length];
        consider(ax, ay);
        const span = ux * (bx - ax) + uy * (by - ay);
        if (Math.abs(span) < 1e-9) continue;
        const t = (ux * (x - ax) + uy * (y - ay)) / span;
        if (t >= 0 && t <= 1) consider(ax + t * (bx - ax), ay + t * (by - ay));
      }
    }
  }

  const guides = [];
  if (candidates.length && Math.abs(best - offset) < 12 / scale) {
    const seen = new Set();
    for (const c of candidates) {
      if (Math.abs(c.candidate - best) > 0.002) continue;
      const fx = c.x - uy * best;
      const fy = c.y + ux * best;
      const key = `${Math.round(fx * 50)}:${Math.round(fy * 50)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      guides.push([[fx, fy], [c.tx, c.ty]]);
      if (guides.length >= 4) break;
    }
  }
  return { dx: -uy * best, dy: ux * best, guides };
}

/** Làm tròn tọa độ theo bước lưới khi chế độ bắt điểm bật. */
export function snapPoint(point, enabled, step = VIEWPORT_CONFIG.snapStep) {
  if (!enabled) return point;
  const s = Math.max(0.005, step || VIEWPORT_CONFIG.snapStep);
  return point.map((value) => Math.round(value / s) * s);
}

/** Tính vector hướng đơn vị từ `start` tới `target`, hoặc trả về null nếu trùng điểm. */
export function getDirectionVector(start, target) {
  if (!start || !target) return null;
  const dx = target[0] - start[0];
  const dy = target[1] - start[1];
  const len = Math.hypot(dx, dy);
  return len < 0.001 ? null : [dx / len, dy / len];
}

/** Đổi vector hướng [dx, dy] sang góc xoay độ [0, 360). */
export function directionToAngle(dir) {
  if (!dir) return 0;
  const deg = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

/** Chiếu điểm `point` lên tia xuất phát từ `start` theo hướng đơn vị `dir`. */
export function projectPointOnRay(start, point, dir) {
  const dx = point[0] - start[0];
  const dy = point[1] - start[1];
  const proj = Math.max(0, dx * dir[0] + dy * dir[1]);
  return [start[0] + dir[0] * proj, start[1] + dir[1] * proj];
}

/** Tính hình chữ nhật bao quanh toàn bộ bản vẽ: [minX, minY, maxX, maxY]. */
export function getPlanBounds(items, defaultThickness = WALL_THICKNESS) {
  const points = items.flatMap((item) => {
    if (item.type === 'wall_item' || item.type === 'wall_block' || item.type === 'dimension') return [];
    if (item.type === 'wall') {
      const wall = getWallCorners(
        item.x,
        item.y,
        item.a,
        item.b,
        item.align,
        item.thickness ?? defaultThickness
      );
      return wall ? wall.corners : [[item.x, item.y], [item.a, item.b]];
    }

    const [w, h] = getItemSize(item);
    const rad = (item.angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const top = item.type === 'window' ? -h / 2 : 0;

    return [
      [0, top],
      [w, top],
      [0, top + h],
      [w, top + h],
    ].map(([u, v]) => [
      item.x + u * cos - v * sin,
      item.y + u * sin + v * cos,
    ]);
  });

  if (!points.length) return [0, 0, 8, 6];

  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Khoảng cách ngắn nhất từ điểm (px, py) tới đoạn thẳng (x1, y1)-(x2, y2). */
function pointToSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Khoảng cách ngắn nhất giữa 2 đoạn thẳng (x1,y1)-(x2,y2) và (x3,y3)-(x4,y4). */
function segmentToSegmentDist(x1, y1, x2, y2, x3, y3, x4, y4) {
  // Kiểm tra giao nhau trước
  const cross = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d1 = cross(x3, y3, x4, y4, x1, y1);
  const d2 = cross(x3, y3, x4, y4, x2, y2);
  const d3 = cross(x1, y1, x2, y2, x3, y3);
  const d4 = cross(x1, y1, x2, y2, x4, y4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return 0;
  }
  return Math.min(
    pointToSegDist(x1, y1, x3, y3, x4, y4),
    pointToSegDist(x2, y2, x3, y3, x4, y4),
    pointToSegDist(x3, y3, x1, y1, x2, y2),
    pointToSegDist(x4, y4, x1, y1, x2, y2)
  );
}

/**
 * Từ một đoạn tường đang chọn (`wallIndex`), tìm toàn bộ cụm tường nối liền với nó cùng tất cả
 * các model / cửa / nội thất / khối tường / dim liên quan, sau đó nhân bản và dán xuống dưới
 * một khoảng bằng (tổng chiều cao cụm + `gapMeters`, mặc định 1.0m = 1000mm).
 */
export function duplicateWallClusterDownward(
  items,
  wallIndex,
  gapMeters = 1.0,
  defaultThickness = WALL_THICKNESS
) {
  if (!Array.isArray(items) || wallIndex < 0 || items[wallIndex]?.type !== 'wall') return null;

  // 1. BFS tìm toàn bộ cụm tường nối liền nhau (góc L, chữ T, giao cắt)
  const wallIndices = new Set([wallIndex]);
  const queue = [wallIndex];
  while (queue.length) {
    const curIdx = queue.shift();
    const w1 = items[curIdx];
    const t1 = w1.thickness ?? defaultThickness;
    for (let i = 0; i < items.length; i++) {
      if (wallIndices.has(i) || items[i]?.type !== 'wall') continue;
      const w2 = items[i];
      const t2 = w2.thickness ?? defaultThickness;
      const tol = Math.max(t1, t2) + 0.12;
      if (segmentToSegmentDist(w1.x, w1.y, w1.a, w1.b, w2.x, w2.y, w2.a, w2.b) <= tol) {
        wallIndices.add(i);
        queue.push(i);
      }
    }
  }

  // 2. Khung bao của cụm tường
  const wallItems = [...wallIndices].map((i) => items[i]);
  const [wMinX, wMinY, wMaxX, wMaxY] = getPlanBounds(wallItems, defaultThickness);

  // 3. Gom toàn bộ đối tượng liên quan (cửa, nội thất, cầu thang, cột, khối tường, wall_item, dim)
  const selectedIndices = new Set(wallIndices);
  const padItem = 0.25;
  const padDim = 0.5;

  for (let i = 0; i < items.length; i++) {
    if (selectedIndices.has(i)) continue;
    const item = items[i];
    if (!item) continue;

    if (item.type === 'wall_item') {
      if (wallIndices.has(item.wallIndex)) selectedIndices.add(i);
      continue;
    }

    if (item.type === 'wall_block') {
      const inBox =
        item.x >= wMinX - 0.35 &&
        item.x <= wMaxX + 0.35 &&
        item.y >= wMinY - 0.35 &&
        item.y <= wMaxY + 0.35;
      if (inBox) selectedIndices.add(i);
      continue;
    }

    if (item.type === 'dimension') {
      const inBox =
        item.x1 >= wMinX - padDim &&
        item.x1 <= wMaxX + padDim &&
        item.y1 >= wMinY - padDim &&
        item.y1 <= wMaxY + padDim &&
        item.x2 >= wMinX - padDim &&
        item.x2 <= wMaxX + padDim &&
        item.y2 >= wMinY - padDim &&
        item.y2 <= wMaxY + padDim;
      if (inBox) selectedIndices.add(i);
      continue;
    }

    if (item.type === 'wall') continue;

    // Cửa, cột, cầu thang, nội thất, xây dựng, model tuỳ chỉnh
    const [iMinX, iMinY, iMaxX, iMaxY] = getPlanBounds([item], defaultThickness);
    const overlapsCluster =
      iMaxX >= wMinX - padItem &&
      iMinX <= wMaxX + padItem &&
      iMaxY >= wMinY - padItem &&
      iMinY <= wMaxY + padItem;
    if (overlapsCluster) selectedIndices.add(i);
  }

  // 4. Tính kích thước tổng chiều cao (trục Y) của cả cụm model
  const sortedIndices = [...selectedIndices].sort((a, b) => a - b);
  const clusterItems = sortedIndices.map((i) => items[i]);
  const [, totalMinY, , totalMaxY] = getPlanBounds(clusterItems, defaultThickness);
  const totalHeight = Math.max(0, totalMaxY - totalMinY);
  const offsetY = totalHeight + gapMeters;

  // 5. Nhân bản và dịch toàn bộ xuống dưới theo trục +Y
  const indexMap = new Map();
  sortedIndices.forEach((oldIdx, pos) => {
    indexMap.set(oldIdx, items.length + pos);
  });

  const cloned = sortedIndices.map((oldIdx) => {
    const copy = structuredClone(items[oldIdx]);
    if (copy.type === 'wall') {
      copy.y += offsetY;
      copy.b += offsetY;
    } else if (copy.type === 'dimension') {
      copy.y1 += offsetY;
      copy.y2 += offsetY;
    } else if (copy.type === 'wall_item') {
      if (indexMap.has(copy.wallIndex)) copy.wallIndex = indexMap.get(copy.wallIndex);
    } else {
      copy.y += offsetY;
    }
    return copy;
  });

  return {
    items: [...items, ...cloned],
    copiedCount: cloned.length,
    wallCount: wallIndices.size,
    totalHeight,
    offsetY,
    newSelectedIndex: indexMap.get(wallIndex),
  };
}

/** Kiểm tra điểm (px, py) có chạm vào một đối tượng với sai số pad hay không. */
function hitTestItem(item, px, py, pad) {
  const dx = px - item.x;
  const dy = py - item.y;

  if (item.type === 'wall') {
    const a = item.a - item.x;
    const b = item.b - item.y;
    const lenSq = a * a + b * b;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (dx * a + dy * b) / lenSq));
    const wallPad = pad + WALL_THICKNESS;
    return Math.hypot(dx - a * t, dy - b * t) < wallPad;
  }

  const rad = (item.angle * Math.PI) / 180;
  const u = dx * Math.cos(rad) + dy * Math.sin(rad);
  const v = -dx * Math.sin(rad) + dy * Math.cos(rad);
  const [w, h] = getItemSize(item);
  const top = item.type === 'window' ? -h / 2 : 0;

  return u >= -pad && v >= top - pad && u <= w + pad && v <= top + h + pad;
}

/** Tìm chỉ số của đối tượng trên cùng tại tọa độ (px, py), trả về -1 nếu không trúng. */
export function findSelectedIndex(items, px, py, scale, activeWallIndex = -1) {
  const pad = 10 / scale;
  if (activeWallIndex >= 0) {
    return items.findLastIndex(
      (item) =>
        item.type === 'wall_item' &&
        item.wallIndex === activeWallIndex &&
        hitTestItem(item, px, py, pad)
    );
  }
  return items.findLastIndex(
    (item) => item.type !== 'wall_item' && item.type !== 'wall_block' && item.type !== 'dimension' && hitTestItem(item, px, py, pad)
  );
}

/** Bước góc xoay (độ) cho phép theo từng loại đối tượng: tường = 0, cửa đi = 180, còn lại = 90. */
export function getRotateStep(type) {
  if (type === 'wall' || type === 'window' || type === 'opening') return 0;
  if (type === 'door') return 180;
  return 90;
}

/** Tính 5 điểm xoay (4 góc và 1 tâm) của đối tượng ký hiệu trong tọa độ thế giới. */
export function getSymbolRotatePivots(item) {
  if (!item || item.type === 'wall' || (!SYMBOLS[item.type] && item.type !== 'construction' && item.type !== 'wall_item' && !String(item.type).startsWith('custom:'))) return [];
  const [w, h] = getItemSize(item);
  const top = item.type === 'window' ? -h / 2 : 0;
  const rad = (item.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const localPivots = [
    [0, top],
    [w, top],
    [w, top + h],
    [0, top + h],
    [w / 2, top + h / 2],
  ];

  return localPivots.map(([u, v]) => [
    item.x + u * cos - v * sin,
    item.y + u * sin + v * cos,
  ]);
}

/** Xoay đối tượng ký hiệu quanh điểm neo `pivot` một góc `deltaDeg` độ. */
export function rotateItemAroundPivot(item, pivot, deltaDeg) {
  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = item.x - pivot[0];
  const dy = item.y - pivot[1];

  return {
    ...item,
    x: pivot[0] + dx * cos - dy * sin,
    y: pivot[1] + dx * sin + dy * cos,
    angle: (((item.angle + deltaDeg) % 360) + 360) % 360,
  };
}

function getPolygonAxes(corners) {
  const axes = [];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const len = Math.hypot(ex, ey);
    if (len > 1e-8) {
      axes.push([-ey / len, ex / len]);
    }
  }
  return axes;
}

function projectPolygon(corners, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, y] of corners) {
    const p = x * axis[0] + y * axis[1];
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

function sweepPolygons(movingCorners, targetCorners, ux, uy) {
  const axes = [...getPolygonAxes(movingCorners), ...getPolygonAxes(targetCorners)];
  let maxEnter = -Infinity;
  let minExit = Infinity;

  for (const axis of axes) {
    const [mMin, mMax] = projectPolygon(movingCorners, axis);
    const [tMin, tMax] = projectPolygon(targetCorners, axis);
    const v = ux * axis[0] + uy * axis[1];

    if (Math.abs(v) < 1e-9) {
      if (mMax <= tMin + 1e-6 || tMax <= mMin + 1e-6) {
        return null;
      }
      continue;
    }

    const t0 = (tMin - mMax) / v;
    const t1 = (tMax - mMin) / v;
    const enter = Math.min(t0, t1);
    const exit = Math.max(t0, t1);

    if (enter > maxEnter) maxEnter = enter;
    if (exit < minExit) minExit = exit;
    if (maxEnter > minExit) return null;
  }

  return { enter: maxEnter, exit: minExit };
}

/**
 * Giới hạn vector dịch chuyển (dx, dy) của model để không nằm đè vào các bức tường;
 * - Nếu bật `snapRadius > 0`, tự bắt dính sát mép tường khi lại gần.
 * - Nếu bật `allowCross = true` và người dùng kéo quá hẳn sang mặt bên kia của tường (`dist >= hit.exit`),
 *   cho phép model đi qua tường sang phía bên kia (từ trong ra ngoài hoặc từ ngoài vào trong).
 */
export function clampMoveAgainstWalls(
  item,
  dx,
  dy,
  items,
  defaultThickness = WALL_THICKNESS,
  snapRadius = 0,
  allowCross = false
) {
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-7) return { dx: 0, dy: 0, clamped: false, snapped: false };

  // Chỉ giới hạn các model nội thất / cầu thang (tường, cửa đi, cửa sổ được phép nằm trên tường)
  if (item.type === 'wall' || item.type === 'door' || item.type === 'window') {
    return { dx, dy, clamped: false, snapped: false };
  }

  const movingCorners = getSymbolRotatePivots(item).slice(0, 4);
  if (movingCorners.length !== 4) return { dx, dy, clamped: false, snapped: false };

  const ux = dx / dist;
  const uy = dy / dist;

  const miteredWalls = getMiteredWalls(items, defaultThickness);
  const hits = [];
  for (const wall of miteredWalls) {
    const hit = sweepPolygons(movingCorners, wall.corners, ux, uy);
    if (!hit) continue;
    if (hit.enter >= -1e-4 && hit.exit > 1e-5) {
      hits.push({ enter: Math.max(0, hit.enter), exit: hit.exit });
    }
  }

  let maxAllowed = dist;
  let clamped = false;
  let snapTarget = null;

  for (const hit of hits) {
    if (allowCross && dist >= hit.exit - 1e-5) {
      // Kéo quá hẳn sang mặt bên kia của tường: cho phép đi qua, bắt dính nếu vừa qua sát mép
      if (
        snapRadius > 0 &&
        dist <= hit.exit + snapRadius &&
        (snapTarget === null || hit.exit > snapTarget)
      ) {
        snapTarget = hit.exit;
      }
      continue;
    }

    if (hit.enter < maxAllowed) {
      maxAllowed = hit.enter;
      clamped = true;
    } else if (
      snapRadius > 0 &&
      hit.enter >= dist &&
      hit.enter <= dist + snapRadius &&
      (snapTarget === null || hit.enter < snapTarget)
    ) {
      snapTarget = hit.enter;
    }
  }

  // Đảm bảo điểm dừng cuối không bị kẹt bên trong bất kỳ tường nào đã cho phép đi qua trước đó
  if (clamped) {
    for (const hit of hits) {
      if (maxAllowed > hit.enter + 1e-5 && maxAllowed < hit.exit - 1e-5) {
        maxAllowed = hit.enter;
      }
    }
  }

  if (!clamped && snapTarget !== null) {
    return { dx: ux * snapTarget, dy: uy * snapTarget, clamped: false, snapped: true };
  }

  return { dx: ux * maxAllowed, dy: uy * maxAllowed, clamped, snapped: false };
}

function isPointInsideWalls(px, py, walls) {
  let inside = false;
  for (const w of walls) {
    const y1 = w.y;
    const y2 = w.b;
    if ((y1 > py) === (y2 > py)) continue;
    const xIntersect = w.x + ((py - y1) * (w.a - w.x)) / (y2 - y1);
    if (px < xIntersect) inside = !inside;
  }
  return inside;
}

/**
 * Xác định hướng đặt đường dim ưu tiên quay ra ngoài công trình (+1 theo normal hoặc -1),
 * bất kể tường được vẽ ở chế độ Ngoài (Ng) hay Trong (Tr).
 */
export function getOutwardWallSign(wallItem, items) {
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return 1;

  const nx = -dy / len;
  const ny = dx / len;
  const mx = (wallItem.x + wallItem.a) / 2;
  const my = (wallItem.y + wallItem.b) / 2;

  const walls = items.filter((it) => it.type === 'wall');
  const probeDist = 0.35;
  const inPlus = isPointInsideWalls(mx + nx * probeDist, my + ny * probeDist, walls);
  const inMinus = isPointInsideWalls(mx - nx * probeDist, my - ny * probeDist, walls);

  if (!inPlus && inMinus) return 1;
  if (inPlus && !inMinus) return -1;

  // Tường ngăn bên trong hoặc nét hở: hướng ra xa tâm tổng thể của các tường
  let cx = 0;
  let cy = 0;
  for (const w of walls) {
    cx += (w.x + w.a) / 2;
    cy += (w.y + w.b) / 2;
  }
  if (walls.length) {
    cx /= walls.length;
    cy /= walls.length;
  }
  return (mx - cx) * nx + (my - cy) * ny >= 0 ? 1 : -1;
}

/**
 * Hút sát model vào mép tường gần nhất (theo X hoặc Y) trong bán kính `snapRadius`
 * mà không gây chồng lấn vào bất kỳ bức tường nào.
 */
export function snapItemToWallFaces(item, items, defaultThickness = WALL_THICKNESS, snapRadius = 0.15) {
  if (item.type === 'wall' || item.type === 'door' || item.type === 'window') return item;
  const miteredWalls = getMiteredWalls(items, defaultThickness);
  const corners = getSymbolRotatePivots(item).slice(0, 4);
  if (corners.length !== 4) return item;

  let mMinX = Infinity, mMaxX = -Infinity, mMinY = Infinity, mMaxY = -Infinity;
  for (const [cx, cy] of corners) {
    if (cx < mMinX) mMinX = cx;
    if (cx > mMaxX) mMaxX = cx;
    if (cy < mMinY) mMinY = cy;
    if (cy > mMaxY) mMaxY = cy;
  }

  let bestDx = 0;
  let bestDxDist = snapRadius;
  let bestDy = 0;
  let bestDyDist = snapRadius;

  for (const w of miteredWalls) {
    let wMinX = Infinity, wMaxX = -Infinity, wMinY = Infinity, wMaxY = -Infinity;
    for (const [cx, cy] of w.corners) {
      if (cx < wMinX) wMinX = cx;
      if (cx > wMaxX) wMaxX = cx;
      if (cy < wMinY) wMinY = cy;
      if (cy > wMaxY) wMaxY = cy;
    }

    // Nếu chiếu Y chồng lấn -> xét bắt dính theo trục X
    if (mMaxY > wMinY + 0.01 && mMinY < wMaxY - 0.01) {
      for (const delta of [wMinX - mMaxX, wMaxX - mMinX]) {
        if (Math.abs(delta) > 1e-5 && Math.abs(delta) < bestDxDist) {
          bestDxDist = Math.abs(delta);
          bestDx = delta;
        }
      }
    }

    // Nếu chiếu X chồng lấn -> xét bắt dính theo trục Y
    if (mMaxX > wMinX + 0.01 && mMinX < wMaxX - 0.01) {
      for (const delta of [wMinY - mMaxY, wMaxY - mMinY]) {
        if (Math.abs(delta) > 1e-5 && Math.abs(delta) < bestDyDist) {
          bestDyDist = Math.abs(delta);
          bestDy = delta;
        }
      }
    }
  }

  if (bestDx === 0 && bestDy === 0) return item;

  let candidate = { ...item };
  if (bestDx !== 0) {
    const checkX = clampMoveAgainstWalls(candidate, bestDx, 0, items, defaultThickness, 0, false);
    if (!checkX.clamped) candidate.x += bestDx;
  }
  if (bestDy !== 0) {
    const checkY = clampMoveAgainstWalls(candidate, 0, bestDy, items, defaultThickness, 0, false);
    if (!checkY.clamped) candidate.y += bestDy;
  }
  return candidate;
}

/**
 * Tìm khoảng cắt tỉa [trimStart, trimEnd] cho đường dim của một bức tường khi có vách tường ngăn
 * vuông góc chạm vào đầu hoặc cuối tường (để chân dim bắt đúng mép tường tương ứng).
 */
/**
 * Khoảng ghi dim tổng của tường dọc trục (tính từ điểm đầu tường). Người dùng có thể kéo chân dim tới vị trí
 * khác (chế độ Sửa dim): lưu ở `dimStart` / `dimEnd` của tường và được ưu tiên.
 */
export function getWallDimTrimRange(wallItem, items, defaultThickness = WALL_THICKNESS, side = null) {
  const [a, b] = getWallDimTrimRangeAuto(wallItem, items, defaultThickness, side);
  // Mỗi mé tường có khoảng dim riêng (`dimRange[side]`); `dimStart` / `dimEnd` (bản cũ) chỉ áp cho mé chính
  let o = side != null ? wallItem.dimRange?.[side] : null;
  if (!o && (Number.isFinite(wallItem.dimStart) || Number.isFinite(wallItem.dimEnd))) {
    const base = getOutwardWallSign(wallItem, items);
    const main = wallItem.dimFlip ? -base : base;
    if (side == null || side === main) o = { start: wallItem.dimStart, end: wallItem.dimEnd };
  }
  const s0 = Number.isFinite(o?.start) ? o.start : a;
  const s1 = Number.isFinite(o?.end) ? o.end : b;
  return s0 <= s1 ? [s0, s1] : [s1, s0];
}

function getWallDimTrimRangeAuto(wallItem, items, defaultThickness = WALL_THICKNESS, side = null) {
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return [0, 0];

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  let trimStart = 0;
  let trimEnd = len;
  const eps = 0.005;

  // Nếu có `side` (mé ngoài hoặc mé trong), lấy đúng phạm vi cạnh vát thực tế của mặt tường đó
  // (mặt ngoài bao gồm cả độ dày góc tường vuông góc, mặt trong trừ đi độ dày góc).
  if (side != null && (side === 1 || side === -1)) {
    const mw = getMiteredWalls(items, defaultThickness).find((w) => w.item === wallItem);
    if (mw) {
      const [minOff, maxOff] = getWallOffsetBounds(wallItem, defaultThickness);
      const mid = (minOff + maxOff) / 2;
      const along = (p) => (p[0] - wallItem.x) * ux + (p[1] - wallItem.y) * uy;
      for (const [a, b] of [[mw.corners[0], mw.corners[1]], [mw.corners[3], mw.corners[2]]]) {
        const offA = (a[0] - wallItem.x) * nx + (a[1] - wallItem.y) * ny;
        if (Math.sign(offA - mid) === side) {
          trimStart = Math.min(along(a), along(b));
          trimEnd = Math.max(along(a), along(b));
          break;
        }
      }
    }
  }

  for (const other of items) {
    if (other === wallItem || other.type !== 'wall') continue;
    const odx = other.a - other.x;
    const ody = other.b - other.y;
    const olen = Math.hypot(odx, ody);
    if (olen < 1e-6) continue;

    // Chỉ xét tường gần vuông góc (tường ngăn / tường giao góc)
    const dot = Math.abs((ux * odx + uy * ody) / olen);
    if (dot > 0.25) continue;

    const poly = getWallCorners(
      other.x,
      other.y,
      other.a,
      other.b,
      other.align,
      other.thickness ?? defaultThickness
    );
    if (!poly) continue;

    // Chiếu 4 góc của tường `other` lên trục u và pháp tuyến n của `wallItem`
    let minU = Infinity;
    let maxU = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    let touchesStart = false;
    let touchesEnd = false;

    for (const [cx, cy] of poly.corners) {
      const u = (cx - wallItem.x) * ux + (cy - wallItem.y) * uy;
      const n = (cx - wallItem.x) * nx + (cy - wallItem.y) * ny;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (n < minN) minN = n;
      if (n > maxN) maxN = n;
    }

    // Kiểm tra xem `other` có thực sự giao với đầu `start` hoặc `end` của `wallItem` không
    const startDist = Math.min(
      Math.hypot(other.x - wallItem.x, other.y - wallItem.y),
      Math.hypot(other.a - wallItem.x, other.b - wallItem.y)
    );
    const endDist = Math.min(
      Math.hypot(other.x - wallItem.a, other.y - wallItem.b),
      Math.hypot(other.a - wallItem.a, other.b - wallItem.b)
    );

    if (startDist <= eps) touchesStart = true;
    if (endDist <= eps) touchesEnd = true;

    // Giao chữ T: đầu tường nằm trên bề mặt hoặc bên trong thân tường `other`
    let isTJunctionStart = false;
    let isTJunctionEnd = false;
    if (!touchesStart || !touchesEnd) {
      const owu = [odx / olen, ody / olen];
      const own = [-owu[1], owu[0]];
      const [oMinOff, oMaxOff] = getWallOffsetBounds(other, defaultThickness);
      const isPointOnOther = (px, py) => {
        const ou = (px - other.x) * owu[0] + (py - other.y) * owu[1];
        const on = (px - other.x) * own[0] + (py - other.y) * own[1];
        return ou >= -eps && ou <= olen + eps && on >= oMinOff - eps && on <= oMaxOff + eps;
      };
      if (!touchesStart && isPointOnOther(wallItem.x, wallItem.y)) {
        touchesStart = true;
        isTJunctionStart = true;
      }
      if (!touchesEnd && isPointOnOther(wallItem.a, wallItem.b)) {
        touchesEnd = true;
        isTJunctionEnd = true;
      }
    }

    // Nếu đã có góc vát theo `side`, không cắt lại phần góc L (chỉ cắt nếu là giao T hoặc tường vách thò ra phía `side`)
    const [wMinOff, wMaxOff] = getWallOffsetBounds(wallItem, defaultThickness);
    const faceOff = side === 1 ? wMaxOff : side === -1 ? wMinOff : null;
    const protrudesOnSide =
      faceOff == null ||
      (side === 1 ? maxN > faceOff + 0.02 : minN < faceOff - 0.02);

    if (touchesStart && (isTJunctionStart || protrudesOnSide) && minU <= eps && maxU > trimStart && maxU < len * 0.45) {
      trimStart = maxU;
    }
    if (touchesEnd && (isTJunctionEnd || protrudesOnSide) && maxU >= len - eps && minU < trimEnd && minU > len * 0.55) {
      trimEnd = minU;
    }
  }

  return trimEnd > trimStart + 0.01 ? [trimStart, trimEnd] : [0, len];
}

/**
 * Kiểm tra xem cửa đi/cửa sổ có đang gắn trên đoạn tường `wallItem` hay không.
 */
function isOpeningOnWall(item, wallItem, defaultThickness = WALL_THICKNESS) {
  if (item.type !== 'door' && item.type !== 'window' && item.type !== 'opening') return false;
  const dx = wallItem.a - wallItem.x;
  const dy = wallItem.b - wallItem.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return false;

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const t = wallItem.thickness ?? defaultThickness;

  let minOff = -t / 2;
  let maxOff = t / 2;
  if (wallItem.align === 'outer') {
    minOff = -t;
    maxOff = 0;
  } else if (wallItem.align === 'inner') {
    minOff = 0;
    maxOff = t;
  }

  const [w] = getItemSize(item);
  const rad = (item.angle * Math.PI) / 180;
  const ox = Math.cos(rad);
  const oy = Math.sin(rad);
  if (Math.abs(ux * ox + uy * oy) < 0.9) return false;

  const n1 = (item.x - wallItem.x) * nx + (item.y - wallItem.y) * ny;
  if (n1 < minOff - 0.08 || n1 > maxOff + 0.08) return false;

  const t1 = (item.x - wallItem.x) * ux + (item.y - wallItem.y) * uy;
  const t2 = (item.x + w * ox - wallItem.x) * ux + (item.y + w * oy - wallItem.y) * uy;
  const start = Math.max(0, Math.min(t1, t2));
  const end = Math.min(len, Math.max(t1, t2));
  return end - start > 0.05;
}

/**
 * Tìm tường gần nhất với điểm (px, py) và trả về thông số hình học của tường đó.
 */
function findNearestWallInfo(point, items, defaultThickness = WALL_THICKNESS) {
  let best = null;
  let bestDist = Infinity;

  for (const wall of items) {
    if (wall.type !== 'wall') continue;
    const dx = wall.a - wall.x;
    const dy = wall.b - wall.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;

    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const t = wall.thickness ?? defaultThickness;

    const rawU = (point[0] - wall.x) * ux + (point[1] - wall.y) * uy;
    const clampedU = Math.max(0, Math.min(len, rawU));
    const projPt = [wall.x + ux * clampedU, wall.y + uy * clampedU];
    const dist = Math.hypot(point[0] - projPt[0], point[1] - projPt[1]);

    if (dist < bestDist) {
      bestDist = dist;
      let centerOffset = 0;
      if (wall.align === 'outer') centerOffset = -t / 2;
      else if (wall.align === 'inner') centerOffset = t / 2;

      best = {
        wall,
        len,
        ux,
        uy,
        nx,
        ny,
        thickness: t,
        centerOffset,
        rawU,
        dist,
        wallAngle: directionToAngle([ux, uy]),
      };
    }
  }

  return best;
}

/**
 * Xác định cửa đi đang mở vào trong (`inward`) hay mở ra ngoài (`outward`) trên tường gần nhất.
 */
export function getDoorSwingMode(door, items, defaultThickness = WALL_THICKNESS) {
  const info = findNearestWallInfo([door.x, door.y], items, defaultThickness);
  if (!info) return 'inward';

  const rad = (door.angle * Math.PI) / 180;
  const doorNormalX = -Math.sin(rad);
  const doorNormalY = Math.cos(rad);
  const dot = doorNormalX * info.nx + doorNormalY * info.ny;
  const outSign = getOutwardWallSign(info.wall, items);

  return dot * outSign >= 0 ? 'outward' : 'inward';
}

/**
 * Gắn/di chuyển cửa sổ bám khít lên tường gần nhất:
 * - Căn đúng tim tường, xoay theo góc tường và tự cập nhật độ rộng `h` bằng độ dày tường.
 */
export function snapWindowToWall(winItem, targetPoint, items, defaultThickness = WALL_THICKNESS, maxDist = Infinity) {
  const info = findNearestWallInfo(targetPoint, items, defaultThickness);
  if (!info || info.dist > maxDist) return winItem;

  const [w] = getItemSize(winItem);
  const maxU = Math.max(0, info.len - w);
  const u = Math.max(0, Math.min(maxU, info.rawU));

  return {
    ...winItem,
    x: info.wall.x + info.ux * u + info.nx * info.centerOffset,
    y: info.wall.y + info.uy * u + info.ny * info.centerOffset,
    angle: info.wallAngle,
    w,
    h: info.thickness,
  };
}

/**
 * Di chuyển cửa đi luôn bám sát tường (không cho ra khỏi tường);
 * khi chuyển sang tường khác (góc tường khác) tự xoay hướng bám tường và giữ nguyên cánh mở vào/ra.
 */
export function snapDoorToWall(
  doorItem,
  targetPoint,
  items,
  swingMode = 'inward',
  defaultThickness = WALL_THICKNESS,
  maxDist = Infinity,
  hingeRight = doorItem.doorHingeRight
) {
  const info = findNearestWallInfo(targetPoint, items, defaultThickness);
  if (!info || info.dist > maxDist) return doorItem;

  const [w, h] = getItemSize(doorItem);
  const outSign = getOutwardWallSign(info.wall, items);
  const desiredNormalSign = swingMode === 'outward' ? outSign : -outSign;

  // Khi angle === wallAngle -> pháp tuyến cục bộ của cửa là +n; khi wallAngle + 180 -> -n
  const flip180 = desiredNormalSign < 0;
  const newAngle = flip180 ? (info.wallAngle + 180) % 360 : info.wallAngle;

  // Cố định đoạn lỗ cửa [u0, u0 + w] trên tường dù đảo 4 góc mở cánh
  const u0 = Math.max(0, Math.min(Math.max(0, info.len - w), info.rawU));
  const anchorU = flip180 ? u0 + w : u0;

  return {
    ...doorItem,
    x: info.wall.x + info.ux * anchorU,
    y: info.wall.y + info.uy * anchorU,
    angle: newAngle,
    doorHingeRight: Boolean(hingeRight),
    w,
    h,
  };
}

/**
 * Gom các đoạn tường đồng phẳng nối tiếp nhau (cùng hướng, cùng bề mặt thân tường, chạm đầu nhau)
 * thành một tường đại diện để nối liền dim tổng và dim thành phần khi ở chỗ nối không có vách/model.
 */
export function getCoplanarWallDimGroups(items, defaultThickness = WALL_THICKNESS) {
  const walls = [];
  items.forEach((item, index) => {
    if (item?.type !== 'wall') return;
    const dx = item.a - item.x;
    const dy = item.b - item.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const [minOff, maxOff] = getWallOffsetBounds(item, defaultThickness);
    walls.push({ item, index, len, ux, uy, nx, ny, minOff, maxOff });
  });

  const eps = 0.012;
  const areCoplanarConnected = (a, b) => {
    const dot = a.ux * b.ux + a.uy * b.uy;
    if (Math.abs(dot) < 0.999) return false;
    // Kiểm tra 2 mặt thân tường nằm trên cùng mặt phẳng
    const sameDir = dot > 0;
    const bRefN = (b.item.x - a.item.x) * a.nx + (b.item.y - a.item.y) * a.ny;
    const [bMin, bMax] = sameDir
      ? [bRefN + b.minOff, bRefN + b.maxOff]
      : [bRefN - b.maxOff, bRefN - b.minOff];
    if (Math.abs(bMin - a.minOff) > eps || Math.abs(bMax - a.maxOff) > eps) return false;

    // Kiểm tra hai đầu tường có nối tiếp nhau không
    const endpointsA = [[a.item.x, a.item.y], [a.item.a, a.item.b]];
    const endpointsB = [[b.item.x, b.item.y], [b.item.a, b.item.b]];
    for (const pa of endpointsA) {
      for (const pb of endpointsB) {
        if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) <= eps) return true;
      }
    }
    return false;
  };

  const visited = new Set();
  const groups = [];
  for (let i = 0; i < walls.length; i++) {
    if (visited.has(i)) continue;
    const queue = [i];
    visited.add(i);
    const members = [];
    while (queue.length) {
      const cur = queue.shift();
      members.push(walls[cur]);
      for (let j = 0; j < walls.length; j++) {
        if (!visited.has(j) && areCoplanarConnected(walls[cur], walls[j])) {
          visited.add(j);
          queue.push(j);
        }
      }
    }

    const rep = members[0];
    if (members.length === 1) {
      groups.push({ wall: rep.item, repIndex: rep.index, memberIndices: [rep.index] });
      continue;
    }

    let minU = Infinity;
    let maxU = -Infinity;
    for (const m of members) {
      const u1 = (m.item.x - rep.item.x) * rep.ux + (m.item.y - rep.item.y) * rep.uy;
      const u2 = (m.item.a - rep.item.x) * rep.ux + (m.item.b - rep.item.y) * rep.uy;
      if (u1 < minU) minU = u1;
      if (u2 < minU) minU = u2;
      if (u1 > maxU) maxU = u1;
      if (u2 > maxU) maxU = u2;
    }
    const mergedWall = {
      ...rep.item,
      x: rep.item.x + rep.ux * minU,
      y: rep.item.y + rep.uy * minU,
      a: rep.item.x + rep.ux * maxU,
      b: rep.item.y + rep.uy * maxU,
    };
    groups.push({
      wall: mergedWall,
      repIndex: rep.index,
      memberIndices: members.map((m) => m.index),
    });
  }
  return groups;
}

/**
 * Di chuyển một bức tường theo hướng vuông góc với chính tường đó (`dx, dy` sẽ được chiếu lên pháp tuyến),
 * đồng thời mang theo cửa đi/cửa sổ gắn trên tường và điều chỉnh các tường nối theo 2 chế độ:
 * - `keep_length`: giữ nguyên kích thước tường di chuyển, góc các tường nối tự thay đổi theo.
 * - `keep_angle`: giữ nguyên góc các tường nối (gặp tường xiên thì chiều dài tường di chuyển tự co kéo).
 */
export function moveWallWithConnected(
  items,
  wallIndex,
  dx,
  dy,
  moveMode = 'keep_length',
  defaultThickness = WALL_THICKNESS,
  excludeWallIndices = []
) {
  const target = items[wallIndex];
  if (!target || target.type !== 'wall') return items;

  const wdx = target.a - target.x;
  const wdy = target.b - target.y;
  const wlen = Math.hypot(wdx, wdy);
  if (wlen < 1e-6) return items;

  const ux = wdx / wlen;
  const uy = wdy / wlen;
  const nx = -uy;
  const ny = ux;

  // Chỉ cho phép dịch chuyển theo phương vuông góc với tường
  const perpOffset = dx * nx + dy * ny;
  const pdx = nx * perpOffset;
  const pdy = ny * perpOffset;

  const eps = 0.005;
  const oldStart = [target.x, target.y];
  const oldEnd = [target.a, target.b];
  let newStart = [target.x + pdx, target.y + pdy];
  let newEnd = [target.a + pdx, target.b + pdy];

  if (moveMode === 'keep_angle') {
    const findAnchoredPoint = (oldPt, shiftedPt) => {
      for (let i = 0; i < items.length; i++) {
        if (i === wallIndex || items[i].type !== 'wall') continue;
        const other = items[i];
        const odx = other.a - other.x;
        const ody = other.b - other.y;
        const olen = Math.hypot(odx, ody);
        if (olen < 1e-6) continue;

        const matchesStart = Math.hypot(other.x - oldPt[0], other.y - oldPt[1]) <= eps;
        const matchesEnd = Math.hypot(other.a - oldPt[0], other.b - oldPt[1]) <= eps;
        if (!matchesStart && !matchesEnd) continue;

        const hit = intersectLines(shiftedPt, [ux, uy], oldPt, [odx / olen, ody / olen]);
        if (hit && Math.hypot(hit[0] - shiftedPt[0], hit[1] - shiftedPt[1]) < 50) {
          return hit;
        }
      }
      return shiftedPt;
    };

    newStart = findAnchoredPoint(oldStart, newStart);
    newEnd = findAnchoredPoint(oldEnd, newEnd);
  }

  // Tịnh tiến cứng các tường nối đã khoá (lengthLocked) để không bị co giãn / nhảy số
  const excludeSet = new Set(excludeWallIndices || []);
  const movingWalls = new Set([wallIndex]);
  const nearPt = (a, b, tol = 0.015) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  const sharesEnd = (w1, w2) =>
    nearPt([w1.x, w1.y], [w2.x, w2.y]) ||
    nearPt([w1.x, w1.y], [w2.a, w2.b]) ||
    nearPt([w1.a, w1.b], [w2.x, w2.y]) ||
    nearPt([w1.a, w1.b], [w2.a, w2.b]);
  const touchesExcluded = (w) => {
    for (const exIdx of excludeSet) {
      const exW = items[exIdx];
      if (exW?.type === 'wall' && sharesEnd(w, exW)) return true;
    }
    return false;
  };

  if (Math.abs(perpOffset) > 1e-6) {
    const queue = [wallIndex];
    while (queue.length) {
      const curIdx = queue.shift();
      const curW = items[curIdx];
      for (let j = 0; j < items.length; j++) {
        if (movingWalls.has(j) || excludeSet.has(j) || items[j]?.type !== 'wall') continue;
        const wJ = items[j];
        if (!sharesEnd(curW, wJ)) continue;
        const jLen = Math.hypot(wJ.a - wJ.x, wJ.b - wJ.y);
        if (jLen < 1e-6) continue;
        const jux = (wJ.a - wJ.x) / jLen;
        const juy = (wJ.b - wJ.y) / jLen;
        const parallelToMove = Math.abs(jux * nx + juy * ny) > 0.85;
        if (parallelToMove && wJ.lengthLocked) {
          // Chỉ đẩy cứng nếu không vòng ngược chạm vào tường đang giữ cố định
          if (!touchesExcluded(wJ)) {
            movingWalls.add(j);
            queue.push(j);
          }
        } else if (!parallelToMove && curIdx !== wallIndex) {
          if (!touchesExcluded(wJ)) {
            movingWalls.add(j);
            queue.push(j);
          }
        }
      }
    }
  }

  const isModelAttachedToWall = (item, hostWall) => {
    const hdx = hostWall.a - hostWall.x;
    const hdy = hostWall.b - hostWall.y;
    const hlen = Math.hypot(hdx, hdy);
    if (hlen < 1e-6) return false;
    const hux = hdx / hlen;
    const huy = hdy / hlen;
    const hnx = -huy;
    const hny = hux;
    const [minOff, maxOff] = getWallBodyRange(hostWall, defaultThickness);

    const [w, h] = getItemSize(item);
    const rad = ((item.angle || 0) * Math.PI) / 180;
    const cs = Math.cos(rad);
    const sn = Math.sin(rad);
    const top = item.type === 'window' || item.type === 'opening' ? -h / 2 : 0;
    const corners = [
      [0, top],
      [w, top],
      [w, top + h],
      [0, top + h],
    ].map(([u, v]) => [item.x + u * cs - v * sn, item.y + u * sn + v * cs]);

    let minS = Infinity;
    let maxS = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    for (const [cx, cy] of corners) {
      const s = (cx - hostWall.x) * hux + (cy - hostWall.y) * huy;
      const n = (cx - hostWall.x) * hnx + (cy - hostWall.y) * hny;
      if (s < minS) minS = s;
      if (s > maxS) maxS = s;
      if (n < minN) minN = n;
      if (n > maxN) maxN = n;
    }
    if (maxS < -0.05 || minS > hlen + 0.05) return false;
    const touchPosFace = minN >= maxOff - 0.08 && minN <= maxOff + 0.12;
    const touchNegFace = maxN <= minOff + 0.08 && maxN >= minOff - 0.12;
    const onBody = minN <= maxOff + 0.05 && maxN >= minOff - 0.05;
    return touchPosFace || touchNegFace || onBody;
  };

  const movingWallList = [...movingWalls].map((i) => ({ idx: i, w: items[i] }));

  return items.map((item, idx) => {
    if (idx === wallIndex) {
      return {
        ...item,
        x: newStart[0],
        y: newStart[1],
        a: newEnd[0],
        b: newEnd[1],
      };
    }

    if (movingWalls.has(idx)) {
      return {
        ...item,
        x: item.x + pdx,
        y: item.y + pdy,
        a: item.a + pdx,
        b: item.b + pdy,
      };
    }

    if (item.type === 'door' || item.type === 'window' || item.type === 'opening') {
      if (movingWallList.some(({ w }) => isOpeningOnWall(item, w, defaultThickness))) {
        // Giữ nguyên angle, swing, hingeRight — chỉ tịnh tiến theo tường
        return { ...item, x: item.x + pdx, y: item.y + pdy };
      }
      return item;
    }

    if (item.type === 'wall_block') {
      const resolved = resolveWallBlock(item, items, defaultThickness);
      if (resolved && movingWalls.has(resolved.hostIndex)) {
        return { ...item, x: item.x + pdx, y: item.y + pdy };
      }
      return item;
    }

    if (item.type === 'wall_item' || item.type === 'dimension') return item;

    if (item.type !== 'wall') {
      // Cột, nội thất, thiết bị điện, xây dựng, model tuỳ chỉnh gắn sát mặt tường:
      // đi theo tường đúng (pdx, pdy), giữ nguyên góc xoay & giữ nguyên bên tường đang gắn
      if (movingWallList.some(({ w }) => isModelAttachedToWall(item, w))) {
        return { ...item, x: item.x + pdx, y: item.y + pdy };
      }
      return item;
    }

    let next = item;
    if (Math.hypot(item.x - oldStart[0], item.y - oldStart[1]) <= eps) {
      next = { ...next, x: newStart[0], y: newStart[1] };
    } else if (Math.hypot(item.x - oldEnd[0], item.y - oldEnd[1]) <= eps) {
      next = { ...next, x: newEnd[0], y: newEnd[1] };
    } else if (movingWallList.some(({ idx: mIdx, w }) => mIdx !== wallIndex && (nearPt([item.x, item.y], [w.x, w.y], eps) || nearPt([item.x, item.y], [w.a, w.b], eps)))) {
      next = { ...next, x: next.x + pdx, y: next.y + pdy };
    }

    if (Math.hypot(item.a - oldStart[0], item.b - oldStart[1]) <= eps) {
      next = { ...next, a: newStart[0], b: newStart[1] };
    } else if (Math.hypot(item.a - oldEnd[0], item.b - oldEnd[1]) <= eps) {
      next = { ...next, a: newEnd[0], b: newEnd[1] };
    } else if (movingWallList.some(({ idx: mIdx, w }) => mIdx !== wallIndex && (nearPt([item.a, item.b], [w.x, w.y], eps) || nearPt([item.a, item.b], [w.a, w.b], eps)))) {
      next = { ...next, a: next.a + pdx, b: next.b + pdy };
    }

    return next;
  });
}

/**
 * Tìm cạnh mặt tường gần con trỏ chuột nhất khi chọn tường ở chế độ Mặt đứng.
 */
export function findNearestWallFace(items, point, scale, defaultThickness = WALL_THICKNESS) {
  const maxDist = 18 / scale;
  const walls = getMiteredWalls(items, defaultThickness);
  let best = null;
  let bestDist = maxDist;

  for (const w of walls) {
    const [c0, c1, c2, c3] = w.corners;
    const midWall = [(c0[0] + c1[0] + c2[0] + c3[0]) / 4, (c0[1] + c1[1] + c2[1] + c3[1]) / 4];

    for (const [faceIndex, p1, p2] of [
      [0, c0, c1],
      [1, c3, c2],
    ]) {
      const proj = closestPointOnSegment(point, p1, p2);
      const dist = Math.hypot(point[0] - proj[0], point[1] - proj[1]);
      if (dist > bestDist) continue;

      const fdx = p2[0] - p1[0];
      const fdy = p2[1] - p1[1];
      const flen = Math.hypot(fdx, fdy);
      if (flen < 1e-6) continue;

      let nx = -fdy / flen;
      let ny = fdx / flen;
      const faceMid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      // Hướng nhìn `v` đi từ mặt tường hướng vào bên trong thân tường
      if ((midWall[0] - faceMid[0]) * nx + (midWall[1] - faceMid[1]) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }

      const u = [-ny, nx];
      const v = [nx, ny];
      bestDist = dist;
      best = {
        wallIndex: w.index,
        faceIndex,
        p1,
        p2,
        u,
        v,
        origin: p1,
      };
    }
  }

  return best;
}

/**
 * Tìm mặt tường lộ diện gần nhất theo hướng A (Lên), B (Phải), C (Xuống), D (Trái) từ vị trí đứng.
 */
export function findWallFaceForDirection(
  items,
  standingPoint,
  dirLetter,
  defaultThickness = WALL_THICKNESS
) {
  const dirMap = { A: [0, -1], B: [1, 0], C: [0, 1], D: [-1, 0] };
  const targetV = dirMap[dirLetter];
  if (!targetV || !standingPoint) return null;

  const walls = getMiteredWalls(items, defaultThickness);
  let best = null;
  let bestScore = Infinity;

  for (const w of walls) {
    const [c0, c1, c2, c3] = w.corners;
    const midWall = [(c0[0] + c1[0] + c2[0] + c3[0]) / 4, (c0[1] + c1[1] + c2[1] + c3[1]) / 4];

    for (const [faceIndex, p1, p2] of [
      [0, c0, c1],
      [1, c3, c2],
    ]) {
      const fdx = p2[0] - p1[0];
      const fdy = p2[1] - p1[1];
      const flen = Math.hypot(fdx, fdy);
      if (flen < 1e-6) continue;

      let nx = -fdy / flen;
      let ny = fdx / flen;
      const faceMid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      if ((midWall[0] - faceMid[0]) * nx + (midWall[1] - faceMid[1]) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }

      if (nx * targetV[0] + ny * targetV[1] <= 0.7) continue;
      const v = [nx, ny];
      if (!isWallFaceVisibleFromStanding({ p1, p2, v }, standingPoint)) continue;

      const faceLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const hasItems = items.some((it) => it.type === 'wall_item' && it.wallIndex === w.index);
      const forwardDist =
        (faceMid[0] - standingPoint[0]) * targetV[0] +
        (faceMid[1] - standingPoint[1]) * targetV[1];
      // Ưu tiên tường có model gắn sẵn hoặc tường dài hơn ở hướng nhìn để khớp với chọn tường trực tiếp
      const score = (hasItems ? -100 : 0) - faceLen + forwardDist * 0.01;
      if (score < bestScore) {
        bestScore = score;
        best = {
          wallIndex: w.index,
          faceIndex,
          p1,
          p2,
          u: [-ny, nx],
          v,
          origin: p1,
        };
      }
    }
  }

  return best;
}

/**
 * Các "lớp tường" theo hướng nhìn A / B / C / D: mặt tường quay về phía người xem, gom theo khoảng cách dọc
 * hướng nhìn (gần -> xa). Mỗi lớp trả về mặt dài nhất làm mặt chính và vị trí đứng ngay trước lớp đó
 * (các lớp gần hơn nằm sau lưng nên không che). Dùng để bấm lặp lại hướng trên bản đồ mini nhảy từng lớp.
 */
export function getWallLayersForDirection(items, dirLetter, defaultThickness = WALL_THICKNESS) {
  const dirMap = { A: [0, -1], B: [1, 0], C: [0, 1], D: [-1, 0] };
  const targetV = dirMap[dirLetter];
  if (!targetV) return [];
  const faces = [];
  for (const w of getMiteredWalls(items, defaultThickness)) {
    const [c0, c1, c2, c3] = w.corners;
    const midWall = [(c0[0] + c1[0] + c2[0] + c3[0]) / 4, (c0[1] + c1[1] + c2[1] + c3[1]) / 4];
    for (const [faceIndex, p1, p2] of [
      [0, c0, c1],
      [1, c3, c2],
    ]) {
      const flen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      if (flen < 0.05) continue;
      let nx = -(p2[1] - p1[1]) / flen;
      let ny = (p2[0] - p1[0]) / flen;
      const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      if ((midWall[0] - mid[0]) * nx + (midWall[1] - mid[1]) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      if (nx * targetV[0] + ny * targetV[1] <= 0.7) continue;
      faces.push({
        wallIndex: w.index,
        faceIndex,
        p1,
        p2,
        u: [-ny, nx],
        v: [nx, ny],
        mid,
        len: flen,
        forward: mid[0] * targetV[0] + mid[1] * targetV[1],
      });
    }
  }
  faces.sort((a, b) => a.forward - b.forward);
  const layers = [];
  for (const f of faces) {
    const last = layers[layers.length - 1];
    if (last && f.forward - last.forward < 0.05) {
      last.faces.push(f);
      if (f.len > last.primary.len) last.primary = f;
    } else {
      layers.push({ forward: f.forward, faces: [f], primary: f });
    }
  }
  layers.forEach((layer, i) => {
    const gap = i > 0 ? layer.forward - layers[i - 1].forward : Infinity;
    const off = i === 0 ? 1 : Math.max(0.05, Math.min(0.5, gap / 2));
    const p = layer.primary;
    layer.standingPoint = [p.mid[0] - targetV[0] * off, p.mid[1] - targetV[1] * off];
  });
  return layers;
}

/** Xác định ký hiệu hướng A (Lên), B (Phải), C (Xuống), D (Trái) từ vector hướng nhìn `v`. */
export function getCardinalDirectionLetter(v) {
  if (!v) return 'A';
  const candidates = [
    ['A', 0, -1],
    ['B', 1, 0],
    ['C', 0, 1],
    ['D', -1, 0],
  ];
  let best = 'A';
  let bestDot = -Infinity;
  for (const [letter, cx, cy] of candidates) {
    const dot = v[0] * cx + v[1] * cy;
    if (dot > bestDot) {
      bestDot = dot;
      best = letter;
    }
  }
  return best;
}

/** Tính vị trí đứng mặc định ở giữa các bức tường trên mặt bằng. */
export function getDefaultStandingPoint(items) {
  const [minX, minY, maxX, maxY] = getPlanBounds(items);
  return [(minX + maxX) / 2, (minY + maxY) / 2];
}

/**
 * Kiểm tra xem hướng từ `standingPoint` tới mặt tường `face` có cùng chiều với mũi tên hover `face.v` không.
 */
export function isWallFaceVisibleFromStanding(face, standingPoint) {
  if (!face || !standingPoint) return false;
  const mx = (face.p1[0] + face.p2[0]) / 2;
  const my = (face.p1[1] + face.p2[1]) / 2;
  const toFaceX = mx - standingPoint[0];
  const toFaceY = my - standingPoint[1];
  return toFaceX * face.v[0] + toFaceY * face.v[1] > 0.05;
}

/**
 * Chiếu các bức tường lộ diện (không vẽ tường mặt cắt) và cửa đi/cửa sổ lên mặt đứng
 * theo hướng nhìn từ `standingPoint` tới mặt tường được chọn:
 * - Chỉ lấy các tường song song hướng nhìn nằm phía trước `standingPoint` (`maxV > 0.05`)
 *   và cùng phía trong/ngoài với mặt tường được chọn.
 * - Chiếu đúng mép mặt lộ diện để các góc tường nối nhau bằng 1 đường thẳng liền mạch.
 */
export function projectElevationScene(items, wallView, wallHeight, defaultThickness = WALL_THICKNESS) {
  if (!wallView) return { walls: [], openings: [], blocks: [], minU: 0, maxU: 5 };

  const { origin, u, v, wallIndex, p0, p1, standingPoint } = wallView;
  const mitered = getMiteredWalls(items, defaultThickness);
  const rawWalls = items.filter((it) => it.type === 'wall');
  const viewAnchor = p0 && p1 ? [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2] : origin;
  const isInsideView = isPointInsideWalls(
    viewAnchor[0] - v[0] * 0.25,
    viewAnchor[1] - v[1] * 0.25,
    rawWalls
  );
  const depthOrigin = standingPoint || origin;
  const viewDepth = (viewAnchor[0] - depthOrigin[0]) * v[0] + (viewAnchor[1] - depthOrigin[1]) * v[1];
  const referenceFace = p0 && p1 ? [p0, p1] : mitered.find((wall) => wall.index === wallIndex)?.corners;
  const projectU = ([x, y]) => (x - origin[0]) * u[0] + (y - origin[1]) * u[1];
  const referenceU = referenceFace?.map(projectU) ?? [];

  const walls = [];

  for (const w of mitered) {
    const isSideSection = Math.abs(w.u[0] * u[0] + w.u[1] * u[1]) < 0.5;
    if (isSideSection) {
      const depths = w.corners.map(([x, y]) => (x - depthOrigin[0]) * v[0] + (y - depthOrigin[1]) * v[1]);
      const depth = Math.min(...depths);
      const backDepth = Math.max(...depths);
      const span = w.corners.map(projectU);
      const minU = Math.max(Math.min(...span), Math.min(...referenceU));
      const maxU = Math.min(Math.max(...span), Math.max(...referenceU));
      if (backDepth <= 0.02 || depth >= viewDepth - 0.01 || maxU - minU < 0.02) continue;
      walls.push({
        index: w.index, minU, maxU, depth: Math.max(0, depth), backDepth,
        h: w.item.height ?? wallHeight, isPrimary: false, isSideSection: true,
      });
      continue;
    }

    // Chọn mặt tường gần hướng nhìn nhất (mặt lộ diện) giữa Face A (c0..c1) và Face B (c3..c2)
    const [c0, c1, c2, c3] = w.corners;
    const midA_v = ((c0[0] + c1[0]) / 2 - depthOrigin[0]) * v[0] + ((c0[1] + c1[1]) / 2 - depthOrigin[1]) * v[1];
    const midB_v = ((c3[0] + c2[0]) / 2 - depthOrigin[0]) * v[0] + ((c3[1] + c2[1]) / 2 - depthOrigin[1]) * v[1];
    const exposedPts = midA_v <= midB_v ? [c0, c1] : [c3, c2];

    const u0 = (exposedPts[0][0] - origin[0]) * u[0] + (exposedPts[0][1] - origin[1]) * u[1];
    const u1 = (exposedPts[1][0] - origin[0]) * u[0] + (exposedPts[1][1] - origin[1]) * u[1];
    const minU = Math.min(u0, u1);
    const maxU = Math.max(u0, u1);
    if (maxU - minU < 0.02) continue;

    const depth = Math.min(midA_v, midB_v);
    if (depth <= 0.02 && w.index !== wallIndex) continue;

    if (w.index !== wallIndex) {
      const wMidX = (w.item.x + w.item.a) / 2;
      const wMidY = (w.item.y + w.item.b) / 2;
      const sameSide =
        isPointInsideWalls(wMidX - v[0] * 0.25, wMidY - v[1] * 0.25, rawWalls) ===
        isInsideView;
      if (!sameSide) continue;
    }

    const wallH = w.item.height ?? wallHeight;
    walls.push({
      index: w.index,
      facePts: [exposedPts[0], exposedPts[1]],
      faceU: [u0, u1],
      minU,
      maxU,
      h: wallH,
      depth,
      isPrimary: w.index === wallIndex,
      isSideSection: false,
    });
  }

  // Che khuất: tường gần hơn (cao bằng hoặc hơn) che phần tường phía sau trùng khoảng U.
  // Tường bị che một phần được tách thành các mảng còn nhìn thấy; bị che hết thì bỏ.
  const occluders = walls.map((w) => ({ depth: w.depth, minU: w.minU, maxU: w.maxU, h: w.h }));
  const visiblePieces = [];
  for (const w of walls) {
    let segs = [[w.minU, w.maxU]];
    for (const o of occluders) {
      if (o.depth >= w.depth - 0.01 || o.h < w.h - 0.01) continue;
      const next = [];
      for (const [a, b] of segs) {
        if (o.maxU <= a || o.minU >= b) {
          next.push([a, b]);
          continue;
        }
        if (o.minU > a) next.push([a, o.minU]);
        if (o.maxU < b) next.push([o.maxU, b]);
      }
      segs = next;
    }
    for (const [a, b] of segs) {
      if (b - a < 0.02) continue;
      visiblePieces.push({ ...w, minU: a, maxU: b, fullMinU: w.minU, fullMaxU: w.maxU });
    }
  }
  walls.length = 0;
  walls.push(...visiblePieces);
  walls.sort((a, b) => b.depth - a.depth);

  let allMinU = Infinity;
  let allMaxU = -Infinity;
  let maxWallH = wallHeight;
  for (const w of walls) {
    if (w.minU < allMinU) allMinU = w.minU;
    if (w.maxU > allMaxU) allMaxU = w.maxU;
    if (w.h > maxWallH) maxWallH = w.h;
  }

  const visibleWallIndices = new Set(walls.filter((w) => !w.isSideSection).map((w) => w.index));
  const openings = [];

  items.forEach((item, itemIndex) => {
    if (item.type !== 'door' && item.type !== 'window') return;

    // Chỉ hiển thị cửa/cửa sổ thuộc các bức tường đang hiển thị trên mặt đứng
    let hostWall = null;
    let hostWallIndex = -1;
    for (const wIdx of visibleWallIndices) {
      if (isOpeningOnWall(item, items[wIdx], defaultThickness)) {
        hostWall = items[wIdx];
        hostWallIndex = wIdx;
        break;
      }
    }
    if (!hostWall) return;

    const hostWallH = hostWall.height ?? wallHeight;
    const [w] = getItemSize(item);
    const rad = (item.angle * Math.PI) / 180;
    const ox = Math.cos(rad);
    const oy = Math.sin(rad);

    const p1x = item.x - origin[0];
    const p1y = item.y - origin[1];
    const p2x = item.x + w * ox - origin[0];
    const p2y = item.y + w * oy - origin[1];

    const u1 = p1x * u[0] + p1y * u[1];
    const u2 = p2x * u[0] + p2y * u[1];
    const leftU = Math.min(u1, u2);
    const rightU = Math.max(u1, u2);
    if (rightU - leftU < 0.05) return;

    // Phần cửa nhìn thấy = giao với mảng tường chủ còn lộ diện (bị tường phía trước che thì cắt bớt / bỏ)
    let vx0 = null;
    let vx1 = null;
    for (const piece of walls) {
      if (piece.index !== hostWallIndex) continue;
      const a = Math.max(leftU, piece.minU);
      const b = Math.min(rightU, piece.maxU);
      if (b - a > 0.02 && (vx0 == null || b - a > vx1 - vx0)) {
        vx0 = a;
        vx1 = b;
      }
    }
    if (vx0 == null) return;

    const depth = ((p1x * v[0] + p1y * v[1]) + (p2x * v[0] + p2y * v[1])) / 2;
    const isDoor = item.type === 'door';
    const defaultH = isDoor ? Math.min(2.1, hostWallH) : Math.min(1.2, hostWallH * 0.45);
    const openH = Math.max(0.2, Math.min(hostWallH, item.elevH ?? defaultH));
    const defaultY = isDoor ? hostWallH - openH : Math.max(0.2, hostWallH - 2.1);
    const openY = Math.max(0, Math.min(hostWallH - openH, item.elevY ?? defaultY));

    openings.push({
      itemIndex,
      wallIndex: hostWallIndex,
      wallHeight: hostWallH,
      type: item.type,
      hingeRight: item.doorHingeRight ? u2 > u1 : u1 > u2,
      x: leftU,
      y: openY + (maxWallH - hostWallH),
      w: rightU - leftU,
      h: openH,
      vx0,
      vx1,
      depth,
    });
  });

  openings.sort((a, b) => b.depth - a.depth);

  const blocks = [];
  items.forEach((block, itemIndex) => {
    if (block.type !== 'wall_block') return;
    const r = resolveWallBlock(block, items, defaultThickness);
    if (!r || !visibleWallIndices.has(r.hostIndex)) return;
    // Chỉ thấy khối ở mặt tường quay về phía người xem
    const fnx = -r.uy * r.side;
    const fny = r.ux * r.side;
    if (fnx * v[0] + fny * v[1] > -0.5) return;
    const host = r.host;
    const uOf = (sv) => (host.x + r.ux * sv - origin[0]) * u[0] + (host.y + r.uy * sv - origin[1]) * u[1];
    const leftU = Math.min(uOf(r.s0), uOf(r.s1));
    const rightU = Math.max(uOf(r.s0), uOf(r.s1));
    let vx0 = null;
    let vx1 = null;
    for (const piece of walls) {
      if (piece.index !== r.hostIndex) continue;
      const a = Math.max(leftU, piece.minU);
      const b = Math.min(rightU, piece.maxU);
      if (b - a > 0.02 && (vx0 == null || b - a > vx1 - vx0)) {
        vx0 = a;
        vx1 = b;
      }
    }
    if (vx0 == null) return;
    blocks.push({
      itemIndex,
      mode: r.mode,
      x: leftU,
      w: rightU - leftU,
      y: maxWallH - r.zTop,
      h: r.zTop - r.zBot,
      vx0,
      vx1,
    });
  });

  if (!Number.isFinite(allMinU)) {
    allMinU = 0;
    allMaxU = 5;
  }

  return { walls, openings, blocks, minU: allMinU, maxU: allMaxU, maxWallH };
}

/**
 * Model gắn tường có nằm trên phần tường còn nhìn thấy không (tâm model thuộc một mảng tường lộ diện của tường chủ).
 * Tường chủ là tường đang xem mà không có mảng nào (trường hợp đặc biệt) thì vẫn hiện.
 */
export function isElevationWallItemVisible(item, scene, primaryWallIndex) {
  const pieces = scene.walls.filter((w) => !w.isSideSection && w.index === item.wallIndex);
  if (!pieces.length) return item.wallIndex === primaryWallIndex;
  const box = getElevationItemBox(item);
  const mid = box.x + box.w / 2;
  return pieces.some((p) => mid >= p.minU - 0.01 && mid <= p.maxU + 0.01);
}

/**
 * Tìm chỉ số đối tượng được chọn ở chế độ Mặt đứng tường (model gắn tường hoặc cửa đi/cửa sổ).
 */
export function findElevationSelectedIndex(
  items,
  wallView,
  px,
  py,
  scale,
  wallHeight,
  defaultThickness = WALL_THICKNESS
) {
  if (!wallView) return -1;
  const pad = 10 / scale;
  const scene = projectElevationScene(items, wallView, wallHeight, defaultThickness);
  const visibleWalls = new Set(scene.walls.map((w) => w.index));
  visibleWalls.add(wallView.wallIndex);

  const wallItemIdx = items.findLastIndex(
    (item) =>
      item.type === 'wall_item' &&
      visibleWalls.has(item.wallIndex) &&
      isElevationWallItemVisible(item, scene, wallView.wallIndex) &&
      hitTestItem(item, px, py, pad)
  );
  if (wallItemIdx >= 0) return wallItemIdx;

  for (let i = scene.openings.length - 1; i >= 0; i--) {
    const op = scene.openings[i];
    if (px >= op.vx0 - pad && px <= op.vx1 + pad && py >= op.y - pad && py <= op.y + op.h + pad) {
      return op.itemIndex;
    }
  }
  return -1;
}

/** Giới hạn mảng tường theo các vách chia phòng tiếp giáp. */
export function getElevationRoomSpan(scene, hostWall, midU) {
  let minU = hostWall?.minU ?? scene.minU;
  let maxU = hostWall?.maxU ?? scene.maxU;
  if (hostWall) {
    for (const section of scene.walls) {
      if (!section.isSideSection || section.depth >= hostWall.depth || section.backDepth < hostWall.depth - 0.06) continue;
      if (section.maxU <= midU) minU = Math.max(minU, section.maxU);
      if (section.minU >= midU) maxU = Math.min(maxU, section.minU);
    }
  }
  return { minU, maxU };
}

/** Giới hạn tọa độ đặt/kéo model trong phạm vi mảng tường trên mặt đứng. */
export function clampElevationPlacement(u, y, w, h, mode, scene, defaultWallH) {
  const maxWallH = scene.maxWallH || defaultWallH;
  const hosts = scene.walls.filter((entry) => !entry.isSideSection);
  let hostWall = hosts.find((entry) => u + w / 2 >= entry.minU && u + w / 2 <= entry.maxU);
  if (!hostWall && hosts.length) {
    hostWall = hosts.reduce((best, entry) => {
      const dist = u < entry.minU ? entry.minU - u : u > entry.maxU ? u - entry.maxU : 0;
      const bestDist = u < best.minU ? best.minU - u : u > best.maxU ? u - best.maxU : 0;
      return dist < bestDist ? entry : best;
    }, hosts[0]);
  }
  const { minU, maxU } = getElevationRoomSpan(scene, hostWall, u + w / 2);
  const wallH = hostWall ? hostWall.h : defaultWallH;
  const wallTopY = maxWallH - wallH;

  const clampedW = Math.min(w, Math.max(0.05, maxU - minU));
  const clampedH = Math.min(h, Math.max(0.05, wallH));
  const cx = Math.max(minU, Math.min(maxU - clampedW, u));
  const cy =
    mode === 'door'
      ? maxWallH - clampedH
      : Math.max(wallTopY, Math.min(maxWallH - clampedH, y));

  return {
    x: cx,
    y: cy,
    w: clampedW,
    h: clampedH,
    wallIndex: hostWall ? hostWall.index : -1,
    wallTopY,
    wallH,
  };
}

/**
 * Khoảng lệch hai mặt tường so với đường tham chiếu (x,y)→(a,b) theo pháp tuyến (-uy, ux),
 * tùy kiểu canh tường: Ngoài (outer), Trong (inner) hay Tim (center).
 */
export function getWallBodyRange(wallItem, defaultThickness = WALL_THICKNESS) {
  const t = wallItem.thickness ?? defaultThickness;
  if (wallItem.align === 'outer') return [-t, 0];
  if (wallItem.align === 'inner') return [0, t];
  return [-t / 2, t / 2];
}

/**
 * Neo vị trí thật của model gắn tường (`wall_item`) theo trục tường chủ, từ tọa độ mặt đứng đang xem:
 * - s0, s1: khoảng cách dọc tường tính từ điểm đầu (x, y) của tường chủ;
 * - side: mặt tường đặt model (+1 / -1 theo pháp tuyến (-uy, ux)) = mặt đang quay về phía người xem;
 * - zBot, zTop: cao độ đáy / đỉnh model so với sàn.
 * Dùng cho dựng 3D và xuất file 3D (tọa độ mặt đứng phụ thuộc vị trí đứng nên không tự suy ra được).
 */
export function computeWallItemAnchor(item, items, wallView, wallHeight, defaultThickness = WALL_THICKNESS) {
  const host = items[item.wallIndex];
  if (!host || host.type !== 'wall' || !wallView?.origin || !wallView.u || !wallView.v) return null;
  const dx = host.a - host.x;
  const dy = host.b - host.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;
  const ux = dx / len;
  const uy = dy / len;
  const { origin, u, v } = wallView;
  const alongWall = (ex) =>
    (origin[0] + u[0] * ex - host.x) * ux + (origin[1] + u[1] * ex - host.y) * uy;
  const box = getElevationItemBox(item);
  const a0 = alongWall(box.x);
  const a1 = alongWall(box.x + box.w);
  const side = -v[0] * -uy + -v[1] * ux >= 0 ? 1 : -1;
  const scene = projectElevationScene(items, wallView, wallHeight, defaultThickness);
  const maxWallH = scene.maxWallH || wallHeight;
  const zTop = maxWallH - box.y;
  return {
    s0: Math.min(a0, a1),
    s1: Math.max(a0, a1),
    side,
    zBot: zTop - box.h,
    zTop,
    // Chiều trục ngang mặt đứng so với chiều tường (+1 cùng chiều, -1 ngược): để sửa neo trong 3D
    // vẫn quy đổi ngược được tọa độ mặt đứng (x, y) của model
    k: u[0] * ux + u[1] * uy >= 0 ? 1 : -1,
  };
}
