/**
 * Bộ dựng hình 3D phối cảnh (chỉ xem):
 * - Camera quỹ đạo (yaw / pitch) quanh tâm mặt bằng.
 * - Dựng bằng WebGL có bộ đệm độ sâu (z-buffer) nên mặt, cạnh của model luôn hiện đầy đủ và che khuất đúng;
 *   tự chuyển sang Canvas 2D (thuật toán họa sĩ) nếu trình duyệt không hỗ trợ WebGL.
 * - Chỉ vẽ nét cạnh thật (viền tường, viền lỗ cửa, cạnh model), không có nét ghép giữa các mảnh tường.
 * - Tường phía trước camera được làm mờ đồng đều (mỗi điểm ảnh mờ một lần), không lộ nét khuất.
 * - Đổ bóng mặt theo hướng nắng và bóng đổ xuống sàn; nội thất có hình dáng riêng.
 */


import { COLORS } from '../core/config.js';
import {
  getCoplanarWallDimGroups,
  getItemSize,
  getModelScaleHandles,
  getMiteredWalls,
  getOutwardWallSign,
  getWallBodyRange,
  getWallDimBreaks,
  getWallDimSides,
  getWallDimTrimRange,
  getPlanBounds,
  getWallCorners,
  getWallOpenings,
  resolveWallBlock,
  getBumpsTouchingWall,
  getWallSideBumpDepth,
  wallHasBlocksOnSide,
} from '../core/geometry.js';
import { getItemLayer, getModelConfig, isLayerVisible } from '../core/modelCatalog.js';
import { state } from '../core/state.js';
import { formatLength } from '../core/units.js';
import { getAllConstructionLibraryItems, getConstructionItemMeta } from '../features/constructionLibrary.js';

export const VIEW3D_LIMITS = { minPitch: 0, maxPitch: 80 };
export const VIEW3D_DEFAULT = { yaw: -30, pitch: 45 };

/** Hướng chiếu sáng (từ vật thể tới mặt trời), đã chuẩn hóa. */
const LIGHT = (() => {
  const v = [-0.45, -0.65, 0.95];
  const l = Math.hypot(...v);
  return v.map((c) => c / l);
})();
const AMBIENT = 0.76;
const DIFFUSE = 0.26;
const NEAR = 0.15;

/* ------------------------------------------------------------------ */
/* Màu sắc & vật liệu                                                  */
/* ------------------------------------------------------------------ */

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mat(hex, alpha = 1, edge = 0.72) {
  return { rgb: hexToRgb(hex), alpha, edge };
}

const MATERIALS = {
  wall: mat('#f4f6f5'),
  wallGhost: mat('#e9f0ed', 0.28, 0.5),
  wallCapGhost: mat('#43645b', 0.4, 0.8),
  wallCap: mat('#43645b', 1, 0.8),
  floor: mat('#f4f1ea'),
  doorLeaf: mat('#c99a62'),
  doorFrame: mat('#8a6238'),
  handle: mat('#5b5f63'),
  winFrame: mat('#f7f9f8', 1, 0.6),
  glass: mat('#8fcbe3', 0.42, 0.55),
  sill: mat('#d9dedb'),
  wood: mat('#c8a273'),
  woodDark: mat('#9a7650'),
  fabric: mat('#dfe7ef'),
  pillow: mat('#ffffff'),
  cabinet: mat('#e4ebe7'),
  cabinetDark: mat('#b9c9c2'),
  counter: mat('#8e9a96'),
  metal: mat('#c6ccd0'),
  black: mat('#3a3f42'),
  step: mat('#d8cdbb'),
  mirror: mat('#bfe0ea', 0.85),
  generic: mat('#d7e6e0'),
  wallItem: mat('#ffffff'),
  column: mat('#c4cfcb'),
};

function shadeColor(m, normal) {
  const ndl = Math.max(0, normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2]);
  const k = AMBIENT + DIFFUSE * ndl;
  const [r, g, b] = m.rgb.map((c) => Math.min(255, Math.round(c * k)));
  const [er, eg, eb] = m.rgb.map((c) => Math.round(c * k * m.edge));
  return {
    fill: `rgba(${r}, ${g}, ${b}, ${m.alpha})`,
    stroke: `rgba(${er}, ${eg}, ${eb}, ${Math.min(1, m.alpha + 0.25)})`,
  };
}

/* ------------------------------------------------------------------ */
/* Camera                                                              */
/* ------------------------------------------------------------------ */

function createCamera(center, yawDeg, pitchDeg, scale, screenCenter, camDist) {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  /** Thế giới (mét) -> không gian camera [x, y, depth]; depth lớn = gần camera. */
  const toCam = (wx, wy, wz) => {
    const dx = wx - center[0];
    const dy = wy - center[1];
    const x1 = dx * cosY - dy * sinY;
    const y1 = dx * sinY + dy * cosY;
    return [x1, y1 * cosP - wz * sinP, y1 * sinP + wz * cosP];
  };

  /** Không gian camera -> màn hình (px). */
  const toScreen = ([x, y, z]) => {
    const persp = camDist / Math.max(NEAR, camDist - z);
    return [screenCenter[0] + x * scale * persp, screenCenter[1] + y * scale * persp];
  };

  // Vị trí camera trong hệ tọa độ thế giới (dùng cho culling & sắp xếp độ sâu)
  const y1 = camDist * sinP;
  const position = [center[0] + y1 * sinY, center[1] + y1 * cosY, camDist * cosP];

  return { toCam, toScreen, position, camDist, yaw, center, scale, screenCenter, cosY, sinY, cosP, sinP };
}

/** Cắt đa giác (không gian camera) theo mặt phẳng gần để tránh méo / lật hình khi quá sát camera. */
function clipNear(poly, limit) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const aIn = a[2] <= limit;
    const bIn = b[2] <= limit;
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const t = (limit - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, limit]);
    }
  }
  return out;
}

function projectPolygon(cam, pts3) {
  const camPts = clipNear(
    pts3.map((p) => cam.toCam(p[0], p[1], p[2])),
    cam.camDist - NEAR
  );
  return camPts.length >= 3 ? camPts.map(cam.toScreen) : null;
}

/* ------------------------------------------------------------------ */
/* Hình học                                                            */
/* ------------------------------------------------------------------ */

function signedArea2(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function convexHull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function lerp2(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}


/** Màu nét cạnh (RGBA 0..1) suy ra từ vật liệu: tối hơn màu mặt. */
function edgeColorOf(m) {
  const k = (m.edge * 0.8) / 255;
  return [m.rgb[0] * k, m.rgb[1] * k, m.rgb[2] * k, 1];
}

/** Nét cạnh tường: xám xanh trung tính, đủ rõ trên nền tường sáng. */
const WALL_EDGE = [0.42, 0.5, 0.47, 1];

/**
 * Bộ sưu tập hình học của cảnh (tọa độ thế giới, mét):
 * - polys: các mặt đa giác lồi kèm pháp tuyến, vật liệu và lượt vẽ (opaque / glass / ghost).
 * - edges: các nét cạnh thật của vật thể (không có nét nối giữa các mảnh ghép).
 * - shadows: bao lồi bóng đổ trên mặt sàn.
 */
const ghostMaterials = new WeakMap();
/** Biến thể mờ của một vật liệu (dùng khi model nằm phía trước camera). */
function ghostMaterialOf(material) {
  let g = ghostMaterials.get(material);
  if (!g) {
    g = { ...material, alpha: Math.min(material.alpha ?? 1, MATERIALS.wallGhost.alpha) };
    ghostMaterials.set(material, g);
  }
  return g;
}

function createScene() {
  const polys = [];
  const edges = [];
  const shadows = [];
  // Đối tượng đang dựng ({ key, name }) — gắn vào từng mặt để xuất mỗi model thành một component riêng
  let currentGroup = null;
  const setGroup = (group) => {
    currentGroup = group;
  };
  // Làm mờ cả model đang dựng (chế độ xem: tự ẩn model phía trước khi xoay, giống tường)
  let forceGhost = false;
  const setGhost = (value) => {
    forceGhost = Boolean(value);
  };

  function addFace(pts3, normal, material, opts = {}) {
    if (pts3.length < 3) return;
    if (forceGhost) {
      material = ghostMaterialOf(material);
      opts = { ...opts, ghost: true };
    }
    const pass = opts.ghost ? 'ghost' : material.alpha < 1 ? 'glass' : 'opaque';
    polys.push({ pts: pts3, normal, material, pass, seamless: Boolean(opts.seamless), group: currentGroup });
  }

  function addEdge(a, b, color) {
    if (forceGhost) return;
    edges.push({ a, b, color });
  }

  /**
   * Lăng trụ đứng có đáy là đa giác lồi `corners2d`, từ cao độ z0 tới z1.
   * opts.skipSides: chỉ số cạnh đáy không dựng mặt bên; opts.skipTop / opts.skipBottom: bỏ mặt trên / dưới
   * (dùng khi mặt đó áp sát mặt khác, tránh hai mặt trùng nhau); opts.edges=false: không sinh nét cạnh.
   */
  function addPrism(corners2d, z0, z1, material, opts = {}) {
    if (z1 - z0 < 0.004 || corners2d.length < 3) return;
    const pts = corners2d;
    const n = pts.length;
    const sign = signedArea2(pts) > 0 ? 1 : -1;
    const skip = opts.skipSides;

    for (let i = 0; i < n; i++) {
      if (skip?.has(i)) continue;
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-5) continue;
      addFace(
        [
          [a[0], a[1], z0],
          [b[0], b[1], z0],
          [b[0], b[1], z1],
          [a[0], a[1], z1],
        ],
        [(sign * ey) / len, (-sign * ex) / len, 0],
        material,
        opts
      );
    }

    if (!opts.skipTop) {
      addFace(
        pts.map(([x, y]) => [x, y, z1]),
        [0, 0, 1],
        opts.top || material,
        opts
      );
    }
    if (z0 > 0.01 && !opts.skipBottom) {
      addFace(
        pts.map(([x, y]) => [x, y, z0]),
        [0, 0, -1],
        material,
        opts
      );
    }

    if (opts.edges !== false && !opts.ghost && !forceGhost) {
      const col = edgeColorOf(material);
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        addEdge([a[0], a[1], z1], [b[0], b[1], z1], col);
        addEdge([a[0], a[1], z0], [b[0], b[1], z0], col);
        addEdge([a[0], a[1], z0], [a[0], a[1], z1], col);
      }
    }

    if (opts.shadow !== false && !opts.ghost && !forceGhost) addShadow(pts, z0, z1);
  }

  /** Bóng đổ của lăng trụ xuống mặt sàn (z = 0) theo hướng nắng. */
  function addShadow(pts, z0, z1) {
    const k0 = z0 / LIGHT[2];
    const k1 = z1 / LIGHT[2];
    const ground = [];
    for (const [x, y] of pts) {
      ground.push([x - LIGHT[0] * k0, y - LIGHT[1] * k0]);
      ground.push([x - LIGHT[0] * k1, y - LIGHT[1] * k1]);
    }
    const hull = convexHull(ground);
    if (hull.length >= 3) shadows.push(hull);
  }

  /** Lăng trụ trong hệ tọa độ cục bộ của một model (u dọc chiều rộng, v theo chiều sâu). */
  function addLocalBox(frame, u0, u1, v0, v1, z0, z1, material, opts) {
    addPrism([frame(u0, v0), frame(u1, v0), frame(u1, v1), frame(u0, v1)], z0, z1, material, opts);
  }

  return { polys, edges, shadows, addPrism, addFace, addEdge, addLocalBox, addShadow, setGroup, setGhost };
}

function makeItemFrame(item) {
  const rad = ((item.angle || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return (u, v) => [item.x + u * cos - v * sin, item.y + u * sin + v * cos];
}

/* ------------------------------------------------------------------ */
/* Tường, cửa đi, cửa sổ                                               */
/* ------------------------------------------------------------------ */

/**
 * Cao độ đáy / đỉnh lỗ mở — cùng công thức với hình chiếu mặt đứng (geometry.js):
 * `elevY` là khoảng cách từ đỉnh tường tới đỉnh lỗ; cửa đi mặc định chạm sàn.
 */
function getOpeningZ(item, wallH) {
  const isDoor = item?.type === 'door' || item?.type === 'opening';
  const defaultH = isDoor ? Math.min(2.1, wallH) : Math.min(1.2, wallH * 0.45);
  const openH = Math.max(0.2, Math.min(wallH, item?.elevH ?? defaultH));
  const defaultY = isDoor ? wallH - openH : Math.max(0.2, wallH - 2.1);
  const openY = Math.max(0, Math.min(wallH - openH, item?.elevY ?? defaultY));
  const zTop = wallH - openY;
  return [Math.max(0, zTop - openH), zTop];
}

function getWallLength(wall) {
  return Math.max(0.05, Math.hypot(wall.item.a - wall.item.x, wall.item.b - wall.item.y));
}

/**
 * Các lỗ mở trên tường kèm loại (cửa đi / cửa sổ), model và cao độ.
 * s0, s1 là khoảng cách thật (mét) dọc tim tường tính từ điểm đầu tường.
 */
function collectWallOpenings(wall, planItems, defaultThickness, wallH) {
  const len = getWallLength(wall);
  const ops = [];
  for (const item of planItems) {
    if (item.type !== 'door' && item.type !== 'window' && item.type !== 'opening') continue;
    const seg = getWallOpenings(wall.item, [item], defaultThickness)[0];
    if (!seg) continue;
    const s0 = Math.max(0, Math.min(len, seg.start));
    const s1 = Math.max(0, Math.min(len, seg.end));
    if (s1 - s0 < 0.02) continue;
    const [zBot, zTop] = getOpeningZ(item, wallH);
    ops.push({ type: item.type, item, s0, s1, zBot, zTop });
  }
  return ops.sort((a, b) => a.s0 - b.s0);
}

/**
 * Điểm trên mặt tường `face` (0: cạnh c0→c1, 1: cạnh c3→c2) tại khoảng cách s dọc tim tường.
 * Cắt vuông góc với trục tường, nên lỗ mở luôn vuông vức kể cả khi hai đầu tường bị vát góc
 * (hai mặt tường dài khác nhau). Riêng s = 0 / s = len trả về đúng góc vát.
 */
function wallFacePoint(wall, face, s, len) {
  const a = face === 0 ? wall.corners[0] : wall.corners[3];
  const b = face === 0 ? wall.corners[1] : wall.corners[2];
  if (s <= 1e-6) return a;
  if (s >= len - 1e-6) return b;
  const [ux, uy] = wall.u;
  const sa = (a[0] - wall.item.x) * ux + (a[1] - wall.item.y) * uy;
  return [a[0] + ux * (s - sa), a[1] + uy * (s - sa)];
}

/**
 * Cao độ bắt đầu của mặt đầu tường tại điểm đầu / điểm cuối:
 * - đầu tự do: 0 (mặt đầu cao hết tường);
 * - đầu nối với tường khác: bằng chiều cao tường nối cao nhất, nên phần tường cao hơn tường nối
 *   vẫn có mặt đầu (không bị hở mặt ở chỗ hai tường khác chiều cao).
 */
function getEndCapFrom(w, walls, atEnd, defaultWallH) {
  if (atEnd ? w.drawEndCap : w.drawStartCap) return 0;
  const p = atEnd ? [w.item.a, w.item.b] : [w.item.x, w.item.y];
  let maxH = 0;
  for (const o of walls) {
    if (o === w) continue;
    for (const q of [
      [o.item.x, o.item.y],
      [o.item.a, o.item.b],
    ]) {
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= 0.005) {
        maxH = Math.max(maxH, o.item.height ?? defaultWallH);
      }
    }
  }
  return maxH;
}

function uniqueSorted(values, min, max) {
  const out = [];
  for (const v of values.map((x) => Math.max(min, Math.min(max, x))).sort((a, b) => a - b)) {
    if (!out.length || v - out[out.length - 1] > 1e-4) out.push(v);
  }
  return out;
}

/**
 * Dựng một bức tường thành lưới ô khớp đỉnh (conforming): mặt tường hai bên, má lỗ cửa, mặt trên,
 * mặt đầu tường. Các ô kề nhau dùng chung đỉnh nên mặt tường liền một mảng (SketchUp gộp được các mặt
 * đồng phẳng, không còn nét thừa kiểu chữ T quanh lỗ cửa), lỗ cửa được "đục" đúng khung.
 */
function addWallMesh(scene, w, ops, wallH, { ghost, startCapFrom, endCapFrom, wallGroup = null }) {
  const len = getWallLength(w);
  // Hốc lõm (type 'recess', depth > 0) lùi mặt tường vào trong; khối lồi (type 'bump', depth < 0) đẩy mặt
  // tường ra ngoài — dựng chung trong lưới mặt tường nên khối lồi liền mặt với tường (không có nét chia)
  const recesses = ops.filter((o) => o.type === 'recess' || o.type === 'bump');
  const openings = ops.filter((o) => o.type !== 'recess' && o.type !== 'bump');
  const S = uniqueSorted([0, len, ...ops.flatMap((o) => [o.s0, o.s1])], 0, len);
  const Z = uniqueSorted([0, wallH, ...ops.flatMap((o) => [o.zBot, o.zTop])], 0, wallH);
  const lastI = S.length - 2;
  const lastJ = Z.length - 2;
  const isOpen = (s, z) => openings.some((o) => s > o.s0 && s < o.s1 && z > o.zBot && z < o.zTop);
  const solid = (i, j) =>
    i >= 0 && j >= 0 && i <= lastI && j <= lastJ && !isOpen((S[i] + S[i + 1]) / 2, (Z[j] + Z[j + 1]) / 2);

  const body = ghost ? MATERIALS.wallGhost : MATERIALS.wall;
  const capMat = ghost ? MATERIALS.wallCapGhost : MATERIALS.wallCap;
  const opts = { ghost, seamless: true };
  const P = (F, s, z) => {
    const p = wallFacePoint(w, F, s, len);
    return [p[0], p[1], z];
  };

  // Pháp tuyến hai mặt tường: mặt 0 (c0→c1) và mặt 1 (c3→c2)
  const [ux, uy] = w.u;
  const nx = -uy;
  const ny = ux;
  const c0 = w.corners[0];
  const c3 = w.corners[3];
  const sgn = (c0[0] - c3[0]) * nx + (c0[1] - c3[1]) * ny >= 0 ? 1 : -1;
  const n0 = [nx * sgn, ny * sgn, 0];
  const n1 = [-n0[0], -n0[1], 0];
  const uPlus = [ux, uy, 0];
  const uMinus = [-ux, -uy, 0];

  // Hốc lõm: mặt tường chứa hốc (0 / 1) theo phía side (+1 / -1 theo pháp tuyến (-uy, ux))
  for (const r of recesses) r.F = r.side === sgn ? 0 : 1;
  const inward = [
    [-n0[0], -n0[1]],
    [-n1[0], -n1[1]],
  ];
  const recessAt = (F, i, j) => {
    if (i < 0 || j < 0 || i > lastI || j > lastJ) return null;
    const sm = (S[i] + S[i + 1]) / 2;
    const zm = (Z[j] + Z[j + 1]) / 2;
    return recesses.find((r) => r.F === F && sm > r.s0 && sm < r.s1 && zm > r.zBot && zm < r.zTop) || null;
  };
  const Q = (F, s, z, d) => {
    const p = wallFacePoint(w, F, s, len);
    return [p[0] + inward[F][0] * d, p[1] + inward[F][1] * d, z];
  };
  // Mặt của hốc thuộc component của khối lõm (click chọn được), còn lại thuộc component Tường
  const inGroup = (g, fn) => {
    if (g) scene.setGroup(g);
    fn();
    if (g) scene.setGroup(wallGroup);
  };

  for (let i = 0; i <= lastI; i++) {
    for (let j = 0; j <= lastJ; j++) {
      if (!solid(i, j)) continue;
      const s0 = S[i];
      const s1 = S[i + 1];
      const z0 = Z[j];
      const z1 = Z[j + 1];
      const ra = [recessAt(0, i, j), recessAt(1, i, j)];
      const dd = [ra[0]?.depth || 0, ra[1]?.depth || 0];
      const q = (F, sv, zv) => Q(F, sv, zv, dd[F]);
      // Mặt cắt ngang chiều dày tường tại s và mặt nằm ngang tại z (đã trừ phần hốc lõm)
      const across = (sv, za, zb) => [q(0, sv, za), q(1, sv, za), q(1, sv, zb), q(0, sv, zb)];
      const flat = (sa, sb, zv) => [q(0, sa, zv), q(0, sb, zv), q(1, sb, zv), q(1, sa, zv)];

      inGroup(ra[0]?.group, () =>
        scene.addFace([q(0, s0, z0), q(0, s1, z0), q(0, s1, z1), q(0, s0, z1)], n0, body, opts)
      );
      inGroup(ra[1]?.group, () =>
        scene.addFace([q(1, s0, z0), q(1, s1, z0), q(1, s1, z1), q(1, s0, z1)], n1, body, opts)
      );

      // Bậc giữa ô này và ô kề nhô ra hơn (má / đáy / trần hốc lõm, hoặc má / đỉnh / đáy khối lồi):
      // mặt bậc quay về phía ô này, thuộc component của khối tạo ra bậc
      for (const F of [0, 1]) {
        const dF = dd[F];
        const step = (ni, nj, build, normal) => {
          if (!solid(ni, nj)) return;
          const rn = recessAt(F, ni, nj);
          const dn = rn?.depth || 0;
          if (dn >= dF - 1e-6) return;
          inGroup(ra[F]?.group || rn?.group, () => scene.addFace(build(dn, dF), normal, body, opts));
        };
        step(i + 1, j, (a, b) => [Q(F, s1, z0, a), Q(F, s1, z0, b), Q(F, s1, z1, b), Q(F, s1, z1, a)], uMinus);
        step(i - 1, j, (a, b) => [Q(F, s0, z0, a), Q(F, s0, z0, b), Q(F, s0, z1, b), Q(F, s0, z1, a)], uPlus);
        step(i, j + 1, (a, b) => [Q(F, s0, z1, a), Q(F, s1, z1, a), Q(F, s1, z1, b), Q(F, s0, z1, b)], [0, 0, -1]);
        step(i, j - 1, (a, b) => [Q(F, s0, z0, a), Q(F, s1, z0, a), Q(F, s1, z0, b), Q(F, s0, z0, b)], [0, 0, 1]);
      }

      // Má lỗ cửa hai bên (ô kề là lỗ mở)
      if (i < lastI && !solid(i + 1, j)) scene.addFace(across(s1, z0, z1), uPlus, body, opts);
      if (i > 0 && !solid(i - 1, j)) scene.addFace(across(s0, z0, z1), uMinus, body, opts);

      // Mặt đầu tường (toàn phần nếu đầu tự do, một phần nếu cao hơn tường nối)
      if (i === 0) {
        const za = Math.max(z0, startCapFrom);
        if (z1 - za > 0.004) scene.addFace(across(0, za, z1), uMinus, body, opts);
      }
      if (i === lastI) {
        const za = Math.max(z0, endCapFrom);
        if (z1 - za > 0.004) scene.addFace(across(len, za, z1), uPlus, body, opts);
      }
      for (const F of [0, 1]) {
        if (dd[F] >= 0) continue;
        const capPart = (sv, from, normal) => {
          const za = Math.max(z0, Math.min(z1, from));
          if (za - z0 > 0.004) {
            inGroup(ra[F].group, () =>
              scene.addFace([Q(F, sv, z0, 0), Q(F, sv, z0, dd[F]), Q(F, sv, za, dd[F]), Q(F, sv, za, 0)], normal, body, opts)
            );
          }
        };
        if (i === 0) capPart(0, startCapFrom, uMinus);
        if (i === lastI) capPart(len, endCapFrom, uPlus);
      }

      // Mặt trên tường / đáy lanh tô / mặt bậu
      if (j === lastJ) scene.addFace(flat(s0, s1, z1), [0, 0, 1], capMat, opts);
      else if (!solid(i, j + 1)) scene.addFace(flat(s0, s1, z1), [0, 0, 1], body, opts);
      if (j > 0 && !solid(i, j - 1)) scene.addFace(flat(s0, s1, z0), [0, 0, -1], body, opts);

      if (!ghost) {
        const foot = [P(0, s0, 0), P(0, s1, 0), P(1, s1, 0), P(1, s0, 0)].map((p) => [p[0], p[1]]);
        scene.addShadow(foot, z0, z1);
      }
    }
  }
}

/**
 * Tọa độ v (trục chiều sâu cục bộ của cửa) tại đường tim tường chủ,
 * để khung cửa / kính nằm giữa chiều dày tường bất kể cửa được đặt sát mép trong hay ngoài.
 */
function getWallCenterV(item, host) {
  if (!host) return 0;
  const nx = -host.u[1];
  const ny = host.u[0];
  const mid = lerp2(host.corners[0], host.corners[3], 0.5);
  const off = (item.x - mid[0]) * nx + (item.y - mid[1]) * ny;
  const rad = ((item.angle || 0) * Math.PI) / 180;
  const vdn = -Math.sin(rad) * nx + Math.cos(rad) * ny;
  if (Math.abs(vdn) < 0.5) return 0;
  return Math.max(-0.6, Math.min(0.6, -off / vdn));
}

/** Tìm tường chứa cửa (để lấy chiều dày & chiều cao tường cho khung cửa). */
function findHostWall(item, walls, defaultThickness) {
  for (const w of walls) {
    const ops = getWallOpenings(w.item, [item], defaultThickness);
    if (ops.length) return w;
  }
  return null;
}

function addWindow(scene, item, host, defaultWallH) {
  const wallH = host?.item.height ?? defaultWallH;
  const [zBot, zTop] = getOpeningZ(item, wallH);
  const [w, h] = getItemSize(item);
  const frame = makeItemFrame(item);
  const t = host ? host.thickness : Math.max(0.08, h);
  const vc = getWallCenterV(item, host);
  const fT = Math.min(0.06, t * 0.5);
  const v0 = vc - fT / 2;
  const v1 = vc + fT / 2;
  const fw = Math.min(0.06, w * 0.08);
  const opts = { shadow: false };

  // Khung bao bằng đúng lỗ đục (không âm vào tường, không có bậu). Các mặt áp vào má tường được bỏ
  // để không có hai mặt trùng nhau (không chập sọc khi xem, không sinh mặt thừa khi xuất SketchUp).
  // Thứ tự cạnh đáy của khối cục bộ: 0 = mặt v0, 1 = mặt u1, 2 = mặt v1, 3 = mặt u0.
  scene.addLocalBox(frame, 0, fw, v0, v1, zBot, zTop, MATERIALS.winFrame, {
    ...opts,
    skipSides: new Set([3]),
    skipTop: true,
    skipBottom: true,
  });
  scene.addLocalBox(frame, w - fw, w, v0, v1, zBot, zTop, MATERIALS.winFrame, {
    ...opts,
    skipSides: new Set([1]),
    skipTop: true,
    skipBottom: true,
  });
  scene.addLocalBox(frame, fw, w - fw, v0, v1, zTop - fw, zTop, MATERIALS.winFrame, {
    ...opts,
    skipSides: new Set([1, 3]),
    skipTop: true,
  });
  scene.addLocalBox(frame, fw, w - fw, v0, v1, zBot, zBot + fw, MATERIALS.winFrame, {
    ...opts,
    skipSides: new Set([1, 3]),
    skipBottom: true,
  });
  // Đố giữa
  scene.addLocalBox(frame, w / 2 - fw / 3, w / 2 + fw / 3, v0, v1, zBot + fw, zTop - fw, MATERIALS.winFrame, {
    ...opts,
    skipTop: true,
    skipBottom: true,
  });
  // Kính (2 mặt đều hiển thị, trong suốt)
  const glassPts = [
    [...frame(fw, vc), zBot + fw],
    [...frame(w - fw, vc), zBot + fw],
    [...frame(w - fw, vc), zTop - fw],
    [...frame(fw, vc), zTop - fw],
  ];
  const rad = ((item.angle || 0) * Math.PI) / 180;
  scene.addFace(glassPts, [-Math.sin(rad), Math.cos(rad), 0], MATERIALS.glass);
}

function addDoor(scene, item, host, defaultWallH) {
  const wallH = host?.item.height ?? defaultWallH;
  const [zBot, zTop] = getOpeningZ(item, wallH);
  const [w] = getItemSize(item);
  const frame = makeItemFrame(item);
  const t = host ? host.thickness : 0.1;
  const vc = host ? getWallCenterV(item, host) : -t / 2;
  const fv0 = vc - t / 2; // mặt tường phía v âm
  const fv1 = vc + t / 2; // mặt tường phía v dương
  const ft = 0.04; // bản khuôn
  const cw = 0.07; // bản nẹp khuôn
  const ct = 0.012; // dày nẹp
  const over = cw - ft; // phần nẹp phủ ra ngoài lên mặt tường
  const opts = { shadow: false };

  // 1. Khuôn cửa: dày đúng bằng tường, áp khít má lỗ đục. Bỏ các mặt áp vào tường và mặt bị nẹp che.
  scene.addLocalBox(frame, 0, ft, fv0, fv1, zBot, zTop, MATERIALS.doorFrame, {
    ...opts,
    skipSides: new Set([0, 2, 3]),
    skipTop: true,
  });
  scene.addLocalBox(frame, w - ft, w, fv0, fv1, zBot, zTop, MATERIALS.doorFrame, {
    ...opts,
    skipSides: new Set([0, 1, 2]),
    skipTop: true,
  });
  scene.addLocalBox(frame, ft, w - ft, fv0, fv1, zTop - ft, zTop, MATERIALS.doorFrame, {
    ...opts,
    skipSides: new Set([0, 1, 2, 3]),
    skipTop: true,
  });

  // 2. Nẹp khuôn hai mặt tường: phủ kín mặt khuôn và lấn ra mặt tường `over`; mặt sau áp tường được bỏ.
  const headTop = Math.min(wallH, zTop + over);
  for (const [nv0, nv1, back] of [
    [fv1 + 0.002, fv1 + ct, 0],
    [fv0 - ct, fv0 - 0.002, 2],
  ]) {
    scene.addLocalBox(frame, -over, ft, nv0, nv1, zBot, zTop - ft, MATERIALS.doorFrame, {
      ...opts,
      skipSides: new Set([back]),
      skipTop: true,
    });
    scene.addLocalBox(frame, w - ft, w + over, nv0, nv1, zBot, zTop - ft, MATERIALS.doorFrame, {
      ...opts,
      skipSides: new Set([back]),
      skipTop: true,
    });
    scene.addLocalBox(frame, -over, w + over, nv0, nv1, zTop - ft, headTop, MATERIALS.doorFrame, {
      ...opts,
      skipSides: new Set([back]),
    });
  }

  // 3. Cánh cửa mở 90° (bản lề ở mép trong khuôn, quét theo trục v từ mặt tường phía mở)
  const leafT = 0.04;
  const leafU = item.doorHingeRight ? w - ft - leafT : ft;
  const lv0 = fv1 + ct;
  const leafLen = Math.max(0.2, w - ft * 2);
  scene.addLocalBox(frame, leafU, leafU + leafT, lv0, lv0 + leafLen, zBot + 0.01, zTop - ft, MATERIALS.doorLeaf);
  // Tay nắm hai phía
  const hz = zBot + Math.min(1.0, (zTop - zBot) * 0.48);
  const hv = lv0 + leafLen - 0.06;
  scene.addLocalBox(frame, leafU - 0.04, leafU, hv - 0.11, hv, hz - 0.02, hz + 0.02, MATERIALS.handle, { shadow: false });
  scene.addLocalBox(frame, leafU + leafT, leafU + leafT + 0.04, hv - 0.11, hv, hz - 0.02, hz + 0.02, MATERIALS.handle, {
    shadow: false,
  });
}

/* ------------------------------------------------------------------ */
/* Nội thất                                                            */
/* ------------------------------------------------------------------ */

const TYPE_HEIGHTS = {
  table: 0.75,
  dining_table: 0.75,
  study_desk: 0.75,
  vanity_table: 0.75,
  chair: 0.85,
  bed: 1.0,
  nightstand: 0.5,
  tv_stand: 0.5,
  shoe_cabinet: 1.0,
  deco_wall: 2.4,
  upper_kitchen: 0.7,
  lower_kitchen: 0.85,
  fridge: 1.8,
  wine_cabinet: 1.9,
  wardrobe: 2.2,
};

function resolveModelHeight(item, cfg) {
  if (item.c != null) return Math.max(0.05, item.c);
  if (item.type === 'stairs') return null;
  const preset = TYPE_HEIGHTS[item.type];
  // Nếu chiều cao danh mục vẫn là mặc định (0.8) thì dùng chiều cao điển hình theo loại
  if (preset && (cfg?.c == null || Math.abs(cfg.c - 0.8) < 1e-6)) return preset;
  return Math.max(0.05, cfg?.c ?? 0.75);
}

function addTableLike(scene, frame, w, h, H, topMat, legMat) {
  const topT = Math.min(0.04, H * 0.08);
  const leg = Math.min(0.05, w * 0.08, h * 0.08);
  const ins = Math.min(0.04, w * 0.05, h * 0.05);
  scene.addLocalBox(frame, 0, w, 0, h, H - topT, H, topMat);
  for (const [u, v] of [
    [ins, ins],
    [w - ins - leg, ins],
    [ins, h - ins - leg],
    [w - ins - leg, h - ins - leg],
  ]) {
    scene.addLocalBox(frame, u, u + leg, v, v + leg, 0, H - topT, legMat, { lineWidth: 0.5, skipTop: true });
  }
}

function addCabinet(scene, frame, w, h, H, z0 = 0, bodyMat = MATERIALS.cabinet) {
  scene.addLocalBox(frame, 0, w, 0, h, z0, z0 + H, bodyMat);
}

function addFurniture(scene, item, defaultWallH) {
  const [w, h] = getItemSize(item);
  const frame = makeItemFrame(item);
  const cfg = getModelConfig(item.type);
  const H = resolveModelHeight(item, cfg);

  if (cfg?.mesh3d?.verts?.length && cfg?.mesh3d?.faces?.length) {
    const verts = cfg.mesh3d.verts.map(([nx, ny, nz]) => {
      const p2 = frame(nx * w, ny * h);
      return [p2[0], p2[1], nz * H];
    });
    const col = [0.32, 0.4, 0.37, 1];
    for (const face of cfg.mesh3d.faces) {
      const pts3 = face.map((idx) => verts[idx]).filter(Boolean);
      if (pts3.length < 3) continue;
      const a = pts3[0], b = pts3[1], c = pts3[2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      scene.addFace(pts3, [nx, ny, nz], MATERIALS.wood);
      for (let i = 0; i < pts3.length; i++) {
        scene.addEdge(pts3[i], pts3[(i + 1) % pts3.length], col);
      }
    }
    return;
  }

  switch (item.type) {
    case 'stairs': {
      const totalH = defaultWallH;
      const steps = Math.max(3, Math.round(h / 0.26));
      const rise = totalH / steps;
      const run = h / steps;
      for (let i = 0; i < steps; i++) {
        scene.addLocalBox(frame, 0, w, i * run, (i + 1) * run, 0, (i + 1) * rise, MATERIALS.step, { lineWidth: 0.6 });
      }
      return;
    }
    case 'bed': {
      const baseH = Math.min(0.32, H * 0.35);
      const matH = Math.min(0.22, H * 0.22);
      const headT = Math.min(0.08, h * 0.06);
      // Khung giường bắt đầu sau đầu giường để hai khối không chồng mặt lên nhau (tránh chập sọc)
      scene.addLocalBox(frame, 0, w, headT, h, 0, baseH, MATERIALS.wood);
      scene.addLocalBox(frame, 0.03, w - 0.03, headT, h - 0.03, baseH, baseH + matH, MATERIALS.fabric);
      scene.addLocalBox(frame, 0, w, 0, headT, 0, H, MATERIALS.woodDark);
      const pw = Math.max(0.2, (w - 0.2) / 2);
      for (const u of w > 1.1 ? [0.07, w - 0.07 - pw] : [(w - pw) / 2]) {
        scene.addLocalBox(frame, u, u + pw, headT + 0.05, headT + 0.4, baseH + matH, baseH + matH + 0.12, MATERIALS.pillow, {
          lineWidth: 0.5,
        });
      }
      return;
    }
    case 'chair': {
      const seatH = Math.min(0.45, H * 0.53);
      const back = Math.min(0.12, h * 0.18);
      const arm = Math.min(0.12, w * 0.16);
      scene.addLocalBox(frame, 0, w, back, h, 0, seatH, MATERIALS.fabric);
      scene.addLocalBox(frame, 0, w, 0, back, 0, H, MATERIALS.fabric);
      if (w > 0.6) {
        scene.addLocalBox(frame, 0, arm, back, h, seatH, seatH + 0.2, MATERIALS.fabric);
        scene.addLocalBox(frame, w - arm, w, back, h, seatH, seatH + 0.2, MATERIALS.fabric);
      }
      return;
    }
    case 'table':
    case 'dining_table':
    case 'study_desk':
      addTableLike(scene, frame, w, h, H, MATERIALS.wood, MATERIALS.woodDark);
      return;
    case 'vanity_table': {
      addTableLike(scene, frame, w, h, H, MATERIALS.wood, MATERIALS.woodDark);
      const mw = Math.min(0.7, w * 0.7);
      scene.addLocalBox(frame, (w - mw) / 2, (w + mw) / 2, 0, 0.03, H, H + 0.8, MATERIALS.mirror, { shadow: false });
      return;
    }
    case 'lower_kitchen': {
      addCabinet(scene, frame, w, h - 0.03, H - 0.04, 0.0, MATERIALS.cabinet);
      scene.addLocalBox(frame, 0, w, 0, h, H - 0.04, H, MATERIALS.counter);
      return;
    }
    case 'upper_kitchen': {
      const z0 = Math.max(1.4, Math.min(defaultWallH - H - 0.1, 1.5));
      addCabinet(scene, frame, w, h, H, z0, MATERIALS.cabinet);
      return;
    }
    case 'fridge':
      addCabinet(scene, frame, w, h, H, 0, MATERIALS.metal);
      scene.addLocalBox(frame, w * 0.8, w * 0.85, h, h + 0.03, H * 0.35, H * 0.85, MATERIALS.black, { shadow: false });
      return;
    case 'tv_stand': {
      addCabinet(scene, frame, w, h, H, 0, MATERIALS.woodDark);
      const tvW = w * 0.68;
      const tvH = tvW * 0.56;
      scene.addLocalBox(frame, (w - tvW) / 2, (w + tvW) / 2, h * 0.3, h * 0.3 + 0.05, H + 0.08, H + 0.08 + tvH, MATERIALS.black);
      scene.addLocalBox(frame, w * 0.45, w * 0.55, h * 0.2, h * 0.5, H, H + 0.08, MATERIALS.black, { shadow: false });
      return;
    }
    case 'wardrobe':
    case 'wine_cabinet':
    case 'shoe_cabinet':
    case 'nightstand':
      addCabinet(scene, frame, w, h, H, 0, item.type === 'wine_cabinet' ? MATERIALS.woodDark : MATERIALS.wood);
      return;
    case 'deco_wall':
      addCabinet(scene, frame, w, h, H, 0, MATERIALS.cabinetDark);
      return;
    default:
      addCabinet(scene, frame, w, h, H, 0, MATERIALS.generic);
  }
}

/* ------------------------------------------------------------------ */
/* Vẽ                                                                  */
/* ------------------------------------------------------------------ */

function fillPolygon(ctx, pts) {
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function drawGround(ctx, cam, bounds, pad) {
  const [minX, minY, maxX, maxY] = bounds;
  const x0 = Math.floor(minX - pad);
  const y0 = Math.floor(minY - pad);
  const x1 = Math.ceil(maxX + pad);
  const y1 = Math.ceil(maxY + pad);

  const plate = projectPolygon(cam, [
    [x0, y0, 0],
    [x1, y0, 0],
    [x1, y1, 0],
    [x0, y1, 0],
  ]);
  if (!plate) return;

  ctx.save();
  ctx.beginPath();
  fillPolygon(ctx, plate);
  ctx.fillStyle = '#f3f6f4';
  ctx.fill();
  ctx.clip();

  ctx.lineWidth = 0.8;
  const line = (a, b, major) => {
    const seg = clipNear([cam.toCam(...a), cam.toCam(...b)], cam.camDist - NEAR);
    if (seg.length < 2) return;
    const p = cam.toScreen(seg[0]);
    const q = cam.toScreen(seg[1]);
    ctx.strokeStyle = major ? 'rgba(170, 195, 186, 0.6)' : 'rgba(205, 220, 214, 0.45)';
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(q[0], q[1]);
    ctx.stroke();
  };
  for (let gx = x0; gx <= x1; gx++) line([gx, y0, 0], [gx, y1, 0], gx % 5 === 0);
  for (let gy = y0; gy <= y1; gy++) line([x0, gy, 0], [x1, gy, 0], gy % 5 === 0);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  fillPolygon(ctx, plate);
  ctx.strokeStyle = '#d3dfda';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawShadows(ctx, cam, shadows) {
  if (!shadows.length) return;
  ctx.save();
  ctx.beginPath();
  for (const hull of shadows) {
    let pts = projectPolygon(
      cam,
      hull.map(([x, y]) => [x, y, 0])
    );
    if (!pts) continue;
    // Cùng chiều quay để vùng chồng lấn được hợp nhất (nonzero) thay vì đậm dần
    if (signedArea2(pts) < 0) pts = pts.reverse();
    fillPolygon(ctx, pts);
  }
  ctx.fillStyle = 'rgba(37, 66, 59, 0.11)';
  ctx.fill('nonzero');
  ctx.restore();
}

/** La bàn nhỏ ở góc: mũi tên chỉ hướng trục -Y của bản vẽ (phía "trên" mặt bằng). */
function drawCompass(ctx, viewport, yawDeg, pitchDeg) {
  const r = 22;
  const cx = viewport.width - r - 18;
  // Điện thoại ngang: nút khối tường nằm ngang ở góc phải trên — hạ la bàn xuống dưới
  const cy = r + 18 + (document.getElementById('sheet')?.classList.contains('is-short') ? 48 : 0);
  const yaw = (yawDeg * Math.PI) / 180;
  const squash = Math.max(0.25, Math.cos((pitchDeg * Math.PI) / 180));
  const dir = (dx, dy) => {
    const x1 = dx * Math.cos(yaw) - dy * Math.sin(yaw);
    const y1 = dx * Math.sin(yaw) + dy * Math.cos(yaw);
    return [cx + x1 * r, cy + y1 * r * squash];
  };

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, r + 6, (r + 6) * squash, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.fill();
  ctx.strokeStyle = '#d3dfda';
  ctx.lineWidth = 1;
  ctx.stroke();

  const tip = dir(0, -0.85);
  const tail = dir(0, 0.85);
  const left = dir(-0.28, 0);
  const right = dir(0.28, 0);
  ctx.beginPath();
  ctx.moveTo(tip[0], tip[1]);
  ctx.lineTo(left[0], left[1]);
  ctx.lineTo(right[0], right[1]);
  ctx.closePath();
  ctx.fillStyle = COLORS.strokeActive;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(tail[0], tail[1]);
  ctx.lineTo(left[0], left[1]);
  ctx.lineTo(right[0], right[1]);
  ctx.closePath();
  ctx.fillStyle = '#c2d4cd';
  ctx.fill();

  const label = dir(0, -1.45);
  ctx.fillStyle = COLORS.textDefault;
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('B', label[0], label[1]);
  ctx.restore();
}


function drawViewHint(ctx, viewport, view) {
  const text = `Xoay ${Math.round(((view.yaw % 360) + 360) % 360)}° · Nghiêng ${Math.round(view.pitch)}°`;
  ctx.save();
  ctx.font = '500 11px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(37, 66, 59, 0.6)';
  ctx.fillText(text, viewport.width - 14, viewport.height - 12);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Nét cạnh tường                                                      */
/* ------------------------------------------------------------------ */

/** Đầu tường nối thẳng hàng với một tường khác (không có nếp gấp => không vẽ nét đứng ở đó). */
function isCollinearJoin(w, walls, atEnd) {
  const p = atEnd ? [w.item.a, w.item.b] : [w.item.x, w.item.y];
  for (const o of walls) {
    if (o === w) continue;
    for (const q of [
      [o.item.x, o.item.y],
      [o.item.a, o.item.b],
    ]) {
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.005) continue;
      if (Math.abs(w.u[0] * o.u[1] - w.u[1] * o.u[0]) < 0.02) return true;
    }
  }
  return false;
}

/**
 * Sinh đúng các nét cạnh thật của một bức tường: viền trên/dưới hai mặt, nét đứng ở đầu tường,
 * viền quanh lỗ cửa và nét ngang chiều dày ở mép lỗ / đầu tường tự do.
 * Không sinh nét ở chỗ ghép các mảnh tường với nhau, nên mặt tường luôn liền mạch.
 */
function addWallEdges(scene, w, ops, wallH, walls, startCapFrom = 0, endCapFrom = 0, blocks = []) {
  const len = getWallLength(w);
  // Dấu mặt 0 theo pháp tuyến (-uy, ux) — để quy đổi side (+1 / -1) của khối sang mặt 0 / 1
  const edgeSgn = (() => {
    const [eux, euy] = w.u;
    const c0 = w.corners[0];
    const c3 = w.corners[3];
    return (c0[0] - c3[0]) * -euy + (c0[1] - c3[1]) * eux >= 0 ? 1 : -1;
  })();
  const P = (face, s, z) => {
    const p = wallFacePoint(w, face, s, len);
    return [p[0], p[1], z];
  };
  const line = (a, b) => scene.addEdge(a, b, WALL_EDGE);
  const startStraight = !w.drawStartCap && isCollinearJoin(w, walls, false);
  const endStraight = !w.drawEndCap && isCollinearJoin(w, walls, true);

  for (const F of [0, 1]) {
    // Đoạn đỉnh tường bị khối lồi cao tới đỉnh phủ qua thì không vẽ (mặt trên liền nhau)
    const cover = (blocks || [])
      .filter((b) => b.type === 'bump' && (b.F ?? (b.side === edgeSgn ? 0 : 1)) === F && b.zTop >= wallH - 0.002)
      .map((b) => [b.s0, b.s1])
      .sort((x, y) => x[0] - y[0]);
    let topCur = 0;
    for (const [b0, b1] of cover) {
      if (b0 > topCur) line(P(F, topCur, wallH), P(F, b0, wallH));
      topCur = Math.max(topCur, b1);
    }
    if (topCur < len) line(P(F, topCur, wallH), P(F, len, wallH));

    // Chân tường: ngắt tại các lỗ mở chạm sàn (cửa đi)
    let cur = 0;
    for (const op of ops) {
      if (op.zBot > 0.01) continue;
      if (op.s0 > cur) line(P(F, cur, 0), P(F, op.s0, 0));
      cur = Math.max(cur, op.s1);
    }
    if (cur < len) line(P(F, cur, 0), P(F, len, 0));

    // Nét đứng ở đầu tường; nối thẳng hàng với tường thấp hơn thì chỉ phần nhô cao hơn
    if (!startStraight) line(P(F, 0, 0), P(F, 0, wallH));
    else if (startCapFrom < wallH - 0.005) line(P(F, 0, startCapFrom), P(F, 0, wallH));
    if (!endStraight) line(P(F, len, 0), P(F, len, wallH));
    else if (endCapFrom < wallH - 0.005) line(P(F, len, endCapFrom), P(F, len, wallH));

    for (const op of ops) {
      line(P(F, op.s0, op.zBot), P(F, op.s0, op.zTop));
      line(P(F, op.s1, op.zBot), P(F, op.s1, op.zTop));
      if (op.zTop < wallH - 0.01) line(P(F, op.s0, op.zTop), P(F, op.s1, op.zTop));
      if (op.zBot > 0.01) line(P(F, op.s0, op.zBot), P(F, op.s1, op.zBot));
    }
  }

  const across = (s, z) => line(P(0, s, z), P(1, s, z));
  if (startCapFrom < wallH - 0.005) {
    across(0, startCapFrom);
    across(0, wallH);
  }
  if (endCapFrom < wallH - 0.005) {
    across(len, endCapFrom);
    across(len, wallH);
  }
  for (const op of ops) {
    across(op.s0, op.zBot);
    across(op.s1, op.zBot);
    if (op.zTop < wallH - 0.01) {
      across(op.s0, op.zTop);
      across(op.s1, op.zTop);
    }
  }
}

/** Nét viền hốc lõm: khung miệng hốc trên mặt tường, khung đáy hốc và 4 cạnh chiều sâu. */
function addRecessEdges(scene, w, recesses) {
  if (!recesses.length) return;
  const len = getWallLength(w);
  const [ux, uy] = w.u;
  const nx = -uy;
  const ny = ux;
  const c0 = w.corners[0];
  const c3 = w.corners[3];
  const sgn = (c0[0] - c3[0]) * nx + (c0[1] - c3[1]) * ny >= 0 ? 1 : -1;
  for (const r of recesses) {
    const F = r.side === sgn ? 0 : 1;
    const out = F === 0 ? [nx * sgn, ny * sgn] : [-nx * sgn, -ny * sgn];
    const Q = (sv, z, d) => {
      const p = wallFacePoint(w, F, sv, len);
      return [p[0] - out[0] * d, p[1] - out[1] * d, z];
    };
    const line = (a, b) => scene.addEdge(a, b, WALL_EDGE);
    const isBump = r.depth < 0;
    // Đầu khối lồi áp sát tường vuông góc (chạm mép mặt tường): liền với tường đó, bỏ nét ở đầu này
    const along = (p) => (p[0] - w.item.x) * ux + (p[1] - w.item.y) * uy;
    const fa = Math.min(along(wallFacePoint(w, F, 0, len)), along(wallFacePoint(w, F, len, len)));
    const fb = Math.max(along(wallFacePoint(w, F, 0, len)), along(wallFacePoint(w, F, len, len)));
    const joined = (sv) => isBump && (Math.abs(sv - fa) < 0.006 || Math.abs(sv - fb) < 0.006);
    for (const d of [0, r.depth]) {
      const atFace = d === 0;
      if (!(isBump && atFace && r.zBot <= 0.002)) line(Q(r.s0, r.zBot, d), Q(r.s1, r.zBot, d));
      if (!(atFace && joined(r.s1))) line(Q(r.s1, r.zBot, d), Q(r.s1, r.zTop, d));
      if (!(isBump && atFace && r.zTop >= (r.wallH ?? Infinity) - 0.002)) line(Q(r.s1, r.zTop, d), Q(r.s0, r.zTop, d));
      if (!(atFace && joined(r.s0))) line(Q(r.s0, r.zTop, d), Q(r.s0, r.zBot, d));
    }
    for (const [sv, z] of [[r.s0, r.zBot], [r.s1, r.zBot], [r.s1, r.zTop], [r.s0, r.zTop]]) {
      if (joined(sv)) continue;
      line(Q(sv, z, 0), Q(sv, z, r.depth));
    }
  }
}

/* ------------------------------------------------------------------ */
/* WebGL: bộ đệm độ sâu thật => mọi mặt / cạnh luôn che khuất đúng     */
/* ------------------------------------------------------------------ */

const VERT_SRC = `
attribute vec3 aPos;
attribute vec4 aColor;
uniform vec2 uCenter;
uniform vec4 uRot;      // cosYaw, sinYaw, cosPitch, sinPitch
uniform float uCamDist;
uniform float uScale;
uniform vec2 uScreen;   // tâm phối cảnh trên màn hình (px CSS)
uniform vec2 uSize;     // kích thước khung nhìn (px CSS)
uniform vec2 uDepth;    // hệ số ánh xạ độ sâu A, B
varying vec4 vColor;
void main() {
  float dx = aPos.x - uCenter.x;
  float dy = aPos.y - uCenter.y;
  float x1 = dx * uRot.x - dy * uRot.y;
  float y1 = dx * uRot.y + dy * uRot.x;
  float y2 = y1 * uRot.z - aPos.z * uRot.w;
  float z2 = y1 * uRot.w + aPos.z * uRot.z;
  float d = uCamDist - z2;
  float k = uScale * uCamDist;
  gl_Position = vec4(
    (2.0 * uScreen.x / uSize.x - 1.0) * d + 2.0 * x1 * k / uSize.x,
    (1.0 - 2.0 * uScreen.y / uSize.y) * d - 2.0 * y2 * k / uSize.y,
    uDepth.x * d + uDepth.y,
    d
  );
  vColor = aColor;
}`;

const FRAG_SRC = `
precision mediump float;
varying vec4 vColor;
void main() {
  gl_FragColor = vec4(vColor.rgb * vColor.a, vColor.a);
}`;

const LINE_VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aOther;
attribute float aSide;
attribute vec4 aColor;
uniform vec2 uCenter;
uniform vec4 uRot;
uniform float uCamDist;
uniform float uScale;
uniform vec2 uScreen;
uniform vec2 uSize;
uniform vec2 uDepth;
uniform float uLineWidth;
varying vec4 vColor;
vec4 projPt(vec3 p) {
  float dx = p.x - uCenter.x;
  float dy = p.y - uCenter.y;
  float x1 = dx * uRot.x - dy * uRot.y;
  float y1 = dx * uRot.y + dy * uRot.x;
  float y2 = y1 * uRot.z - p.z * uRot.w;
  float z2 = y1 * uRot.w + p.z * uRot.z;
  float d = max(0.05, uCamDist - z2);
  float k = uScale * uCamDist;
  return vec4(
    (2.0 * uScreen.x / uSize.x - 1.0) * d + 2.0 * x1 * k / uSize.x,
    (1.0 - 2.0 * uScreen.y / uSize.y) * d - 2.0 * y2 * k / uSize.y,
    uDepth.x * d + uDepth.y,
    d
  );
}
void main() {
  vec4 ca = projPt(aPos);
  vec4 cb = projPt(aOther);
  vec2 sa = (ca.xy / ca.w) * uSize * 0.5;
  vec2 sb = (cb.xy / cb.w) * uSize * 0.5;
  vec2 diff = sb - sa;
  float len = length(diff);
  vec2 dir = len > 1e-4 ? diff / len : vec2(1.0, 0.0);
  vec2 perp = vec2(-dir.y, dir.x);
  ca.xy += perp * aSide * (uLineWidth * 0.5) * (2.0 / uSize) * ca.w;
  gl_Position = ca;
  vColor = aColor;
}`;

let glState; // undefined: chưa khởi tạo, null: không hỗ trợ WebGL

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}

function getGL() {
  if (glState !== undefined) return glState;
  glState = null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', {
      antialias: true,
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));

    const uniforms = {};
    for (const name of ['uCenter', 'uRot', 'uCamDist', 'uScale', 'uScreen', 'uSize', 'uDepth']) {
      uniforms[name] = gl.getUniformLocation(prog, name);
    }

    const lineProg = gl.createProgram();
    gl.attachShader(lineProg, compileShader(gl, gl.VERTEX_SHADER, LINE_VERT_SRC));
    gl.attachShader(lineProg, compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(lineProg);
    if (!gl.getProgramParameter(lineProg, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(lineProg));

    const lineUniforms = {};
    for (const name of ['uCenter', 'uRot', 'uCamDist', 'uScale', 'uScreen', 'uSize', 'uDepth', 'uLineWidth']) {
      lineUniforms[name] = gl.getUniformLocation(lineProg, name);
    }

    canvas.addEventListener('webglcontextlost', () => {
      glState = undefined;
    });
    glState = {
      canvas,
      gl,
      prog,
      uniforms,
      aPos: gl.getAttribLocation(prog, 'aPos'),
      aColor: gl.getAttribLocation(prog, 'aColor'),
      lineProg,
      lineUniforms,
      lineAttr: {
        pos: gl.getAttribLocation(lineProg, 'aPos'),
        other: gl.getAttribLocation(lineProg, 'aOther'),
        side: gl.getAttribLocation(lineProg, 'aSide'),
        color: gl.getAttribLocation(lineProg, 'aColor'),
      },
      buffer: gl.createBuffer(),
    };
  } catch (err) {
    console.warn('Không khởi tạo được WebGL cho chế độ 3D, dùng Canvas 2D thay thế.', err);
    glState = null;
  }
  return glState;
}

function shadeFactor(normal, doubleSided) {
  const d = normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2];
  return AMBIENT + DIFFUSE * Math.max(0, doubleSided ? Math.abs(d) : d);
}

/** Tam giác hóa (quạt) các mặt lồi của một lượt vẽ thành mảng đỉnh [x y z r g b a]. */
function buildTriangleData(polys) {
  let count = 0;
  for (const p of polys) count += (p.pts.length - 2) * 3;
  const data = new Float32Array(count * 7);
  let o = 0;
  for (const p of polys) {
    const m = p.material;
    const k = shadeFactor(p.normal, p.pass === 'glass') / 255;
    const r = Math.min(1, m.rgb[0] * k);
    const g = Math.min(1, m.rgb[1] * k);
    const b = Math.min(1, m.rgb[2] * k);
    const pts = p.pts;
    for (let i = 1; i < pts.length - 1; i++) {
      for (const v of [pts[0], pts[i], pts[i + 1]]) {
        data[o++] = v[0];
        data[o++] = v[1];
        data[o++] = v[2];
        data[o++] = r;
        data[o++] = g;
        data[o++] = b;
        data[o++] = m.alpha;
      }
    }
  }
  return data;
}

function buildThickLineData(edges, cam) {
  const limit = cam.camDist - NEAR;
  const clipEdges = [];
  for (const e of edges) {
    const za = cam.toCam(e.a[0], e.a[1], e.a[2])[2];
    const zb = cam.toCam(e.b[0], e.b[1], e.b[2])[2];
    if (za > limit && zb > limit) continue;
    let a = e.a;
    let b = e.b;
    if (za > limit) {
      const t = (limit - za) / (zb - za);
      a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    } else if (zb > limit) {
      const t = (limit - zb) / (za - zb);
      b = [b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t, b[2] + (a[2] - b[2]) * t];
    }
    clipEdges.push({ a, b, color: e.color });
  }
  const stride = 11;
  const data = new Float32Array(clipEdges.length * 6 * stride);
  let o = 0;
  const pushV = (p, other, side, c) => {
    data[o++] = p[0]; data[o++] = p[1]; data[o++] = p[2];
    data[o++] = other[0]; data[o++] = other[1]; data[o++] = other[2];
    data[o++] = side;
    data[o++] = c[0]; data[o++] = c[1]; data[o++] = c[2]; data[o++] = c[3];
  };
  for (const e of clipEdges) {
    pushV(e.a, e.b, -1, e.color);
    pushV(e.a, e.b, 1, e.color);
    pushV(e.b, e.a, -1, e.color);
    pushV(e.a, e.b, 1, e.color);
    pushV(e.b, e.a, -1, e.color);
    pushV(e.b, e.a, 1, e.color);
  }
  return data;
}

function renderWithGL(scene, cam, viewport) {
  const ctx3 = getGL();
  if (!ctx3) return null;
  const { canvas, gl, prog, uniforms, aPos, aColor, lineProg, lineUniforms, lineAttr, buffer } = ctx3;
  if (gl.isContextLost()) return null;

  const dpr = window.devicePixelRatio || 1;
  const pw = Math.max(1, Math.round(viewport.width * dpr));
  const ph = Math.max(1, Math.round(viewport.height * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }

  gl.viewport(0, 0, pw, ph);
  gl.clearColor(0, 0, 0, 0);
  gl.clearDepth(1);
  gl.colorMask(true, true, true, true);
  gl.depthMask(true);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  gl.useProgram(prog);
  const near = Math.max(0.5, cam.camDist * 0.15);
  const far = cam.camDist * 2.5 + 20;
  const depthA = (far + near) / (far - near);
  const depthB = (-2 * far * near) / (far - near);
  gl.uniform2f(uniforms.uCenter, cam.center[0], cam.center[1]);
  gl.uniform4f(uniforms.uRot, cam.cosY, cam.sinY, cam.cosP, cam.sinP);
  gl.uniform1f(uniforms.uCamDist, cam.camDist);
  gl.uniform1f(uniforms.uScale, cam.scale);
  gl.uniform2f(uniforms.uScreen, cam.screenCenter[0], cam.screenCenter[1]);
  gl.uniform2f(uniforms.uSize, viewport.width, viewport.height);
  gl.uniform2f(uniforms.uDepth, depthA, depthB);

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(aPos);
  gl.enableVertexAttribArray(aColor);

  const drawData = (mode, data) => {
    if (!data.length) return;
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 28, 0);
    gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, 28, 12);
    gl.drawArrays(mode, 0, data.length / 7);
  };

  const opaque = buildTriangleData(scene.polys.filter((p) => p.pass === 'opaque'));
  const glass = buildTriangleData(scene.polys.filter((p) => p.pass === 'glass'));
  const ghost = buildTriangleData(scene.polys.filter((p) => p.pass === 'ghost'));
  const thickLines = buildThickLineData(scene.edges, cam);

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.CULL_FACE);
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(1.5, 3);

  // 1. Khối đặc
  gl.disable(gl.BLEND);
  drawData(gl.TRIANGLES, opaque);

  // 2. Nét cạnh (độ dày theo pt, bị che đúng theo độ sâu)
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  if (thickLines.length) {
    gl.useProgram(lineProg);
    gl.uniform2f(lineUniforms.uCenter, cam.center[0], cam.center[1]);
    gl.uniform4f(lineUniforms.uRot, cam.cosY, cam.sinY, cam.cosP, cam.sinP);
    gl.uniform1f(lineUniforms.uCamDist, cam.camDist);
    gl.uniform1f(lineUniforms.uScale, cam.scale);
    gl.uniform2f(lineUniforms.uScreen, cam.screenCenter[0], cam.screenCenter[1]);
    gl.uniform2f(lineUniforms.uSize, viewport.width, viewport.height);
    gl.uniform2f(lineUniforms.uDepth, depthA, depthB);
    gl.uniform1f(lineUniforms.uLineWidth, Math.max(0.6, Math.min(4.5, (state.settings?.modelEdgePt ?? 1) * (4 / 3))));
    gl.bufferData(gl.ARRAY_BUFFER, thickLines, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(lineAttr.pos);
    gl.enableVertexAttribArray(lineAttr.other);
    gl.enableVertexAttribArray(lineAttr.side);
    gl.enableVertexAttribArray(lineAttr.color);
    gl.vertexAttribPointer(lineAttr.pos, 3, gl.FLOAT, false, 44, 0);
    gl.vertexAttribPointer(lineAttr.other, 3, gl.FLOAT, false, 44, 12);
    gl.vertexAttribPointer(lineAttr.side, 1, gl.FLOAT, false, 44, 24);
    gl.vertexAttribPointer(lineAttr.color, 4, gl.FLOAT, false, 44, 28);
    gl.drawArrays(gl.TRIANGLES, 0, thickLines.length / 11);
    gl.disableVertexAttribArray(lineAttr.other);
    gl.disableVertexAttribArray(lineAttr.side);
    gl.useProgram(prog);
    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aColor);
  }

  // 3. Kính trong suốt
  drawData(gl.TRIANGLES, glass);

  // 4. Tường mờ phía trước: ghi độ sâu trước, rồi chỉ phủ màu lớp gần nhất
  //    => mỗi điểm ảnh chỉ mờ một lần, không lộ các mặt / nét khuất phía sau tường mờ.
  if (ghost.length) {
    // Đẩy tường mờ lùi sâu hơn một chút: nội thất kê sát tường (mặt trùng mặt tường) không bị chập sọc
    gl.polygonOffset(2, 8);
    gl.colorMask(false, false, false, false);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    drawData(gl.TRIANGLES, ghost);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    drawData(gl.TRIANGLES, ghost);
  }

  gl.depthMask(true);
  gl.disable(gl.POLYGON_OFFSET_FILL);
  return canvas;
}

/** Phương án dự phòng khi trình duyệt không hỗ trợ WebGL: thuật toán họa sĩ trên Canvas 2D. */
function renderWithCanvas2D(ctx, scene, cam) {
  const list = [];
  for (const p of scene.polys) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const v of p.pts) {
      cx += v[0];
      cy += v[1];
      cz += v[2];
    }
    const n = p.pts.length;
    const toCam = [cam.position[0] - cx / n, cam.position[1] - cy / n, cam.position[2] - cz / n];
    const facing = toCam[0] * p.normal[0] + toCam[1] * p.normal[1] + toCam[2] * p.normal[2];
    if (facing <= 1e-6 && p.pass !== 'glass') continue;
    const screen = projectPolygon(cam, p.pts);
    if (!screen) continue;
    const shade = shadeColor(p.material, facing < 0 ? p.normal.map((c) => -c) : p.normal);
    list.push({
      screen,
      depth: Math.hypot(...toCam),
      fill: shade.fill,
      stroke: p.seamless || p.pass === 'ghost' ? null : shade.stroke,
    });
  }
  list.sort((a, b) => b.depth - a.depth);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(0.5, Math.min(4, (state.settings?.modelEdgePt ?? 1) * (4 / 3)));
  for (const f of list) {
    ctx.beginPath();
    fillPolygon(ctx, f.screen);
    ctx.fillStyle = f.fill;
    ctx.fill();
    if (f.stroke) {
      ctx.strokeStyle = f.stroke;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Chiều cao chữ dim trong không gian 3D (mét). */
const DIM_TEXT_H = 0.14;
/** Khoảng cách giữa dim chi tiết (tầng 1) và dim tổng (tầng 2). */
const DIM_TIER_GAP = 0.36;

/**
 * Dim tường dạng 3D, nằm ngang trên mặt phẳng song song Oxy tại cao độ đỉnh tường — cùng quy tắc với dim
 * trên mặt bằng: phía kéo dim (hướng ra ngoài hoặc đảo khi `dimFlip`), chân dim từ mặt tường phía đó,
 * tầng 1 là dim chi tiết theo lỗ cửa (nếu có), tầng 2 là dim tổng; đầu mút theo cài đặt (slash / arrow / dot).
 * Dùng chung cho chế độ xem 3D và tệp xuất SketchUp.
 * Trả về { lines: [[p, q]…], texts: [{ text, pos, dir, up, height }…] } (tọa độ thế giới, mét).
 */
export function buildWallDims3D(items) {
  // alt: dim của các tường bị chồng lên dim tường khác (vẽ bằng màu dim 2)
  const out = { lines: [], texts: [], fills: [], alt: { lines: [], texts: [], fills: [] }, altWalls: new Set() };
  const perWall = [];
  const settings = state.settings;
  if (!settings.showDims || !isLayerVisible('Tường')) return out;
  const planItems = items.filter((it) => it.type !== 'wall_item');
  const defaultThickness = settings.wallThickness;
  const defaultWallH = settings.wallHeight;
  const endpoint = settings.dimEndpoint || 'slash';
  const textOff =
    settings.dimTextPos === 'center' ? 0 : (settings.dimTextPos === 'inside' ? -1 : 1) * (0.06 + DIM_TEXT_H / 2);
  const tick = 0.05;

  // Gom các tường liên thông (chạm/giao nhau) thành từng khối nhà/phòng độc lập
  // để hai phòng tách rời không nhận nhầm khoảng sân ở giữa là "bên trong".
  const wallComp = new Map();
  const wallList = planItems.map((it, idx) => (it.type === 'wall' ? { it, idx } : null)).filter(Boolean);
  const segDist = (p, w) => {
    const wx = w.a - w.x, wy = w.b - w.y;
    const l2 = wx * wx + wy * wy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - w.x) * wx + (p[1] - w.y) * wy) / l2));
    return Math.hypot(p[0] - (w.x + wx * t), p[1] - (w.y + wy * t));
  };
  const wallsTouch = (a, b) =>
    segDist([a.x, a.y], b) < 0.08 || segDist([a.a, a.b], b) < 0.08 ||
    segDist([b.x, b.y], a) < 0.08 || segDist([b.a, b.b], a) < 0.08;
  let compId = 0;
  for (const w of wallList) {
    if (wallComp.has(w.idx)) continue;
    const cid = compId++;
    const q = [w];
    wallComp.set(w.idx, cid);
    while (q.length) {
      const cur = q.shift();
      for (const nxt of wallList) {
        if (!wallComp.has(nxt.idx) && wallsTouch(cur.it, nxt.it)) {
          wallComp.set(nxt.idx, cid);
          q.push(nxt);
        }
      }
    }
  }

  const isTopView = state.viewMode === 'top';
  const coplanarGroups = getCoplanarWallDimGroups(planItems, defaultThickness);
  for (const group of coplanarGroups) {
    const wall = group.wall;
    const myComp = wallComp.get(group.repIndex);
    const dx = wall.a - wall.x;
    const dy = wall.b - wall.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) continue;
    const ux = dx / len;
    const uy = dy / len;
    // Dim của riêng tường này (đường chính mains dùng để phát hiện chồng dim với tường khác)
    const wo = { wall: items[group.repIndex] || wall, lines: [], texts: [], fills: [], mains: [], boxes: [] };
    const baseSign = getOutwardWallSign(wall, planItems);
    const mainSign = wall.dimFlip ? -baseSign : baseSign;
    // Ghi dim cho một bên tường (sign); bên còn lại chỉ ghi khi có khối lồi / lõm ở bên đó
    const emitSide = (sign, show = { seg: true, total: true }) => {
      const nx = -uy * sign;
      const ny = ux * sign;
      const t = wall.thickness ?? defaultThickness;
      const isOppositeSideOfBody = (wall.align === 'outer' && sign < 0) || (wall.align === 'inner' && sign > 0);
      const bodyOffset = isOppositeSideOfBody ? t : wall.align === 'center' || !wall.align ? t / 2 : 0;
      const gap = bodyOffset + Math.max(0, settings.dimOffset ?? 0) + getWallSideBumpDepth(wall, planItems, sign, defaultThickness);
      const tier1 = gap + 0.25 + (wall.dimOffsetAdj?.[sign] ?? 0);
      const extOver = 0.05;
      // Top View: ngoài tổng thể tường để trên nóc, trong (phần còn lại) để dưới sàn
      const rayStart = [
        (wall.x + wall.a) / 2 + nx * (bodyOffset + 0.05),
        (wall.y + wall.b) / 2 + ny * (bodyOffset + 0.05),
      ];
      let hitsOtherWall = false;
      for (const [owIdx, ow] of planItems.entries()) {
        if (ow.type !== 'wall') continue;
        if (myComp != null && wallComp.get(owIdx) !== myComp) continue;
        // Không tính các đoạn tường cùng nằm trong nhóm nối thẳng với `wall`
        if (group.memberIndices.includes(owIdx)) continue;
        const odx = ow.a - ow.x;
        const ody = ow.b - ow.y;
        const den = nx * ody - ny * odx;
        if (Math.abs(den) < 1e-6) continue;
        const qx = ow.x - rayStart[0];
        const qy = ow.y - rayStart[1];
        const tHit = (qx * ody - qy * odx) / den;
        const uHit = (qx * ny - qy * nx) / den;
        if (tHit > 0.02 && uHit >= -0.05 && uHit <= 1.05) {
          hitsOtherWall = true;
          break;
        }
      }
      const z = isTopView && hitsOtherWall ? 0.02 : (wall.height ?? defaultWallH) + 0.002;
      const P = (s, d) => [wall.x + ux * s + nx * d, wall.y + uy * s + ny * d, z];
      // Điểm theo hệ cục bộ của đầu mút: a dọc tường, b theo pháp tuyến "màn hình" (-uy, ux) như renderer 2D
      const L = (p, a, b) => [p[0] + ux * a - uy * b, p[1] + uy * a + ux * b, z];
  
      const addEndpoint = (p, isEnd) => {
        if (endpoint === 'none') return;
        if (endpoint === 'dot') {
          // Chấm tròn đặc: đa giác tô kín (viền giữ để nét in rõ)
          const r = 0.025;
          const ring = [];
          for (let i = 0; i < 12; i++) {
            const a0 = (i / 12) * Math.PI * 2;
            ring.push(L(p, Math.cos(a0) * r, Math.sin(a0) * r));
          }
          wo.fills.push(ring);
          ring.forEach((q, i) => wo.lines.push([q, ring[(i + 1) % ring.length]]));
        } else if (endpoint === 'arrow') {
          const dir = isEnd ? -1 : 1;
          const b1 = L(p, dir * tick * 1.4, -tick * 0.55);
          const b2 = L(p, dir * tick * 1.4, tick * 0.55);
          wo.fills.push([p, b1, b2]);
          wo.lines.push([p, b1], [b1, b2], [b2, p]);
        } else {
          wo.lines.push([L(p, -tick * 0.65, tick * 0.65), L(p, tick * 0.65, -tick * 0.65)]);
        }
      };
  
      const addSegment = (s0, s1, dist) => {
        if (s1 - s0 < 0.01) return;
        const p1 = P(s0, dist);
        const p2 = P(s1, dist);
        // Chân dim gom theo vị trí: các đoạn kề nhau / tầng 1 & tầng 2 dùng chung một nét (không chồng nét)
        for (const s of [s0, s1]) {
          const key = s.toFixed(4);
          // Đầu mút chấm tròn: chân dim dừng ở chấm
          ext.set(key, { s, d: Math.max(ext.get(key)?.d ?? 0, dist + (endpoint === 'dot' ? 0 : extOver)) });
        }
        wo.lines.push([p1, p2]);
        wo.mains.push([p1, p2]);
        addEndpoint(p1, false);
        addEndpoint(p2, true);
        // Chữ đọc xuôi như trên mặt bằng (không lộn ngược)
        let tdx = ux;
        let tdy = uy;
        const ang = Math.atan2(uy, ux);
        if (ang > Math.PI / 2 || ang < -Math.PI / 2) {
          tdx = -ux;
          tdy = -uy;
        }
        const label = formatLength(s1 - s0, settings);
        const pos = P((s0 + s1) / 2, dist + textOff);
        wo.texts.push({ text: label, pos, dir: [tdx, tdy, 0], up: [tdy, -tdx, 0], height: DIM_TEXT_H });
        // Khung chữ (gần đúng) để phát hiện chữ dim đè nhau
        wo.boxes.push({ c: [pos[0], pos[1]], u: [tdx, tdy], hw: (label.length * 0.6 * DIM_TEXT_H) / 2 + 0.02, hh: DIM_TEXT_H / 2 + 0.02 });
      };
  
      const [trimStart, trimEnd] = getWallDimTrimRange(wall, planItems, defaultThickness, sign);
      if (trimEnd - trimStart < 0.01) return;
      const ext = new Map();
      const breaks = getWallDimBreaks(wall, planItems, t, trimStart, trimEnd);
      const showSeg = breaks.length > 0 && show.seg;
      const showTotal = breaks.length === 0 ? show.total || show.seg : show.total;
      if (showSeg) {
        let cursor = trimStart;
        for (const br of breaks) {
          if (br.start - cursor > 0.01) addSegment(cursor, br.start, tier1);
          if (!br.isWallDivider && br.end - br.start > 0.01) addSegment(br.start, br.end, tier1);
          cursor = Math.max(cursor, br.end);
        }
        if (trimEnd - cursor > 0.01) addSegment(cursor, trimEnd, tier1);
      }
      if (showTotal) addSegment(trimStart, trimEnd, showSeg ? tier1 + DIM_TIER_GAP : tier1);
      for (const { s, d } of ext.values()) wo.lines.push([P(s, gap), P(s, d)]);
    };
    // Mé chính + mé thêm, bỏ phần dim đã xóa (giống mặt bằng 2D)
    for (const side of getWallDimSides(wall, planItems)) emitSide(side.sign, side);
    perWall.push(wo);
  }

  // Tô màu: tường có dim chồng lên dim đã tô màu 1 thì dùng màu dim 2 (tối đa 2 màu, tham lam theo thứ tự)
  const colored = [];
  for (const wo of perWall) {
    const used = new Set(colored.filter((c) => dimGroupsOverlap(c.wo, wo)).map((c) => c.alt));
    const alt = used.has(false) && !used.has(true);
    colored.push({ wo, alt });
    const target = alt ? out.alt : out;
    target.lines.push(...wo.lines);
    target.texts.push(...wo.texts);
    target.fills.push(...wo.fills);
    if (alt) out.altWalls.add(wo.wall);
  }
  return out;
}

/** Hai khung chữ xoay (tâm c, trục u, nửa rộng hw, nửa cao hh) giao nhau — định lý trục tách. */
function textBoxesOverlap(A, B) {
  const axes = [A.u, [-A.u[1], A.u[0]], B.u, [-B.u[1], B.u[0]]];
  const dx = B.c[0] - A.c[0];
  const dy = B.c[1] - A.c[1];
  for (const [ax, ay] of axes) {
    const r = (box) => box.hw * Math.abs(box.u[0] * ax + box.u[1] * ay) + box.hh * Math.abs(-box.u[1] * ax + box.u[0] * ay);
    if (Math.abs(dx * ax + dy * ay) > r(A) + r(B)) return false;
  }
  return true;
}

/** Hai đoạn thẳng cắt nhau ở phần giữa (bỏ qua chạm nhau ở đầu mút). */
function segmentsCross(p1, p2, q1, q2) {
  const rx = p2[0] - p1[0];
  const ry = p2[1] - p1[1];
  const sx = q2[0] - q1[0];
  const sy = q2[1] - q1[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return false;
  const qx = q1[0] - p1[0];
  const qy = q1[1] - p1[1];
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  const ea = 0.03 / Math.hypot(rx, ry);
  const eb = 0.03 / Math.hypot(sx, sy);
  return t > ea && t < 1 - ea && u > eb && u < 1 - eb;
}

/**
 * Hai nhóm dim (của hai tường) chồng nhau: đường dim song song sát nhau trùng một đoạn, đường dim cắt ngang
 * nhau, hoặc chữ dim đè lên nhau.
 */
function dimGroupsOverlap(a, b) {
  for (const A of a.boxes) for (const B of b.boxes) if (textBoxesOverlap(A, B)) return true;
  for (const [p1, p2] of a.mains) for (const [q1, q2] of b.mains) if (segmentsCross(p1, p2, q1, q2)) return true;
  for (const [p1, p2] of a.mains) {
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const la = Math.hypot(dx, dy);
    if (la < 1e-6) continue;
    const ux = dx / la;
    const uy = dy / la;
    for (const [q1, q2] of b.mains) {
      const ex = q2[0] - q1[0];
      const ey = q2[1] - q1[1];
      const lb = Math.hypot(ex, ey);
      if (lb < 1e-6) continue;
      if (Math.abs((ux * ey - uy * ex) / lb) > 0.05) continue;
      const mx = (q1[0] + q2[0]) / 2 - p1[0];
      const my = (q1[1] + q2[1]) / 2 - p1[1];
      if (Math.abs(mx * -uy + my * ux) > 0.15) continue;
      const t1 = (q1[0] - p1[0]) * ux + (q1[1] - p1[1]) * uy;
      const t2 = (q2[0] - p1[0]) * ux + (q2[1] - p1[1]) * uy;
      if (Math.min(la, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2)) > 0.05) return true;
    }
  }
  return false;
}

/** Các tường có dim dùng màu dim 2 (do chồng lên dim tường khác) — dùng chung cho mặt bằng 2D. */
export function getAltDimWalls(items) {
  return buildWallDims3D(items).altWalls;
}


/* ------------------------------------------------------------------ */
/* Chọn / di chuyển model trong 3D                                     */
/* ------------------------------------------------------------------ */

/** Khung hình 3D vẽ gần nhất (camera + cảnh) — dùng để chọn model và đổi tọa độ chuột sang mặt sàn. */
let lastFrame = null;

function pointInPolygon2(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Model (chỉ số item) nằm dưới điểm màn hình (sx, sy) trên khung 3D, -1 nếu không có hoặc bị tường đặc che.
 * Tường đang làm mờ không chặn việc chọn.
 */
export function pickItem3D(sx, sy) {
  const hit = pickPoly3D(sx, sy, (p) => {
    const isWall = p.group?.key === 'walls';
    if (isWall) return p.pass !== 'ghost';
    return p.group?.index != null;
  });
  if (!hit || hit.poly.group?.key === 'walls') return -1;
  return hit.poly.group.index;
}

/**
 * Mặt gần camera nhất dưới điểm màn hình (sx, sy), đo đúng khoảng cách theo tia chuột tới mặt phẳng của mặt
 * (không dùng độ sâu trung bình — mặt tường lớn không "thắng" khối nhỏ nằm trước nó). `accept(poly)` lọc mặt.
 */
function pickPoly3D(sx, sy, accept = () => true) {
  if (!lastFrame) return null;
  const { cam, scene } = lastFrame;
  const ray = screenRay3D(sx, sy);
  if (!ray) return null;
  let best = null;
  for (const p of scene.polys) {
    if (!accept(p)) continue;
    const camPts = p.pts.map((q) => cam.toCam(q[0], q[1], q[2]));
    if (camPts.some((c) => c[2] > cam.camDist - NEAR)) continue;
    if (!pointInPolygon2([sx, sy], camPts.map(cam.toScreen))) continue;
    const n = p.normal;
    const q = p.pts[0];
    const den = ray.dir[0] * n[0] + ray.dir[1] * n[1] + ray.dir[2] * n[2];
    let t;
    if (Math.abs(den) > 1e-9) {
      t = ((q[0] - ray.p0[0]) * n[0] + (q[1] - ray.p0[1]) * n[1] + (q[2] - ray.p0[2]) * n[2]) / den;
    } else {
      // Mặt gần như song song tia nhìn: dùng điểm gần nhất của mặt
      t = Math.min(...p.pts.map((pt) => (pt[0] - ray.p0[0]) * ray.dir[0] + (pt[1] - ray.p0[1]) * ray.dir[1] + (pt[2] - ray.p0[2]) * ray.dir[2]));
    }
    if (!(t > 0)) continue;
    // Ưu tiên model / khối khi trùng khoảng cách với mặt tường (mặt áp sát tường)
    const bias = p.group?.key === 'walls' ? 1e-3 : 0;
    if (!best || t + bias < best.t) best = { t: t + bias, poly: p };
  }
  return best;
}

/** Tia camera qua điểm màn hình (sx, sy): điểm gốc p0 và vector hướng dir (hệ thế giới). */
function screenRay3D(sx, sy) {
  if (!lastFrame) return null;
  const { cam } = lastFrame;
  const k = cam.scale * cam.camDist;
  const ax = (sx - cam.screenCenter[0]) / k;
  const ay = (sy - cam.screenCenter[1]) / k;
  const worldAt = (d) => {
    const cx = ax * d;
    const cy = ay * d;
    const cz = cam.camDist - d;
    const y1 = cy * cam.cosP + cz * cam.sinP;
    const wz = -cy * cam.sinP + cz * cam.cosP;
    return [cam.center[0] + cx * cam.cosY + y1 * cam.sinY, cam.center[1] - cx * cam.sinY + y1 * cam.cosY, wz];
  };
  const p0 = worldAt(0);
  const p1 = worldAt(1);
  return { p0, dir: [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]] };
}

/** Giao điểm tia camera (sx, sy) với mặt phẳng qua điểm q, pháp tuyến n; null nếu song song / phía sau. */
function rayPlane3D(sx, sy, q, n) {
  const ray = screenRay3D(sx, sy);
  if (!ray) return null;
  const den = ray.dir[0] * n[0] + ray.dir[1] * n[1] + ray.dir[2] * n[2];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q[0] - ray.p0[0]) * n[0] + (q[1] - ray.p0[1]) * n[1] + (q[2] - ray.p0[2]) * n[2]) / den;
  if (t <= 0) return null;
  return [ray.p0[0] + ray.dir[0] * t, ray.p0[1] + ray.dir[1] * t, ray.p0[2] + ray.dir[2] * t];
}

/**
 * Mặt tường (mặt dài hai bên) gần nhất dưới điểm màn hình: { host, side, s, z } — s dọc tường tính từ điểm đầu,
 * side +1 / -1 theo pháp tuyến (-uy, ux), z cao độ. Null nếu điểm đó không phải mặt tường (hoặc bị model che).
 */
export function pickWallFace3D(sx, sy) {
  const poly = pickPoly3D(sx, sy, (p) => p.pass !== 'ghost')?.poly;
  const host = poly?.group?.wall;
  if (!poly || poly.group.key !== 'walls' || !host) return null;
  const len = Math.hypot(host.a - host.x, host.b - host.y);
  if (len < 1e-6) return null;
  const ux = (host.a - host.x) / len;
  const uy = (host.b - host.y) / len;
  const ndot = poly.normal[0] * -uy + poly.normal[1] * ux;
  if (Math.abs(ndot) < 0.9) return null;
  const hit = rayPlane3D(sx, sy, poly.pts[0], poly.normal);
  if (!hit) return null;
  return {
    host,
    side: ndot > 0 ? 1 : -1,
    s: (hit[0] - host.x) * ux + (hit[1] - host.y) * uy,
    z: hit[2],
    len,
  };
}

/** Điểm (s, z) trên mặt phẳng mặt tường `side` của tường host ứng với điểm màn hình (để kéo khung khối tường). */
export function facePlaneHit3D(host, side, sx, sy) {
  const len = Math.hypot(host.a - host.x, host.b - host.y);
  if (len < 1e-6) return null;
  const ux = (host.a - host.x) / len;
  const uy = (host.b - host.y) / len;
  const nx = -uy;
  const ny = ux;
  const [minOff, maxOff] = getWallBodyRange(host, state.settings.wallThickness);
  const off = side > 0 ? maxOff : minOff;
  const hit = rayPlane3D(sx, sy, [host.x + nx * off, host.y + ny * off, 0], [nx, ny, 0]);
  if (!hit) return null;
  return { s: (hit[0] - host.x) * ux + (hit[1] - host.y) * uy, z: hit[2] };
}

/** Hai đầu mặt tường phía `side` (theo góc vát của tường), tính dọc trục tường từ điểm đầu. */
function getWallFaceExtent(host, side) {
  const len = Math.hypot(host.a - host.x, host.b - host.y);
  let fa = 0;
  let fb = len;
  const mw = lastFrame?.miteredWalls?.find((w) => w.item === host);
  if (mw && len > 1e-6) {
    const ux = (host.a - host.x) / len;
    const uy = (host.b - host.y) / len;
    const nx = -uy;
    const ny = ux;
    const [minOff, maxOff] = getWallBodyRange(host, state.settings.wallThickness);
    const mid = (minOff + maxOff) / 2;
    const along = (p) => (p[0] - host.x) * ux + (p[1] - host.y) * uy;
    for (const [a, b] of [[mw.corners[0], mw.corners[1]], [mw.corners[3], mw.corners[2]]]) {
      const offA = (a[0] - host.x) * nx + (a[1] - host.y) * ny;
      if (Math.sign(offA - mid) === side) {
        fa = Math.min(along(a), along(b));
        fb = Math.max(along(a), along(b));
      }
    }
  }
  return [fa, fb];
}

const SNAP_POINT_PX = 14;
const SNAP_EDGE_PX = 10;

/**
 * Bắt điểm khi vẽ khối tường trên mặt tường `side` của tường host, từ vị trí (s, z) dưới chuột tại (sx, sy):
 * - 'point': góc mặt tường, góc lỗ cửa, góc khối tường khác (cùng mặt);
 * - 'edge': cạnh đứng / cạnh ngang của các đối tượng đó (giữ tọa độ còn lại theo chuột);
 * - 'face': tự do trên mặt tường.
 */
export function snapOnWallFace3D(host, side, s, z, sx, sy, extra = []) {
  if (!lastFrame) return { s, z, kind: 'face' };
  const { cam, mounts } = lastFrame;
  const len = Math.hypot(host.a - host.x, host.b - host.y);
  const ux = (host.a - host.x) / len;
  const uy = (host.b - host.y) / len;
  const nx = -uy;
  const ny = ux;
  const [minOff, maxOff] = getWallBodyRange(host, state.settings.wallThickness);
  const off = side > 0 ? maxOff : minOff;
  const limit = cam.camDist - NEAR;
  const scr = (sv, zv) => {
    const c = cam.toCam(host.x + ux * sv + nx * off, host.y + uy * sv + ny * off, zv);
    return c[2] <= limit ? cam.toScreen(c) : null;
  };
  const wallH = host.height ?? state.settings.wallHeight;
  const [fa, fb] = getWallFaceExtent(host, side);
  // Hình chữ nhật (s0..s1, z0..z1) của mặt tường, lỗ cửa, khối khác trên cùng mặt + điểm phụ (điểm đầu khung)
  const rects = [[fa, fb, 0, wallH]];
  for (const m of mounts?.values?.() || []) {
    if (m.host !== host) continue;
    if (m.kind === 'wall_block' && m.side !== side) continue;
    rects.push([m.s0, m.s1, m.zBot, m.zTop]);
  }
  const pts = [];
  const vEdges = [];
  const hEdges = [];
  for (const [s0, s1, z0, z1] of rects) {
    pts.push([s0, z0], [s1, z0], [s1, z1], [s0, z1]);
    vEdges.push([s0, z0, z1], [s1, z0, z1]);
    hEdges.push([z0, s0, s1], [z1, s0, s1]);
  }
  for (const [ps, pz] of extra) {
    pts.push([ps, pz]);
    vEdges.push([ps, 0, wallH]);
    hEdges.push([pz, fa, fb]);
  }
  let best = null;
  for (const [ps, pz] of pts) {
    const p = scr(ps, pz);
    if (!p) continue;
    const d = Math.hypot(p[0] - sx, p[1] - sy);
    if (d <= SNAP_POINT_PX && (!best || d < best.d)) best = { d, s: ps, z: pz, kind: 'point' };
  }
  if (best) return best;
  const distToSeg = (a, b) => {
    if (!a || !b) return Infinity;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((sx - a[0]) * dx + (sy - a[1]) * dy) / l2));
    return Math.hypot(a[0] + dx * t - sx, a[1] + dy * t - sy);
  };
  for (const [es, z0, z1] of vEdges) {
    const d = distToSeg(scr(es, z0), scr(es, z1));
    if (d <= SNAP_EDGE_PX && (!best || d < best.d)) best = { d, s: es, z: Math.max(z0, Math.min(z1, z)), kind: 'edge' };
  }
  for (const [ez, s0, s1] of hEdges) {
    const d = distToSeg(scr(s0, ez), scr(s1, ez));
    if (d <= SNAP_EDGE_PX && (!best || d < best.d)) best = { d, s: Math.max(s0, Math.min(s1, s)), z: ez, kind: 'edge' };
  }
  return best || { s, z, kind: 'face' };
}

/** Dấu bắt điểm: tròn đặc (điểm), vuông (cạnh), dấu cộng nhỏ (mặt). */
function drawSnapMarker(ctx, p, kind, color) {
  if (!p) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.8;
  if (kind === 'point') {
    ctx.beginPath();
    ctx.arc(p[0], p[1], 5, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === 'edge') {
    ctx.strokeRect(p[0] - 5, p[1] - 5, 10, 10);
  } else {
    ctx.beginPath();
    ctx.moveTo(p[0] - 6, p[1]);
    ctx.lineTo(p[0] + 6, p[1]);
    ctx.moveTo(p[0], p[1] - 6);
    ctx.lineTo(p[0], p[1] + 6);
    ctx.stroke();
  }
  ctx.restore();
}

/** Khung xem trước khối tường đang vẽ (điểm đầu, khung tới chuột / điểm cuối) trên mặt tường. */
function drawBlockDraft3D(ctx, cam) {
  const d = state.blockDraft;
  if (!d) return;
  const markColor = d.mode === 'recess' ? '#b45309' : COLORS.strokeActive || '#0f6b57';
  const markAt = (h, side, sv, zv, kind) => {
    const len = Math.hypot(h.a - h.x, h.b - h.y);
    if (len < 1e-6) return;
    const [minOff, maxOff] = getWallBodyRange(h, state.settings.wallThickness);
    const off = side > 0 ? maxOff : minOff;
    const ux = (h.a - h.x) / len;
    const uy = (h.b - h.y) / len;
    const c = cam.toCam(h.x + ux * sv - uy * off, h.y + uy * sv + ux * off, zv);
    if (c[2] > cam.camDist - NEAR) return;
    drawSnapMarker(ctx, cam.toScreen(c), kind, markColor);
  };
  if (d.stage === 'start') {
    const hs = d.hoverStart;
    if (hs) markAt(hs.host, hs.side, hs.s, hs.z, hs.kind);
    return;
  }
  if (d.stage === 'end' && d.hover) markAt(d.host, d.side, d.hover.s, d.hover.z, d.hover.kind || 'face');
  if (!d.host) return;
  const host = d.host;
  const len = Math.hypot(host.a - host.x, host.b - host.y);
  if (len < 1e-6) return;
  const ux = (host.a - host.x) / len;
  const uy = (host.b - host.y) / len;
  const nx = -uy;
  const ny = ux;
  const [minOff, maxOff] = getWallBodyRange(host, state.settings.wallThickness);
  const off = (d.side > 0 ? maxOff : minOff) + d.side * 0.004;
  const P = (sv, z) => [host.x + ux * sv + nx * off, host.y + uy * sv + ny * off, z];
  const limit = cam.camDist - NEAR;
  const proj = (p) => {
    const c = cam.toCam(p[0], p[1], p[2]);
    return c[2] <= limit ? cam.toScreen(c) : null;
  };
  const end = d.stage === 'depth' ? { s: d.sB, z: d.zB } : d.hover;
  const color = d.mode === 'recess' ? '#b45309' : COLORS.strokeActive || '#0f6b57';
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.8;
  const a = proj(P(d.sA, d.zA));
  if (a) {
    ctx.beginPath();
    ctx.arc(a[0], a[1], 4, 0, Math.PI * 2);
    ctx.fill();
  }
  if (end) {
    const pts = [P(d.sA, d.zA), P(end.s, d.zA), P(end.s, end.z), P(d.sA, end.z)].map(proj);
    if (pts.every(Boolean)) {
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath();
      ctx.stroke();
      ctx.globalAlpha = 0.12;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      const label = `${formatLength(Math.abs(end.s - d.sA), state.settings)} × ${formatLength(Math.abs(end.z - d.zA), state.settings)}`;
      const c = pts.reduce((acc, p) => [acc[0] + p[0] / 4, acc[1] + p[1] / 4], [0, 0]);
      ctx.font = '600 12px Segoe UI';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tw = (ctx.measureText ? ctx.measureText(label).width : label.length * 7) + 10;
      ctx.fillStyle = 'rgba(251, 252, 251, 0.95)';
      ctx.fillRect(c[0] - tw / 2, c[1] - 9, tw, 18);
      ctx.strokeRect(c[0] - tw / 2, c[1] - 9, tw, 18);
      ctx.fillStyle = color;
      ctx.fillText(label, c[0], c[1]);
    }
  }
  ctx.restore();
}

/** Điểm trên mặt phẳng ngang z (mặc định mặt sàn) ứng với điểm màn hình (sx, sy); null nếu tia không cắt. */
export function screenToGround3D(sx, sy, z = 0) {
  if (!lastFrame) return null;
  const { cam } = lastFrame;
  const k = cam.scale * cam.camDist;
  const ax = (sx - cam.screenCenter[0]) / k;
  const ay = (sy - cam.screenCenter[1]) / k;
  // Điểm camera theo khoảng cách d dọc trục nhìn: (ax·d, ay·d, camDist − d) → đổi ngược về thế giới
  const worldAt = (d) => {
    const cx = ax * d;
    const cy = ay * d;
    const cz = cam.camDist - d;
    const y1 = cy * cam.cosP + cz * cam.sinP;
    const wz = -cy * cam.sinP + cz * cam.cosP;
    return [cam.center[0] + cx * cam.cosY + y1 * cam.sinY, cam.center[1] - cx * cam.sinY + y1 * cam.cosY, wz];
  };
  const p0 = worldAt(0);
  const p1 = worldAt(1);
  const dz = p1[2] - p0[2];
  if (Math.abs(dz) < 1e-9) return null;
  const d = (z - p0[2]) / dz;
  if (d <= 0) return null;
  const p = worldAt(d);
  return [p[0], p[1]];
}

/** Thông tin gắn tường của model trong khung 3D gần nhất (null nếu là model đặt tự do trên sàn). */
export function getWallMount3D(index) {
  return lastFrame?.mounts?.get(index) || null;
}

/** Ô số dim 3D (model gắn tường đang chọn) tại điểm màn hình, để click vào sửa giá trị. */
export function findDimHit3D(sx, sy) {
  const list = state.view3dDimHitboxes || [];
  return list.find((hb) => Math.abs(sx - hb.sx) <= hb.halfW + 3 && Math.abs(sy - hb.sy) <= 10) || null;
}

/** Khung hộp bao (12 cạnh) của model đang chọn trong 3D. */
function drawSelectionBox3D(ctx, cam, scene, index) {
  const pts = scene.polys.filter((p) => p.group?.index === index).flatMap((p) => p.pts);
  if (!pts.length) return;
  const min = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i])));
  const max = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])));
  const c = (i, j, k) => [i ? max[0] : min[0], j ? max[1] : min[1], k ? max[2] : min[2]];
  const edges = [];
  for (const k of [0, 1]) {
    edges.push([c(0, 0, k), c(1, 0, k)], [c(1, 0, k), c(1, 1, k)], [c(1, 1, k), c(0, 1, k)], [c(0, 1, k), c(0, 0, k)]);
  }
  for (const [i, j] of [[0, 0], [1, 0], [1, 1], [0, 1]]) edges.push([c(i, j, 0), c(i, j, 1)]);
  const limit = cam.camDist - NEAR;
  ctx.save();
  ctx.strokeStyle = COLORS.strokeActive || '#0f6b57';
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  for (const [a, b] of edges) {
    const ca = cam.toCam(...a);
    const cb = cam.toCam(...b);
    if (ca[2] > limit || cb[2] > limit) continue;
    const pa = cam.toScreen(ca);
    const pb = cam.toScreen(cb);
    ctx.moveTo(pa[0], pa[1]);
    ctx.lineTo(pb[0], pb[1]);
  }
  ctx.stroke();
  ctx.restore();
}

/** 2 cặp điểm scale (Dài / Rộng) trên mặt sàn khi chọn model nội thất ở chế độ 3D. */
function drawScaleHandles3D(ctx, cam, item) {
  const handles = getModelScaleHandles(item);
  if (!handles.length) {
    state.view3dScaleHandles = [];
    return;
  }
  const limit = cam.camDist - NEAR;
  const activeKey = state.scaleDrag3d?.handleKey;
  const out = [];
  ctx.save();
  ctx.strokeStyle = COLORS.strokeActive || '#0f6b57';
  ctx.lineWidth = 1.6;
  for (const hd of handles) {
    const c = cam.toCam(hd.x, hd.y, 0.02);
    if (c[2] > limit) continue;
    const [sx, sy] = cam.toScreen(c);
    ctx.fillStyle = activeKey === hd.key ? '#facc15' : '#ffffff';
    ctx.fillRect(sx - 5, sy - 5, 10, 10);
    ctx.strokeRect(sx - 5, sy - 5, 10, 10);
    out.push({ key: hd.key, axis: hd.axis, sx, sy });
  }
  ctx.restore();
  state.view3dScaleHandles = out;
}

/**
 * Dim khoảng cách của model gắn tường đang chọn (giống mặt đứng tường): tới hai đầu mặt tường, tới sàn,
 * tới đỉnh tường, cùng chiều rộng / chiều cao model. Vẽ trên mặt tường phía camera; các ô số lưu vào
 * `state.view3dDimHitboxes` để click nhập giá trị mới (không kéo rê model gắn tường).
 */
function drawAttachedDims3D(ctx, cam, frame, index) {
  const m = frame.mounts.get(index);
  if (!m) return;
  const host = m.host;
  const dx = host.a - host.x;
  const dy = host.b - host.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  let side = m.side;
  if (!side) {
    const mx = (host.x + host.a) / 2;
    const my = (host.y + host.b) / 2;
    side = (cam.position[0] - mx) * nx + (cam.position[1] - my) * ny >= 0 ? 1 : -1;
  }
  const [minOff, maxOff] = getWallBodyRange(host, state.settings.wallThickness);
  const off = (side > 0 ? maxOff : minOff) + side * 0.03;

  // Hai đầu mặt tường phía đặt model (theo góc vát của tường)
  const along = (p) => (p[0] - host.x) * ux + (p[1] - host.y) * uy;
  let fa = 0;
  let fb = len;
  const mw = frame.miteredWalls.find((w) => w.item === host);
  if (mw) {
    const mid = (minOff + maxOff) / 2;
    for (const [a, b] of [[mw.corners[0], mw.corners[1]], [mw.corners[3], mw.corners[2]]]) {
      const offA = (a[0] - host.x) * nx + (a[1] - host.y) * ny;
      if (Math.sign(offA - mid) === side) {
        fa = Math.min(along(a), along(b));
        fb = Math.max(along(a), along(b));
      }
    }
  }
  const { s0, s1, zBot, zTop, wallH } = m;
  // Nếu có tường vách ngăn vuông góc nằm giữa model và đầu tường ở cùng phía nhìn,
  // cắt khoảng đo về mép góc tường vách gần nhất thay vì xuyên sang phòng bên.
  const faceOff = side > 0 ? maxOff : minOff;
  for (const w of frame.miteredWalls) {
    const other = w.item;
    if (!other || other === host || other.type !== 'wall') continue;
    const odx = other.a - other.x;
    const ody = other.b - other.y;
    const olen = Math.hypot(odx, ody);
    if (olen < 1e-6) continue;
    if (Math.abs(ux * ody - uy * odx) / olen < 0.25) continue;
    const poly = getWallCorners(
      other.x,
      other.y,
      other.a,
      other.b,
      other.align,
      other.thickness ?? state.settings.wallThickness
    );
    if (!poly) continue;
    let uMin = Infinity;
    let uMax = -Infinity;
    let nMin = Infinity;
    let nMax = -Infinity;
    for (const [cx, cy] of poly.corners) {
      const cu = (cx - host.x) * ux + (cy - host.y) * uy;
      const cn = (cx - host.x) * nx + (cy - host.y) * ny;
      if (cu < uMin) uMin = cu;
      if (cu > uMax) uMax = cu;
      if (cn < nMin) nMin = cn;
      if (cn > nMax) nMax = cn;
    }
    const touchesSide =
      side > 0
        ? nMax > faceOff + 0.02 && nMin <= maxOff + 0.05
        : nMin < faceOff - 0.02 && nMax >= minOff - 0.05;
    if (!touchesSide) continue;
    if (uMax <= s0 + 0.01 && uMax > fa + 1e-4) fa = uMax;
    if (uMin >= s1 - 0.01 && uMin < fb - 1e-4) fb = uMin;
  }
  const sm = (s0 + s1) / 2;
  const zm = (zBot + zTop) / 2;
  const P = (s, z) => [host.x + ux * s + nx * off, host.y + uy * s + ny * off, z];
  const limit = cam.camDist - NEAR;
  const proj = (p) => {
    const c = cam.toCam(p[0], p[1], p[2]);
    return c[2] <= limit ? cam.toScreen(c) : null;
  };
  // Cửa đi / cửa sổ cùng tường nằm giữa model và đầu tường: thêm dim model -> model
  let gapL = null;
  let gapR = null;
  for (const [j, o] of frame.mounts) {
    if (j === index || o.host !== host || (o.kind !== 'door' && o.kind !== 'window')) continue;
    if (o.s1 <= s0 + 1e-4 && o.s1 > fa + 1e-4 && (gapL == null || o.s1 > gapL)) gapL = o.s1;
    if (o.s0 >= s1 - 1e-4 && o.s0 < fb - 1e-4 && (gapR == null || o.s0 < gapR)) gapR = o.s0;
  }
  const mountInfo = { ...m, fa, fb, side, len, ux, uy, gapL, gapR };
  const hitboxes = [];
  const red = '#d92d20';
  const green = COLORS.strokeActive || '#0f6b57';

  const guide = (kind, a, b, value, color) => {
    const pa = proj(a);
    const pb = proj(b);
    if (!pa || !pb) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pa[0], pa[1]);
    ctx.lineTo(pb[0], pb[1]);
    ctx.stroke();
    ctx.setLineDash([]);
    const label = formatLength(Math.max(0, value), state.settings);
    ctx.font = '600 12px Segoe UI';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = (ctx.measureText ? ctx.measureText(label).width : label.length * 7) + 10;
    const tx = (pa[0] + pb[0]) / 2;
    const ty = (pa[1] + pb[1]) / 2;
    ctx.fillStyle = 'rgba(251, 252, 251, 0.95)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.fillRect(tx - tw / 2, ty - 9, tw, 18);
    ctx.strokeRect(tx - tw / 2, ty - 9, tw, 18);
    ctx.fillStyle = color;
    ctx.fillText(label, tx, ty);
    ctx.restore();
    hitboxes.push({ is3d: true, kind, itemIndex: index, sx: tx, sy: ty, halfW: tw / 2, valueMeters: Math.max(0, value), mount: mountInfo });
  };

  guide('left', P(fa, zm), P(s0, zm), s0 - fa, red);
  guide('right', P(s1, zm), P(fb, zm), fb - s1, red);
  guide('bottom', P(sm, 0), P(sm, zBot), zBot, red);
  guide('top', P(sm, zTop), P(sm, wallH), wallH - zTop, red);
  // Dim tới model cửa bên cạnh: thấp hơn dim tới đầu tường một bậc để không chồng nét
  const zGap = zm - Math.min(0.25, (zTop - zBot) / 3);
  const orange = '#c2410c';
  if (gapL != null) guide('gap_left', P(gapL, zGap), P(s0, zGap), s0 - gapL, orange);
  if (gapR != null) guide('gap_right', P(s1, zGap), P(gapR, zGap), gapR - s1, orange);
  if (m.kind === 'wall_block') {
    // Độ dày khối lồi (nhô ra ngoài mặt tường) / độ sâu khối lõm (vào trong thân tường)
    const face = side > 0 ? maxOff : minOff;
    const far = m.mode === 'recess' ? face - side * m.depth : face + side * m.depth;
    const Pd = (sv, o, z) => [host.x + ux * sv + nx * o, host.y + uy * sv + ny * o, z];
    guide('depth', Pd(s1, face, zTop), Pd(s1, far, zTop), m.depth, green);
  }
  guide('width', P(s0, zTop + 0.1), P(s1, zTop + 0.1), s1 - s0, green);
  guide('height', P(s1 + 0.1, zBot), P(s1 + 0.1, zTop), zTop - zBot, green);
  state.view3dDimHitboxes = hitboxes;
}

function buildOccluderList(polys) {
  const list = [];
  for (const p of polys || []) {
    if (p.pass !== 'opaque' || p.pts.length < 3) continue;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const [x, y, z] of p.pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    // Bỏ qua mặt sàn (z ~ 0) vì dim nằm trên sàn không bị sàn che
    if (maxZ <= 0.015) continue;
    const ax = Math.abs(p.normal[0]), ay = Math.abs(p.normal[1]), az = Math.abs(p.normal[2]);
    const drop = az >= ax && az >= ay ? 2 : ax >= ay ? 0 : 1;
    list.push({ pts: p.pts, normal: p.normal, minX, minY, minZ, maxX, maxY, maxZ, drop });
  }
  return list;
}

function isPointOccluded3D(pt, cam, occluders) {
  if (!occluders?.length) return false;
  const ox = cam.position[0], oy = cam.position[1], oz = cam.position[2];
  const dx = pt[0] - ox, dy = pt[1] - oy, dz = pt[2] - oz;
  const rayMinX = Math.min(ox, pt[0]) - 1e-4, rayMaxX = Math.max(ox, pt[0]) + 1e-4;
  const rayMinY = Math.min(oy, pt[1]) - 1e-4, rayMaxY = Math.max(oy, pt[1]) + 1e-4;
  const rayMinZ = Math.min(oz, pt[2]) - 1e-4, rayMaxZ = Math.max(oz, pt[2]) + 1e-4;

  for (const oc of occluders) {
    if (oc.maxX < rayMinX || oc.minX > rayMaxX || oc.maxY < rayMinY || oc.minY > rayMaxY || oc.maxZ < rayMinZ || oc.minZ > rayMaxZ) {
      continue;
    }
    const n = oc.normal;
    const denom = n[0] * dx + n[1] * dy + n[2] * dz;
    if (Math.abs(denom) < 1e-6) continue;
    const p0 = oc.pts[0];
    const t = ((p0[0] - ox) * n[0] + (p0[1] - oy) * n[1] + (p0[2] - oz) * n[2]) / denom;
    if (t <= 0.001 || t >= 0.992) continue;
    const hx = ox + dx * t, hy = oy + dy * t, hz = oz + dz * t;
    if (hx < oc.minX - 1e-4 || hx > oc.maxX + 1e-4 || hy < oc.minY - 1e-4 || hy > oc.maxY + 1e-4 || hz < oc.minZ - 1e-4 || hz > oc.maxZ + 1e-4) {
      continue;
    }
    const i1 = oc.drop === 0 ? 1 : 0;
    const i2 = oc.drop === 2 ? 1 : 2;
    const hp = [hx, hy, hz];
    const h1 = hp[i1], h2 = hp[i2];
    let sign = 0;
    let inside = true;
    const pts = oc.pts;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const cr = (b[i1] - a[i1]) * (h2 - a[i2]) - (b[i2] - a[i2]) * (h1 - a[i1]);
      if (Math.abs(cr) < 1e-6) continue;
      const s = cr > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) {
        inside = false;
        break;
      }
    }
    if (inside) return true;
  }
  return false;
}

/** Vẽ dim 3D nằm ngang (đường dim + chữ nằm trên mặt phẳng ngang, chiếu phối cảnh theo camera). */
function drawWallTopDims(ctx, cam, items, polys) {
  const dims = buildWallDims3D(items);
  const occluders = state.viewMode === 'top' ? buildOccluderList(polys) : null;
  drawDimGroup3D(ctx, cam, dims, state.settings.dimColor || '#d92d20', occluders);
  drawDimGroup3D(ctx, cam, dims.alt, state.settings.dimColor2 || '#2563eb', occluders);
}

/** Vẽ một nhóm dim 3D (đường, đầu mút đặc, chữ nằm phẳng) bằng một màu. */
function drawDimGroup3D(ctx, cam, dims, color, occluders = null) {
  if (!dims.lines.length) return;
  const limit = cam.camDist - NEAR;
  const proj = (p) => {
    const c = cam.toCam(p[0], p[1], p[2]);
    return c[2] <= limit ? cam.toScreen(c) : null;
  };
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const [a, b] of dims.lines) {
    if (!occluders) {
      const pa = proj(a);
      const pb = proj(b);
      if (!pa || !pb) continue;
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pb[0], pb[1]);
      continue;
    }
    const steps = 10;
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      const tm = (t0 + t1) / 2;
      const pm = [a[0] + (b[0] - a[0]) * tm, a[1] + (b[1] - a[1]) * tm, a[2] + (b[2] - a[2]) * tm];
      if (isPointOccluded3D(pm, cam, occluders)) continue;
      const p0 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0, a[2] + (b[2] - a[2]) * t0];
      const p1 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1, a[2] + (b[2] - a[2]) * t1];
      const pa = proj(p0);
      const pb = proj(p1);
      if (!pa || !pb) continue;
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pb[0], pb[1]);
    }
  }
  ctx.stroke();

  // Đầu mút đặc (chấm tròn / mũi tên)
  for (const poly of dims.fills || []) {
    if (occluders && poly[0] && isPointOccluded3D(poly[0], cam, occluders)) continue;
    const pts = poly.map(proj);
    if (pts.some((q) => !q)) continue;
    ctx.beginPath();
    pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
    ctx.closePath();
    ctx.fill();
  }

  // Chữ: biến đổi affine cục bộ (trục chữ -> trục dim, trục đứng chữ -> pháp tuyến ngang) nên chữ nằm phẳng
  const fontPx = 20;
  ctx.font = `600 ${fontPx}px Segoe UI`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const tx of dims.texts) {
    if (occluders && isPointOccluded3D(tx.pos, cam, occluders)) continue;
    const h = tx.height;
    const o = proj(tx.pos);
    const ex = proj(tx.pos.map((v, i) => v + tx.dir[i] * h));
    const ey = proj(tx.pos.map((v, i) => v + tx.up[i] * h));
    if (!o || !ex || !ey) continue;
    const k = 1 / fontPx;
    ctx.save();
    ctx.transform((ex[0] - o[0]) * k, (ex[1] - o[1]) * k, -(ey[0] - o[0]) * k, -(ey[1] - o[1]) * k, o[0], o[1]);
    ctx.fillText(tx.text, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Model gắn tường & chi tiết xây dựng (ổ cắm, bảng điện, ống nước…)  */
/* ------------------------------------------------------------------ */

/** Tấm / khối áp lên mặt tường: s0..s1 dọc tường, nhô ra `depth` về phía `side`, cao zBot..zTop. */
function addPlateOnWallFace(scene, host, s0, s1, side, zBot, zTop, depth, material, defaultThickness) {
  const dx = host.a - host.x;
  const dy = host.b - host.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4 || s1 - s0 < 0.005 || zTop - zBot < 0.005) return;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const [minOff, maxOff] = getWallBodyRange(host, defaultThickness);
  // Mặt tường phía đặt model, nhô ra ngoài thêm 1 mm để không chập mặt với tường
  const face = side > 0 ? maxOff + 0.001 : minOff - 0.001;
  const outer = face + side * depth;
  const p = (s, off) => [host.x + ux * s + nx * off, host.y + uy * s + ny * off];
  scene.addPrism([p(s0, face), p(s1, face), p(s1, outer), p(s0, outer)], zBot, zTop, material, {
    shadow: false,
  });
}

/** Model đặt ở chế độ Mặt đứng (`wall_item`): bám đúng mặt tường đã đặt, không lún vào thân tường. */
function addWallMountedItem(scene, wi, items, defaultWallH, defaultThickness) {
  const host = items[wi.wallIndex];
  if (!host || host.type !== 'wall') return;
  const len = Math.hypot(host.a - host.x, host.b - host.y);
  if (len < 1e-4) return;
  const wallH = host.height ?? defaultWallH;
  const w = wi.w ?? 0.2;
  const h = wi.h ?? 0.2;

  let anchor = wi.anchor;
  if (!anchor) {
    // Model cũ chưa có neo: đặt giữa tường, ở mặt quay vào trong công trình
    const s0 = Math.max(0, Math.min(len - w, (wi.x ?? 0) + len / 2));
    const zTop = Math.max(h, wallH - (wi.y ?? 1.0));
    anchor = { s0, s1: s0 + w, side: getInteriorWallSide(host, items), zBot: zTop - h, zTop, k: 1 };
  }
  const s0 = Math.max(0, Math.min(len, anchor.s0));
  const s1 = Math.max(0, Math.min(len, anchor.s1));
  const zTop = Math.max(0.02, Math.min(wallH, anchor.zTop));
  const zBot = Math.max(0, Math.min(zTop - 0.01, anchor.zBot));

  const isConstruction = wi.modelType === 'construction';
  const cfg = isConstruction ? null : getModelConfig(wi.modelType || 'wall_item');
  const depth = isConstruction ? 0.025 : Math.max(0.03, Math.min(0.8, cfg?.h ?? 0.3));
  const material = isConstruction ? MATERIALS.wallItem : MATERIALS.cabinet;
  addPlateOnWallFace(scene, host, s0, s1, anchor.side, zBot, zTop, depth, material, defaultThickness);
  return { kind: 'wall_item', host, s0, s1, side: anchor.side, zBot, zTop, wallH, anchor };
}

/** Cao độ tâm & kích thước đứng / độ nhô của chi tiết xây dựng đặt từ mặt bằng (theo loại). */
function getConstructionMount(meta, w, h) {
  const code = meta?.code;
  switch (meta?.category) {
    case 'outlet':
      return { center: code === 'CT' ? 1.25 : 0.4, vert: Math.max(0.08, Math.min(0.15, h)), depth: 0.025 };
    case 'panel_board':
      return { center: 1.6, vert: Math.max(0.25, w * 1.2), depth: Math.max(0.06, Math.min(0.2, h * 0.5)) };
    case 'plumbing':
      if (code === 'TS') return { floor: true };
      if (code === 'KT') return { shaft: true };
      return { center: 0.5, vert: Math.max(0.08, Math.min(0.2, h)), depth: 0.04 };
    case 'other_detail':
      if (code === 'AC') return { center: 2.3, vert: 0.55, depth: Math.max(0.2, h) };
      if (code === 'BNL') return { center: 1.95, vert: 0.45, depth: Math.max(0.25, h) };
      return { center: 1.0, vert: Math.max(0.1, h), depth: Math.max(0.03, Math.min(0.3, h)) };
    default:
      return { center: 1.0, vert: Math.max(0.1, h), depth: 0.03 };
  }
}

/**
 * Mặt tường quay vào trong công trình (+1 / -1 theo pháp tuyến (-uy, ux)): phía hướng về tâm
 * các tường. Không dùng phép dò tia chẵn/lẻ vì tường ngăn bên trong làm sai tính chẵn lẻ.
 */
function getInteriorWallSide(host, planItems) {
  const walls = planItems.filter((it) => it.type === 'wall');
  if (!walls.length) return 1;
  let cx = 0;
  let cy = 0;
  for (const w of walls) {
    cx += (w.x + w.a) / 2;
    cy += (w.y + w.b) / 2;
  }
  cx /= walls.length;
  cy /= walls.length;
  const len = Math.hypot(host.a - host.x, host.b - host.y) || 1;
  const nx = -(host.b - host.y) / len;
  const ny = (host.a - host.x) / len;
  const mx = (host.x + host.a) / 2;
  const my = (host.y + host.b) / 2;
  return (cx - mx) * nx + (cy - my) * ny >= 0 ? 1 : -1;
}

/** Tìm mặt tường gần nhất với tâm chi tiết (trong phạm vi `maxDist` mét). */
function findNearestWallFace(cx, cy, walls, defaultThickness, planItems, maxDist = 0.4) {
  let best = null;
  for (const w of walls) {
    const host = w.item;
    const dx = host.a - host.x;
    const dy = host.b - host.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) continue;
    const ux = dx / len;
    const uy = dy / len;
    const s = (cx - host.x) * ux + (cy - host.y) * uy;
    if (s < -0.05 || s > len + 0.05) continue;
    const off = (cx - host.x) * -uy + (cy - host.y) * ux;
    const [minOff, maxOff] = getWallBodyRange(host, defaultThickness);
    const dist = off > maxOff ? off - maxOff : off < minOff ? minOff - off : 0;
    if (dist > maxDist || (best && dist >= best.dist)) continue;
    // Tâm nằm trong thân tường (đặt đè lên nét tường): gắn vào mặt quay vào trong công trình
    const side = dist === 0 ? getInteriorWallSide(host, planItems) : off > maxOff ? 1 : -1;
    best = { host, len, ux, uy, dist, side };
  }
  return best;
}

/**
 * Chi tiết xây dựng đặt từ mặt bằng (`construction`, hoặc khóa cũ `con:*`): ổ cắm, công tắc, bảng điện,
 * cấp nước… gắn lên mặt tường gần nhất ở cao độ lắp đặt thông dụng; thoát sàn nằm trên sàn;
 * hộp kỹ thuật dựng cao hết tường.
 */
function addConstructionItem(scene, item, walls, planItems, defaultWallH, defaultThickness) {
  const meta =
    item.type === 'construction'
      ? { category: item.category, code: item.code }
      : getConstructionItemMeta(item.type);
  const [w, h] = getItemSize(item);
  const frame = makeItemFrame(item);
  const mount = getConstructionMount(meta, w, h);

  if (mount.shaft) {
    scene.addLocalBox(frame, 0, w, 0, h, 0, defaultWallH, MATERIALS.cabinetDark);
    return null;
  }

  const corners = [frame(0, 0), frame(w, 0), frame(w, h), frame(0, h)];
  const cx = corners.reduce((sum, p) => sum + p[0], 0) / 4;
  const cy = corners.reduce((sum, p) => sum + p[1], 0) / 4;
  const near = mount.floor ? null : findNearestWallFace(cx, cy, walls, defaultThickness, planItems);

  if (!near) {
    // Không có tường gần (hoặc thoát sàn): tấm mỏng trên sàn
    scene.addLocalBox(frame, 0, w, 0, h, 0, 0.012, MATERIALS.metal, { shadow: false });
    return null;
  }

  const along = corners.map(([px, py]) => (px - near.host.x) * near.ux + (py - near.host.y) * near.uy);
  let s0 = Math.max(0, Math.min(...along));
  let s1 = Math.min(near.len, Math.max(...along));
  if (s1 - s0 < 0.06) {
    const mid = (s0 + s1) / 2;
    s0 = mid - 0.03;
    s1 = mid + 0.03;
  }
  const wallH = near.host.height ?? defaultWallH;
  // Cao độ lắp đặt: theo loại, hoặc theo giá trị đã nhập ở chế độ 3D (mountZ = cao độ đáy, mountH = chiều cao)
  const vert = Math.max(0.02, item.mountH ?? mount.vert);
  const zTop = Math.min(wallH, item.mountZ != null ? item.mountZ + vert : mount.center + vert / 2);
  const zBot = Math.max(0, zTop - vert);
  const material = mount.depth > 0.1 ? MATERIALS.metal : MATERIALS.wallItem;
  addPlateOnWallFace(scene, near.host, s0, s1, near.side, zBot, zTop, mount.depth, material, defaultThickness);
  return { kind: 'construction', host: near.host, s0, s1, side: near.side, zBot, zTop, wallH };
}

/* ------------------------------------------------------------------ */
/* Dựng cảnh (dùng chung cho xem 3D và xuất tệp 3D)                     */
/* ------------------------------------------------------------------ */

/**
 * Dựng toàn bộ hình học 3D của bản vẽ (tường có lỗ mở, cửa, nội thất, model gắn tường, chi tiết xây dựng).
 * `isGhostWall(w)` quyết định tường nào làm mờ (chỉ dùng khi xem); bỏ qua thì mọi tường đặc.
 */
export function buildScene3D(items, { isGhostWall = () => false, isGhostAt = null } = {}) {
  // isGhostAt(x, y) (tùy chọn): làm mờ cả model nằm ở điểm đó; cửa đi / cửa sổ / model gắn tường mờ theo tường chứa nó
  const planItems = items.filter((it) => it.type !== 'wall_item' && it.type !== 'wall_block' && it.type !== 'dimension');
  const wallThickness = state.settings.wallThickness;
  const defaultWallH = state.settings.wallHeight;
  const scene = createScene();
  const miteredWalls = getMiteredWalls(planItems, wallThickness);

  // Tên đối tượng khi xuất: "Tường 1", "Cửa đi 2", "Giường 1"…
  const nameCounts = new Map();
  const makeGroup = (label, key, index) => {
    const n = (nameCounts.get(label) || 0) + 1;
    nameCounts.set(label, n);
    return { key, name: `${label} ${n}`, index };
  };
  const beginObject = (label, key, index) => scene.setGroup(makeGroup(label, key, index));
  // Vị trí gắn tường của từng model (itemIndex -> { host, s0, s1, side, zBot, zTop, wallH }) — dùng cho dim 3D
  const mounts = new Map();
  const itemLabel = (item) => {
    if (item.type === 'door') return 'Cửa đi';
    if (item.type === 'column') return 'Cột';
    if (item.type === 'window') return 'Cửa sổ';
    const conLabel = () =>
      item.label ||
      getAllConstructionLibraryItems().find((it) => item.code && it.code === item.code)?.label ||
      item.code ||
      'Chi tiết';
    if (item.type === 'construction') return conLabel();
    if (String(item.type).startsWith('con:')) {
      return getConstructionItemMeta(item.type)?.label || conLabel();
    }
    if (item.type === 'wall_item' && item.modelType === 'construction') return conLabel();
    if (item.type === 'wall_item') {
      return item.label || getModelConfig(item.modelType || 'wall_item').label || 'Model tường';
    }
    return item.label || getModelConfig(item.type).label || item.type;
  };
  let objIndex = 0;
  const setGhostAtItem = (item) => {
    if (!isGhostAt) return;
    const [iw, ih] = getItemSize(item);
    const c = makeItemFrame(item)(iw / 2, ih / 2);
    scene.setGhost(isGhostAt(c[0], c[1]));
  };

  // Khối tường lồi / lõm (mỗi khối một component riêng, theo Layer Tường)
  const blocks = [];
  if (isLayerVisible('Tường')) {
    items.forEach((item, index) => {
      if (item.type !== 'wall_block') return;
      const r = resolveWallBlock(item, items, wallThickness);
      if (!r) return;
      const label = r.mode === 'recess' ? 'Khối lõm' : 'Khối lồi';
      blocks.push({ item, index, r, group: makeGroup(label, `obj-${objIndex++}`, index) });
    });
  }

  if (isLayerVisible('Tường')) {
    // Toàn bộ tường gộp chung một component "Tường" (mỗi tường giữ tham chiếu để chọn mặt tường trong 3D)
    for (const w of miteredWalls) {
      const wallGroup = { key: 'walls', name: 'Tường', wall: w.item };
      scene.setGroup(wallGroup);
      const wallH = w.item.height ?? defaultWallH;
      const thick = w.item.thickness ?? wallThickness;
      const ops = collectWallOpenings(w, planItems, wallThickness, wallH);
      const recessOps = blocks
        .filter((b) => b.r.host === w.item)
        .map((b) => ({
          type: b.r.mode === 'recess' ? 'recess' : 'bump',
          s0: Math.max(0, b.r.s0),
          s1: Math.min(getWallLength(w), b.r.s1),
          zBot: Math.max(0, b.r.zBot),
          zTop: Math.min(wallH, b.r.zTop),
          side: b.r.side,
          // Lõm: dương (vào trong, tối đa chiều dày tường); lồi: âm (ra ngoài)
          depth: b.r.mode === 'recess' ? Math.min(b.r.depth, thick - 0.02) : -b.r.depth,
          wallH,
          group: b.group,
        }))
        .filter((o) => o.s1 - o.s0 > 0.01 && o.zTop - o.zBot > 0.01 && Math.abs(o.depth) > 0.004);
      const ghost = isGhostWall(w);
      const startCapFrom = getEndCapFrom(w, miteredWalls, false, defaultWallH);
      const endCapFrom = getEndCapFrom(w, miteredWalls, true, defaultWallH);

      addWallMesh(scene, w, [...ops, ...recessOps], wallH, { ghost, startCapFrom, endCapFrom, wallGroup });
      if (!ghost) {
        // Khối lồi của tường khác áp sát mặt tường này (góc trong): đỉnh liền nhau, ngắt nét đỉnh tường qua khối
        const touching = getBumpsTouchingWall(w.item, items, wallThickness).map((t) => ({
          type: 'bump',
          side: t.side,
          s0: t.s0,
          s1: t.s1,
          zTop: Math.min(t.r.zTop, t.r.host.height ?? defaultWallH) >= wallH - 0.002 ? wallH : t.r.zTop,
        }));
        addWallEdges(scene, w, ops, wallH, miteredWalls, startCapFrom, endCapFrom, [...recessOps, ...touching]);
        addRecessEdges(scene, w, recessOps);
      }
    }
  }

  // Khối lồi: hộp nhô ra khỏi mặt tường; ghi vị trí gắn tường cho cả khối lồi / lõm (dim 3D, sửa số)
  for (const b of blocks) {
    const { r } = b;
    const wallH = r.host.height ?? defaultWallH;
    const zTop = Math.min(wallH, r.zTop);
    mounts.set(b.index, {
      kind: 'wall_block',
      mode: r.mode,
      host: r.host,
      s0: r.s0,
      s1: r.s1,
      side: r.side,
      zBot: r.zBot,
      zTop,
      wallH,
      depth: r.depth,
    });
  }

  // Cửa đi, cửa sổ, nội thất & chi tiết xây dựng đặt từ mặt bằng (bỏ qua Layer đang ẩn)
  for (const item of planItems) {
    if (item.type === 'wall' || item.type === 'column') continue;
    if (!isLayerVisible(getItemLayer(item))) continue;
    const itemIndex = items.indexOf(item);
    beginObject(itemLabel(item), `obj-${objIndex++}`, itemIndex);
    if (item.type === 'door' || item.type === 'window' || item.type === 'opening') {
      const host = findHostWall(item, miteredWalls, wallThickness);
      if (isGhostAt) {
        if (host) scene.setGhost(isGhostWall(host));
        else setGhostAtItem(item);
      }
      if (item.type === 'door') addDoor(scene, item, host, defaultWallH);
      else if (item.type === 'window') addWindow(scene, item, host, defaultWallH);
      const seg = host && getWallOpenings(host.item, [item], wallThickness)[0];
      if (seg) {
        const wallH = host.item.height ?? defaultWallH;
        const [zBot, zTop] = getOpeningZ(item, wallH);
        mounts.set(itemIndex, { kind: item.type, host: host.item, s0: seg.start, s1: seg.end, side: 0, zBot, zTop, wallH });
      }
      continue;
    }
    if (item.type === 'column') {
      // Cột đánh dấu nằm trọn trong thân tường / khối tường: trong 3D hiển thị chính là tường (không dựng riêng)
      continue;
    }
    if (item.type === 'construction' || String(item.type).startsWith('con:')) {
      setGhostAtItem(item);
      const m = addConstructionItem(scene, item, miteredWalls, planItems, defaultWallH, wallThickness);
      if (m) mounts.set(itemIndex, m);
      continue;
    }
    setGhostAtItem(item);
    addFurniture(scene, item, defaultWallH);
  }
  scene.setGhost(false);

  // Model đặt từ chế độ mặt đứng tường (`wall_item`)
  for (const [wiIndex, wi] of items.entries()) {
    if (wi.type === 'wall_item' && isLayerVisible(getItemLayer(wi))) {
      beginObject(itemLabel(wi), `obj-${objIndex++}`, wiIndex);
      const hostWall = items[wi.wallIndex];
      if (isGhostAt && hostWall?.type === 'wall') {
        scene.setGhost(isGhostAt((hostWall.x + hostWall.a) / 2, (hostWall.y + hostWall.b) / 2));
      }
      const m = addWallMountedItem(scene, wi, items, defaultWallH, wallThickness);
      if (m) mounts.set(wiIndex, m);
      scene.setGhost(false);
    }
  }

  scene.setGroup(null);
  return { scene, planItems, miteredWalls, mounts };
}

/* ------------------------------------------------------------------ */
/* Điểm vào                                                            */
/* ------------------------------------------------------------------ */

export function drawTop3DView(ctx, viewport, items) {
  const { width, height, scale, origin } = viewport;
  const wallThickness = state.settings.wallThickness;
  const defaultWallH = state.settings.wallHeight;
  const bounds = getPlanBounds(
    items.filter((it) => it.type !== 'wall_item' && it.type !== 'wall_block' && it.type !== 'dimension'),
    wallThickness
  );
  const [minX, minY, maxX, maxY] = bounds;
  const center = [(minX + maxX) / 2, (minY + maxY) / 2];

  const isTopView = state.viewMode === 'top';
  const baseOx = width / 2 - center[0] * scale;
  const baseOy = height / 2 - center[1] * scale;
  // Top View: giữ điểm tụ cố định ở đúng tâm màn hình [width/2, height/2] khi pan
  const screenCenter = isTopView
    ? [width / 2, height / 2]
    : [width / 2 + (origin[0] - baseOx), height / 2 + (origin[1] - baseOy)];
  const camCenter = isTopView
    ? [center[0] - (origin[0] - baseOx) / scale, center[1] - (origin[1] - baseOy) / scale]
    : center;

  const planSpan = Math.max(maxX - minX, maxY - minY, 4);
  const baseCamDist = isTopView ? planSpan * 3.2 + defaultWallH * 3 : planSpan * 2.0 + defaultWallH * 2;
  const topFactor = Math.max(0.5, Math.min(2.5, (state.settings?.topViewScale ?? 100) / 100));
  const vanishDist = Number(state.settings?.topViewVanishDist);
  const rawTopDist = Number.isFinite(vanishDist) && vanishDist > 0 ? vanishDist : baseCamDist;
  const camDist = isTopView ? Math.max(defaultWallH + 0.6, rawTopDist / topFactor) : baseCamDist;
  const rawView = state.view3d || { ...VIEW3D_DEFAULT };
  const view = isTopView ? { ...rawView, yaw: 0, pitch: 0 } : rawView;
  const cam = createCamera(camCenter, view.yaw, view.pitch, scale, screenCenter, camDist);

  drawGround(ctx, cam, bounds, 1);

  // Tường nằm ở nửa phía trước camera được làm mờ để nhìn thấy bên trong
  const camH = [cam.position[0] - center[0], cam.position[1] - center[1]];
  const camHLen = Math.hypot(camH[0], camH[1]);
  // Chế độ ẩn khi xoay: 'walls' (mặc định, chỉ tường), 'models' (cả model như tường), 'none' (không ẩn gì)
  const hideMode = view.hideMode === 'models' || view.hideMode === 'none' ? view.hideMode : 'walls';
  const cutaway = hideMode !== 'none' && view.cutaway !== false && view.pitch > 8 && camHLen > 1e-3;
  const halfSpan = Math.max(maxX - minX, maxY - minY) / 2 || 1;
  const isGhostAt = (x, y) => {
    if (!cutaway) return false;
    const frontness = ((x - center[0]) * camH[0] + (y - center[1]) * camH[1]) / (camHLen * halfSpan);
    return frontness > 0.45;
  };
  const isGhostWall = (w) => isGhostAt((w.item.x + w.item.a) / 2, (w.item.y + w.item.b) / 2);

  const { scene, planItems, miteredWalls, mounts } = buildScene3D(items, {
    isGhostWall,
    isGhostAt: hideMode === 'models' ? isGhostAt : null,
  });
  lastFrame = { cam, scene, mounts, miteredWalls };
  state.view3dDimHitboxes = [];
  state.view3dScaleHandles = [];

  if (state.settings?.showShadows) drawShadows(ctx, cam, scene.shadows);

  const glCanvas = renderWithGL(scene, cam, viewport);
  if (glCanvas) ctx.drawImage(glCanvas, 0, 0, width, height);
  else renderWithCanvas2D(ctx, scene, cam);

  if (state.settings.showDims !== false) drawWallTopDims(ctx, cam, items, scene.polys);
  if (state.blockDraft) drawBlockDraft3D(ctx, cam);
  // Model đang chọn: khung bao; model gắn tường thêm dim khoảng cách (click số để nhập)
  const sel = state.selected;
  if (sel >= 0 && items[sel] && items[sel].type !== 'wall') {
    drawSelectionBox3D(ctx, cam, scene, sel);
    if (mounts.has(sel)) drawAttachedDims3D(ctx, cam, lastFrame, sel);
    else drawScaleHandles3D(ctx, cam, items[sel]);
  }
  drawCompass(ctx, viewport, view.yaw, view.pitch);
  drawViewHint(ctx, viewport, view);
}
