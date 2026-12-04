/**
 * Xuất mô hình 3D của bản vẽ ra tệp COLLADA (.dae) — định dạng SketchUp nhập trực tiếp
 * (SketchUp: File → Import → chọn tệp .dae, rồi File → Save để lưu thành .skp).
 *
 * Định dạng .skp là định dạng đóng, chỉ ghi được bằng SketchUp SDK (thư viện C/C++),
 * nên trình duyệt không thể tạo trực tiếp tệp .skp.
 *
 * Hình học lấy từ đúng cảnh 3D đang xem (`buildScene3D`): tường có lỗ cửa, cửa, kính, nội thất,
 * model gắn tường, chi tiết xây dựng. Đơn vị mét, trục Z hướng lên.
 */

import { projectFileName } from '../core/projectName.js';
import { buildScene3D, buildWallDims3D } from '../canvas/view3d.js';
import { $ } from '../core/dom.js';
import { setNotice, state } from '../core/state.js';

const fmt = (n) => (Math.abs(n) < 1e-9 ? '0' : Number(n.toFixed(5)).toString());

function escapeXml(text) {
  return String(text).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

/**
 * Đổi hệ tọa độ bản vẽ (x phải, y xuống, z lên) sang hệ tay phải của SketchUp (x phải, y lên, z lên)
 * bằng cách đảo trục y; tam giác được quay lại chiều để mặt trước hướng theo pháp tuyến.
 */
const toModel = (p) => [p[0], -p[1], p[2]];

function triangleFacesNormal(a, b, c, n) {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  return cx * n[0] + cy * n[1] + cz * n[2] >= 0;
}

/*
 * Phông chữ nét đơn (kiểu LED 7 đoạn) để dựng chữ dim thành các cạnh nằm ngang trong SketchUp
 * (COLLADA không có đối tượng chữ). Tọa độ glyph: x ∈ [0, w], y ∈ [0, 1] (y hướng lên).
 */
const SEG = {
  a: [[0, 1], [0.6, 1]],
  b: [[0.6, 1], [0.6, 0.5]],
  c: [[0.6, 0.5], [0.6, 0]],
  d: [[0, 0], [0.6, 0]],
  e: [[0, 0], [0, 0.5]],
  f: [[0, 0.5], [0, 1]],
  g: [[0, 0.5], [0.6, 0.5]],
};
const seg = (keys) => [...keys].map((k) => SEG[k]);
const GLYPHS = {
  0: { w: 0.6, s: seg('abcdef') },
  1: { w: 0.6, s: seg('bc') },
  2: { w: 0.6, s: seg('abged') },
  3: { w: 0.6, s: seg('abgcd') },
  4: { w: 0.6, s: seg('fgbc') },
  5: { w: 0.6, s: seg('afgcd') },
  6: { w: 0.6, s: seg('afgedc') },
  7: { w: 0.6, s: seg('abc') },
  8: { w: 0.6, s: seg('abcdefg') },
  9: { w: 0.6, s: seg('abcdfg') },
  '-': { w: 0.6, s: seg('g') },
  '.': { w: 0.12, s: [[[0, 0], [0.12, 0]], [[0.12, 0], [0.12, 0.12]], [[0.12, 0.12], [0, 0.12]], [[0, 0.12], [0, 0]]] },
  ',': { w: 0.12, s: [[[0.12, 0.12], [0, -0.15]]] },
  m: { w: 0.6, s: [[[0, 0], [0, 0.6]], [[0, 0.6], [0.6, 0.6]], [[0.6, 0.6], [0.6, 0]], [[0.3, 0.6], [0.3, 0]]] },
  c: { w: 0.45, s: [[[0.45, 0.6], [0, 0.6]], [[0, 0.6], [0, 0]], [[0, 0], [0.45, 0]]] },
  ' ': { w: 0.25, s: [] },
};
const GLYPH_GAP = 0.22;

/** Chữ dim -> các đoạn thẳng 3D (căn giữa tại `pos`, chạy theo `dir`, đứng theo `up`, cao `height`). */
function textToLines({ text, pos, dir, up, height }) {
  const chars = [...String(text)].map((ch) => GLYPHS[ch] || GLYPHS[' ']);
  const total = chars.reduce((sum, g) => sum + g.w + GLYPH_GAP, 0) - GLYPH_GAP;
  const at = (gx, gy) => pos.map((v, i) => v + dir[i] * gx * height + up[i] * (gy - 0.5) * height);
  const lines = [];
  let x = -total / 2;
  for (const g of chars) {
    for (const [[x0, y0], [x1, y1]] of g.s) lines.push([at(x + x0, y0), at(x + x1, y1)]);
    x += g.w + GLYPH_GAP;
  }
  return lines;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return [217, 45, 32];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const geometryXml =(id, positions, normals, triangles) => `<geometry id="${id}-mesh" name="${id}-mesh"><mesh>
        <source id="${id}-mesh-positions"><float_array id="${id}-mesh-positions-array" count="${positions.length}">${positions.map(fmt).join(' ')}</float_array>
          <technique_common><accessor source="#${id}-mesh-positions-array" count="${positions.length / 3}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common>
        </source>
        <source id="${id}-mesh-normals"><float_array id="${id}-mesh-normals-array" count="${normals.length}">${normals.map(fmt).join(' ')}</float_array>
          <technique_common><accessor source="#${id}-mesh-normals-array" count="${normals.length / 3}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common>
        </source>
        <vertices id="${id}-mesh-vertices"><input semantic="POSITION" source="#${id}-mesh-positions"/></vertices>
        ${triangles
          .map(
            ({ matId, indices }) =>
              `<triangles material="${matId}" count="${indices.length / 6}"><input semantic="VERTEX" source="#${id}-mesh-vertices" offset="0"/><input semantic="NORMAL" source="#${id}-mesh-normals" offset="1"/><p>${indices.join(' ')}</p></triangles>`
          )
          .join('\n        ')}
      </mesh></geometry>`;

/**
 * Tạo nội dung tệp .dae từ danh sách item hiện tại.
 * Mỗi đối tượng (từng bức tường, cửa đi, cửa sổ, nội thất, chi tiết…) là một geometry + một node riêng
 * (khai báo trong library_nodes, đặt vào cảnh bằng instance_node) → SketchUp nhập thành các component tách rời,
 * đặt tên theo loại ("Tường 1", "Cửa đi 2"…).
 */
export function buildColladaContent(items) {
  const { scene } = buildScene3D(items);
  const materialIds = new Map(); // material -> id
  // group key -> { id, name, positions, normals, posMap, nrmMap, byMat: Map<matId, indices[]> }
  const objects = new Map();
  let skipped = 0;

  const isFinitePoint = (p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
  const addUnique = (list, map, v) => {
    const key = `${fmt(v[0])},${fmt(v[1])},${fmt(v[2])}`;
    let i = map.get(key);
    if (i === undefined) {
      i = list.length / 3;
      list.push(v[0], v[1], v[2]);
      map.set(key, i);
    }
    return i;
  };

  for (const poly of scene.polys) {
    const pts = poly.pts.map(toModel);
    const n = toModel(poly.normal);
    // Bỏ mặt có tọa độ không hợp lệ (NaN / vô cực) — một giá trị NaN làm SketchUp từ chối cả tệp
    if (pts.length < 3 || !pts.every(isFinitePoint) || !isFinitePoint(n)) {
      skipped++;
      continue;
    }
    const m = poly.material;
    if (!materialIds.has(m)) materialIds.set(m, `mat${materialIds.size}`);
    const matId = materialIds.get(m);

    const gKey = poly.group?.key ?? 'other';
    if (!objects.has(gKey)) {
      objects.set(gKey, {
        id: `obj${objects.size}`,
        name: poly.group?.name ?? 'Khác',
        positions: [],
        normals: [],
        posMap: new Map(),
        nrmMap: new Map(),
        byMat: new Map(),
      });
    }
    const o = objects.get(gKey);
    if (!o.byMat.has(matId)) o.byMat.set(matId, []);
    const indices = o.byMat.get(matId);
    const nLen = Math.hypot(n[0], n[1], n[2]) || 1;
    const ni = addUnique(o.normals, o.nrmMap, n.map((c) => c / nLen));
    const idx = pts.map((p) => addUnique(o.positions, o.posMap, p));

    for (let i = 1; i < pts.length - 1; i++) {
      let tri = [0, i, i + 1];
      // Bỏ tam giác suy biến (trùng đỉnh sau khi làm tròn) — SketchUp không tạo được mặt từ chúng
      if (new Set(tri.map((k) => idx[k])).size < 3) continue;
      const [a, b, c] = tri.map((k) => pts[k]);
      const area = Math.hypot(
        (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
        (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      );
      if (area < 1e-8) continue;
      if (!triangleFacesNormal(a, b, c, n)) tri = [0, i + 1, i];
      for (const k of tri) indices.push(idx[k], ni);
    }
  }
  if (skipped) console.warn(`Xuất 3D: bỏ qua ${skipped} mặt có tọa độ không hợp lệ.`);

  const objList = [...objects.values()]
    .map((o) => ({ ...o, triangles: [...o.byMat].filter(([, ind]) => ind.length).map(([matId, indices]) => ({ matId, indices })) }))
    .filter((o) => o.triangles.length);
  const usedMats = new Set(objList.flatMap((o) => o.triangles.map((t) => t.matId)));
  const matList = [...materialIds].filter(([, id]) => usedMats.has(id));
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  const effects = matList
    .map(([material, id]) => {
      const [r, gr, b] = material.rgb.map((c) => fmt(c / 255));
      const transparent =
        material.alpha < 1
          ? `<transparent opaque="A_ONE"><color>1 1 1 ${fmt(material.alpha)}</color></transparent><transparency><float>1</float></transparency>`
          : '';
      return `<effect id="${id}-effect" name="${id}-effect"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>${r} ${gr} ${b} 1</color></diffuse>${transparent}</lambert></technique></profile_COMMON></effect>`;
    })
    .join('\n    ');

  const materials = matList
    .map(([, id]) => `<material id="${id}" name="${id}"><instance_effect url="#${id}-effect"/></material>`)
    .join('\n    ');

  const geometries = objList.map((o) => geometryXml(o.id, o.positions, o.normals, o.triangles)).join('\n    ');

  const libraryNodes = objList
    .map((o) => {
      const binds = o.triangles
        .map(({ matId }) => `<instance_material symbol="${matId}" target="#${matId}"/>`)
        .join('');
      return `<node id="${o.id}-def" name="${escapeXml(o.name)}"><instance_geometry url="#${o.id}-mesh"><bind_material><technique_common>${binds}</technique_common></bind_material></instance_geometry></node>`;
    })
    .join('\n    ');

  const sceneNodes = objList
    .map((o) => `<node id="${o.id}" name="${escapeXml(o.name)}"><instance_node url="#${o.id}-def"/></node>`)
    .join('\n      ');

  // Dim tường: các cạnh nằm ngang (đường dim, chân dim, đầu mút, chữ nét đơn) gộp trong component "Dim"
  const dims = buildWallDims3D(items);
  let dimEffect = '';
  let dimMaterial = '';
  let dimGeometry = '';
  let dimLibNode = '';
  let dimSceneNode = '';
  const positions = [];
  const posMap = new Map();
  // Mỗi nhóm màu (Dim, Dim 2 — dim chồng nhau) là một vật liệu riêng trong cùng component "Dim"
  const groups = [
    { id: 'matdim', name: 'Dim', color: state.settings.dimColor || '#d92d20', dims },
    { id: 'matdim2', name: 'Dim 2', color: state.settings.dimColor2 || '#2563eb', dims: dims.alt },
  ]
    .map((g) => {
      const idx = [];
      const segs = [...g.dims.lines, ...g.dims.texts.flatMap(textToLines)]
        .map(([p, q]) => [toModel(p), toModel(q)])
        .filter(([p, q]) => isFinitePoint(p) && isFinitePoint(q));
      for (const [p, q] of segs) {
        const ia = addUnique(positions, posMap, p);
        const ib = addUnique(positions, posMap, q);
        if (ia !== ib) idx.push(ia, ib);
      }
      // Đầu mút đặc (chấm tròn / mũi tên): tam giác quạt cùng vật liệu
      const tri = [];
      for (const poly of g.dims.fills || []) {
        const ids = poly.map(toModel).filter(isFinitePoint).map((p) => addUnique(positions, posMap, p));
        if (ids.length !== poly.length) continue;
        for (let i = 1; i < ids.length - 1; i++) tri.push(ids[0], ids[i], ids[i + 1]);
      }
      return { ...g, idx, tri };
    })
    .filter((g) => g.idx.length);
  if (groups.length) {
    dimEffect = groups
      .map((g) => {
        const [r, gg, bb] = hexToRgb(g.color).map((c) => fmt(c / 255));
        return `<effect id="${g.id}-effect" name="${g.id}-effect"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>${r} ${gg} ${bb} 1</color></diffuse></lambert></technique></profile_COMMON></effect>`;
      })
      .join('\n    ');
    dimMaterial = groups
      .map((g) => `<material id="${g.id}" name="${g.name}"><instance_effect url="#${g.id}-effect"/></material>`)
      .join('\n    ');
    const prims = groups
      .map((g) => {
        let out = `<lines material="${g.id}" count="${g.idx.length / 2}"><input semantic="VERTEX" source="#dim-mesh-vertices" offset="0"/><p>${g.idx.join(' ')}</p></lines>`;
        if (g.tri.length) {
          out += `
        <triangles material="${g.id}" count="${g.tri.length / 3}"><input semantic="VERTEX" source="#dim-mesh-vertices" offset="0"/><p>${g.tri.join(' ')}</p></triangles>`;
        }
        return out;
      })
      .join('\n        ');
    dimGeometry = `<geometry id="dim-mesh" name="dim-mesh"><mesh>
        <source id="dim-mesh-positions"><float_array id="dim-mesh-positions-array" count="${positions.length}">${positions.map(fmt).join(' ')}</float_array>
          <technique_common><accessor source="#dim-mesh-positions-array" count="${positions.length / 3}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common>
        </source>
        <vertices id="dim-mesh-vertices"><input semantic="POSITION" source="#dim-mesh-positions"/></vertices>
        ${prims}
      </mesh></geometry>`;
    const binds = groups.map((g) => `<instance_material symbol="${g.id}" target="#${g.id}"/>`).join('');
    dimLibNode = `<node id="dim-def" name="Dim"><instance_geometry url="#dim-mesh"><bind_material><technique_common>${binds}</technique_common></bind_material></instance_geometry></node>`;
    dimSceneNode = `<node id="dim" name="Dim"><instance_node url="#dim-def"/></node>`;
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset>
    <contributor><authoring_tool>Mat Bang Studio</authoring_tool></contributor>
    <created>${now}</created>
    <modified>${now}</modified>
    <unit name="meter" meter="1"/>
    <up_axis>Z_UP</up_axis>
  </asset>
  <library_effects>
    ${effects}
    ${dimEffect}
  </library_effects>
  <library_materials>
    ${materials}
    ${dimMaterial}
  </library_materials>
  <library_geometries>
    ${geometries}
    ${dimGeometry}
  </library_geometries>
  <library_nodes>
    ${libraryNodes}
    ${dimLibNode}
  </library_nodes>
  <library_visual_scenes>
    <visual_scene id="scene" name="${escapeXml('Mat bang 3D')}">
      ${sceneNodes}
      ${dimSceneNode}
    </visual_scene>
  </library_visual_scenes>
  <scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>
`;
}

/** Tạo và tải xuống tệp `mat-bang-3d.dae`; trả về true nếu thành công. */
export function exportPlanAs3d() {
  if (!state.items.some((it) => it.type === 'wall')) {
    setNotice('Vẽ ít nhất một bức tường trước khi lưu mô hình 3D.');
    return false;
  }
  const content = buildColladaContent(state.items);
  const blob = new Blob([content], { type: 'model/vnd.collada+xml' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = projectFileName('dae', '-3d');
  link.click();
  URL.revokeObjectURL(url);
  setNotice(`Đã lưu ${link.download}. Mở bằng SketchUp: File → Import, rồi File → Save để lưu thành .skp.`);
  return true;
}

/** Gắn sự kiện cho nút Lưu 3D trên thanh tiêu đề. */
export function initExport3d() {
  const btn = $('export-3d');
  if (btn) btn.onclick = exportPlanAs3d;
}
