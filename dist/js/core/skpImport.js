/**
 * Bộ đọc model 3D (.skp SketchUp, .obj, .dae) và tự động chiếu ra:
 * - Hình mặt bằng 2D (Top View: X-Y) -> `planDxf`
 * - Hình mặt đứng 2D (Front Elevation: X-Z) -> `wallDxf`
 * - Kích thước thực D × R × C (m) -> `w, h, c`
 */

function buildProjectedViews(vertices, edges, fileName, unitScale = 1, faces = []) {
  if (!vertices.length) {
    throw new Error('Không tìm thấy dữ liệu đỉnh 3D hợp lệ trong file.');
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const [x, y, z] of vertices) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const rawW = Math.max(1e-4, maxX - minX);
  const rawD = Math.max(1e-4, maxY - minY);
  const rawH = Math.max(1e-4, maxZ - minZ);

  const w = Math.max(0.05, Number((rawW * unitScale).toFixed(3)));
  const h = Math.max(0.05, Number((rawD * unitScale).toFixed(3)));
  const c = Math.max(0.05, Number((rawH * unitScale).toFixed(3)));

  const nx = (x) => (x - minX) / rawW;
  const ny = (y) => (maxY - y) / rawD;
  const nz = (z) => (maxZ - z) / rawH;
  // Chiếu trục đo Isometric (3D) chuẩn hóa vào [0..1]
  const isoRaw = (pt) => {
    const ux = nx(pt[0]) - 0.5;
    const vy = 0.5 - ny(pt[1]);
    const zz = 1 - nz(pt[2]);
    return [(ux - vy) * 0.866, -((ux + vy) * 0.5 + zz * 0.866)];
  };

  const topLines = [];
  const frontLines = [];
  const isoRawLines = [];

  if (edges.length) {
    // Giới hạn tối đa ~600 cạnh đại diện để vẽ 2D mượt mà
    const step = Math.max(1, Math.floor(edges.length / 600));
    for (let i = 0; i < edges.length; i += step) {
      const [aIdx, bIdx] = edges[i];
      const a = vertices[aIdx];
      const b = vertices[bIdx];
      if (!a || !b) continue;
      topLines.push([nx(a[0]), ny(a[1]), nx(b[0]), ny(b[1])]);
      frontLines.push([nx(a[0]), nz(a[2]), nx(b[0]), nz(b[2])]);
      const ia = isoRaw(a);
      const ib = isoRaw(b);
      isoRawLines.push([ia[0], ia[1], ib[0], ib[1]]);
    }
  } else {
    // Nếu chỉ có tập điểm (ví dụ .skp), dựng khung bao + đường chiếu đặc trưng
    topLines.push([0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]);
    frontLines.push([0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]);
    const step = Math.max(1, Math.floor(vertices.length / 120));
    for (let i = 0; i + step < vertices.length; i += step) {
      const a = vertices[i];
      const b = vertices[i + step];
      topLines.push([nx(a[0]), ny(a[1]), nx(b[0]), ny(b[1])]);
      frontLines.push([nx(a[0]), nz(a[2]), nx(b[0]), nz(b[2])]);
      const ia = isoRaw(a);
      const ib = isoRaw(b);
      isoRawLines.push([ia[0], ia[1], ib[0], ib[1]]);
    }
  }

  let iMinX = Infinity, iMinY = Infinity, iMaxX = -Infinity, iMaxY = -Infinity;
  for (const [x1, y1, x2, y2] of isoRawLines) {
    iMinX = Math.min(iMinX, x1, x2);
    iMinY = Math.min(iMinY, y1, y2);
    iMaxX = Math.max(iMaxX, x1, x2);
    iMaxY = Math.max(iMaxY, y1, y2);
  }
  const iSpan = Math.max(1e-4, iMaxX - iMinX, iMaxY - iMinY);
  const iOffX = (1 - (iMaxX - iMinX) / iSpan) / 2;
  const iOffY = (1 - (iMaxY - iMinY) / iSpan) / 2;
  const isoLines = isoRawLines.map(([x1, y1, x2, y2]) => [
    iOffX + (x1 - iMinX) / iSpan,
    iOffY + (y1 - iMinY) / iSpan,
    iOffX + (x2 - iMinX) / iSpan,
    iOffY + (y2 - iMinY) / iSpan,
  ]);

  // Đóng gói mesh 3D gọn nhẹ (tối đa ~450 mặt) để dựng đúng hình dáng 3D khi đặt lên bản vẽ
  let mesh3d = null;
  if (faces.length) {
    const fStep = Math.max(1, Math.floor(faces.length / 450));
    const usedMap = new Map();
    const verts = [];
    const compactFaces = [];
    const mapIdx = (vi) => {
      if (usedMap.has(vi)) return usedMap.get(vi);
      const v = vertices[vi];
      if (!v) return -1;
      const idx = verts.length;
      verts.push([
        Number(nx(v[0]).toFixed(4)),
        Number(ny(v[1]).toFixed(4)),
        Number((1 - nz(v[2])).toFixed(4)),
      ]);
      usedMap.set(vi, idx);
      return idx;
    };
    for (let i = 0; i < faces.length; i += fStep) {
      const f = faces[i].map(mapIdx).filter((idx) => idx >= 0);
      if (f.length >= 3) compactFaces.push(f);
    }
    if (compactFaces.length) mesh3d = { verts, faces: compactFaces };
  }

  const label =
    String(fileName || 'Model 3D')
      .replace(/\.(skp|obj|dae)$/i, '')
      .trim() || 'Model 3D';

  return {
    label,
    w,
    h,
    c,
    planDxf: { label, w, h, shapes: { lines: topLines, polylines: [], circles: [] } },
    wallDxf: { label, w, h: c, shapes: { lines: frontLines, polylines: [], circles: [] } },
    isoDxf: { label, w: 1, h: 1, shapes: { lines: isoLines, polylines: [], circles: [] } },
    mesh3d,
  };
}

async function unzipSkpEntries(bytes) {
  if (typeof DecompressionStream === 'undefined') return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let pos = 0;
  while (pos + 30 < bytes.length) {
    if (view.getUint32(pos, true) !== 0x04034b50) {
      pos += 1;
      continue;
    }
    const method = view.getUint16(pos + 8, true);
    const compSize = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const dataStart = pos + 30 + nameLen + extraLen;
    if (dataStart + compSize > bytes.length) break;
    const slice = bytes.slice(dataStart, dataStart + compSize);
    if (method === 0) {
      out.push(slice);
    } else if (method === 8) {
      try {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(slice);
        writer.close();
        const buf = await new Response(ds.readable).arrayBuffer();
        out.push(new Uint8Array(buf));
      } catch {}
    }
    pos = dataStart + Math.max(1, compSize);
  }
  return out;
}

function extractBinarySkpVertices(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vertices = [];
  const sigUtf16 = [0x43, 0x00, 0x56, 0x00, 0x65, 0x00, 0x72, 0x00, 0x74, 0x00, 0x65, 0x00, 0x78, 0x00];
  const sigAscii = [0x43, 0x56, 0x65, 0x72, 0x74, 0x65, 0x78];
  const cleanZero = (n) => (Math.abs(n) < 1e-7 ? 0 : n);
  const isPlausibleInch = (n) => Number.isFinite(n) && Math.abs(n) <= 4000;
  const matchAt = (pos, sig) => {
    if (pos + sig.length + 24 >= bytes.length) return false;
    for (let j = 0; j < sig.length; j++) {
      if (bytes[pos + j] !== sig[j]) return false;
    }
    return true;
  };

  // 1. Tìm vị trí đăng ký lớp "CVertex" trong file nhị phân SketchUp (MFC CArchive)
  let cVertexPos = -1;
  for (let i = 0; i + 16 < bytes.length; i++) {
    if (matchAt(i, sigAscii) || matchAt(i, sigUtf16)) {
      cVertexPos = i;
      break;
    }
  }

  // 2. Đọc các bản ghi CVertex theo header MFC (00 00 03 <flag> 84 + 3 double x, y, z)
  if (cVertexPos >= 0) {
    for (let i = cVertexPos; i + 29 <= bytes.length; i++) {
      if (bytes[i] === 0x00 && bytes[i + 1] === 0x00 && bytes[i + 2] === 0x03 && bytes[i + 4] === 0x84) {
        const x = cleanZero(view.getFloat64(i + 5, true));
        const y = cleanZero(view.getFloat64(i + 13, true));
        const z = cleanZero(view.getFloat64(i + 21, true));
        if (isPlausibleInch(x) && isPlausibleInch(y) && isPlausibleInch(z)) {
          vertices.push([x, y, z]);
        }
      }
    }
  }

  if (vertices.length >= 3) return vertices;

  // 3. Dự phòng cho file .skp đời cũ lặp tên class CVertex trước từng đỉnh
  for (let i = 0; i + 32 < bytes.length; i++) {
    let sigLen = 0;
    if (matchAt(i, sigUtf16)) sigLen = sigUtf16.length;
    else if (matchAt(i, sigAscii)) sigLen = sigAscii.length;
    if (!sigLen) continue;
    const start = i + sigLen;
    for (let off = start; off + 24 <= Math.min(bytes.length, start + 64); off += 1) {
      const x = cleanZero(view.getFloat64(off, true));
      const y = cleanZero(view.getFloat64(off + 8, true));
      const z = cleanZero(view.getFloat64(off + 16, true));
      if (isPlausibleInch(x) && isPlausibleInch(y) && isPlausibleInch(z) && (x !== 0 || y !== 0 || z !== 0)) {
        vertices.push([x, y, z]);
        break;
      }
    }
  }
  return vertices;
}

/** Đọc file nhị phân hoặc ZIP SketchUp (.skp) để trích xuất đỉnh 3D (inch -> mét) và chiếu Top + Mặt đứng + ISO. */
export async function parseSkpBuffer(arrayBuffer, fileName = 'Model SKP') {
  const bytes = new Uint8Array(arrayBuffer);

  // SketchUp 2021+ dùng định dạng nén ZIP (PK\x03\x04)
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    const entries = await unzipSkpEntries(bytes);
    const vertices = [];
    for (const entry of entries) {
      vertices.push(...extractBinarySkpVertices(entry));
    }
    if (vertices.length >= 3) {
      return buildProjectedViews(vertices, [], fileName, 0.0254);
    }
    throw new Error(
      'File .SKP nén (SketchUp 2021+) không chứa dữ liệu lưới giải mã trực tiếp. Hãy Save As về SketchUp 2017–2020 hoặc Export .OBJ / .DAE.'
    );
  }

  let asciiProbe = '';
  for (let i = 0; i < Math.min(bytes.length, 256); i++) {
    if (bytes[i] >= 32 && bytes[i] <= 126) asciiProbe += String.fromCharCode(bytes[i]);
  }
  if (!asciiProbe.includes('SketchUp')) {
    throw new Error('File không đúng định dạng SketchUp (.skp).');
  }

  const vertices = extractBinarySkpVertices(bytes);
  if (vertices.length < 3) {
    throw new Error(
      'Không đọc được đỉnh 3D từ file .SKP này. Hãy lưu dạng SketchUp 2017–2020 hoặc xuất .OBJ / .DAE / .DXF.'
    );
  }

  return buildProjectedViews(vertices, [], fileName, 0.0254);
}

/** Đọc file 3D Wavefront .OBJ và chiếu tự động Top + Mặt đứng + ISO + mesh 3D. */
export function parseObjText(text, fileName = 'Model OBJ') {
  const vertices = [];
  const edges = [];
  const faces = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('v ')) {
      const parts = line.slice(2).trim().split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        // OBJ thường dùng Y làm trục đứng -> đổi sang (X, Z, Y) để Z là chiều cao
        vertices.push([parts[0], parts[2], parts[1]]);
      }
    } else if (line.startsWith('f ') || line.startsWith('l ')) {
      const idxs = line
        .slice(2)
        .trim()
        .split(/\s+/)
        .map((tok) => {
          const raw = parseInt(tok.split('/')[0], 10);
          return raw < 0 ? vertices.length + raw : raw - 1;
        })
        .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < vertices.length);
      if (line.startsWith('f ') && idxs.length >= 3) faces.push(idxs);
      for (let i = 0; i < idxs.length; i++) {
        const next = (i + 1) % idxs.length;
        if (line.startsWith('l ') && i === idxs.length - 1) break;
        edges.push([idxs[i], idxs[next]]);
      }
    }
  }
  let maxAbs = 0;
  for (const [x, y, z] of vertices) {
    maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y), Math.abs(z));
  }
  const unitScale = maxAbs > 20 ? 0.001 : 1;
  return buildProjectedViews(vertices, edges, fileName, unitScale, faces);
}

/** Đọc file 3D COLLADA (.dae xuất từ SketchUp) và chiếu tự động Top + Mặt đứng + ISO + mesh 3D. */
export function parseDaeText(text, fileName = 'Model DAE') {
  const src = String(text || '');
  const unitMatch = src.match(/<unit[^>]*meter=["']([\d.eE+-]+)["']/i);
  const upMatch = src.match(/<up_axis>\s*(Y_UP|Z_UP)\s*<\/up_axis>/i);
  const yUp = upMatch?.[1] === 'Y_UP';

  const vertices = [];
  const edges = [];
  const faces = [];

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(src, 'text/xml');
    const meshes = doc.querySelectorAll('geometry > mesh');
    for (const mesh of meshes) {
      const arrays = new Map();
      for (const arr of mesh.querySelectorAll('source > float_array')) {
        const id = arr.getAttribute('id');
        if (!id) continue;
        arrays.set(id, arr.textContent.trim().split(/\s+/).map(Number).filter(Number.isFinite));
      }
      const sourceOf = new Map();
      for (const s of mesh.querySelectorAll('source')) {
        const fa = s.querySelector('float_array');
        if (s.id && fa?.id && arrays.has(fa.id)) sourceOf.set(`#${s.id}`, arrays.get(fa.id));
      }
      const vMap = new Map();
      for (const vEl of mesh.querySelectorAll('vertices')) {
        const inp = vEl.querySelector('input[semantic="POSITION"]');
        if (vEl.id && inp) {
          const arr = sourceOf.get(inp.getAttribute('source'));
          if (arr) vMap.set(`#${vEl.id}`, arr);
        }
      }
      for (const prim of mesh.querySelectorAll('triangles, polylist')) {
        const inputs = [...prim.querySelectorAll('input')];
        const vInput = inputs.find((i) => i.getAttribute('semantic') === 'VERTEX');
        if (!vInput) continue;
        const posArr = vMap.get(vInput.getAttribute('source'));
        if (!posArr?.length) continue;
        const baseVert = vertices.length;
        for (let i = 0; i + 2 < posArr.length; i += 3) {
          const x = posArr[i], y = posArr[i + 1], z = posArr[i + 2];
          vertices.push(yUp ? [x, z, y] : [x, y, z]);
        }
        const stride = Math.max(1, ...inputs.map((i) => Number(i.getAttribute('offset') || 0) + 1));
        const vOff = Number(vInput.getAttribute('offset') || 0);
        const pEl = prim.querySelector('p');
        if (!pEl) continue;
        const pNums = pEl.textContent.trim().split(/\s+/).map(Number);
        const vcountEl = prim.querySelector('vcount');
        const vcounts = vcountEl ? vcountEl.textContent.trim().split(/\s+/).map(Number) : null;
        let ptr = 0;
        if (vcounts) {
          for (const vc of vcounts) {
            const poly = [];
            for (let k = 0; k < vc && ptr + vOff < pNums.length; k++) {
              poly.push(baseVert + pNums[ptr + vOff]);
              ptr += stride;
            }
            if (poly.length >= 3) {
              faces.push(poly);
              for (let k = 0; k < poly.length; k++) edges.push([poly[k], poly[(k + 1) % poly.length]]);
            }
          }
        } else {
          for (let k = 0; k + 2 * stride + vOff < pNums.length; k += 3 * stride) {
            const tri = [
              baseVert + pNums[k + vOff],
              baseVert + pNums[k + stride + vOff],
              baseVert + pNums[k + 2 * stride + vOff],
            ];
            faces.push(tri);
            edges.push([tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]);
          }
        }
      }
    }
  }

  if (!vertices.length) {
    const match = src.match(/<float_array[^>]*>([\s\S]*?)<\/float_array>/i);
    if (!match) {
      throw new Error('Không tìm thấy dữ liệu hình học 3D trong file .DAE.');
    }
    const nums = match[1].trim().split(/\s+/).map(Number).filter(Number.isFinite);
    for (let i = 0; i + 2 < nums.length; i += 3) {
      vertices.push(yUp ? [nums[i], nums[i + 2], nums[i + 1]] : [nums[i], nums[i + 1], nums[i + 2]]);
    }
  }

  let unitScale = unitMatch ? Number(unitMatch[1]) : 0;
  if (!Number.isFinite(unitScale) || unitScale <= 0) {
    let maxAbs = 0;
    for (const [x, y, z] of vertices) maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y), Math.abs(z));
    unitScale = maxAbs > 20 ? 0.001 : 1;
  }
  return buildProjectedViews(vertices, edges, fileName, unitScale, faces);
}
