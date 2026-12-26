/**
 * Bộ đọc model 3D (.skp SketchUp, .obj, .dae) và tự động chiếu ra:
 * - Hình mặt bằng 2D (Top View: X-Y) -> `planDxf`
 * - Hình mặt đứng 2D (Front Elevation: X-Z) -> `wallDxf`
 * - Kích thước thực D × R × C (m) -> `w, h, c`
 */

function buildProjectedViews(vertices, edges, fileName, unitScale = 1) {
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
  };
}

/** Đọc file nhị phân SketchUp (.skp) để trích xuất đỉnh 3D (inch -> mét) và chiếu Top + Mặt đứng. */
export function parseSkpBuffer(arrayBuffer, fileName = 'Model SKP') {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // SketchUp 2021+ dùng định dạng nén ZIP (PK\x03\x04)
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    throw new Error(
      'File .SKP này là định dạng nén SketchUp 2021+. Hãy Save As về SketchUp 2017–2020 hoặc Export sang .OBJ / .DAE / .DXF để nhập.'
    );
  }

  // Kiểm tra chữ ký SketchUp Model (UTF-16LE hoặc ASCII)
  let asciiProbe = '';
  for (let i = 0; i < Math.min(bytes.length, 96); i++) {
    if (bytes[i] >= 32 && bytes[i] <= 126) asciiProbe += String.fromCharCode(bytes[i]);
  }
  if (!asciiProbe.includes('SketchUp')) {
    throw new Error('File không đúng định dạng SketchUp (.skp).');
  }

  // Tìm các marker "CVertex" (cả UTF-16LE lẫn ASCII)
  const vertices = [];
  const sigUtf16 = [0x43, 0x00, 0x56, 0x00, 0x65, 0x00, 0x72, 0x00, 0x74, 0x00, 0x65, 0x00, 0x78, 0x00];
  const sigAscii = [0x43, 0x56, 0x65, 0x72, 0x74, 0x65, 0x78];
  const isPlausibleInch = (n) => Number.isFinite(n) && Math.abs(n) <= 4000 && (n === 0 || Math.abs(n) >= 1e-4);

  const matchAt = (pos, sig) => {
    if (pos + sig.length + 24 >= bytes.length) return false;
    for (let j = 0; j < sig.length; j++) {
      if (bytes[pos + j] !== sig[j]) return false;
    }
    return true;
  };

  for (let i = 0; i + 32 < bytes.length; i++) {
    let sigLen = 0;
    if (matchAt(i, sigUtf16)) sigLen = sigUtf16.length;
    else if (matchAt(i, sigAscii)) sigLen = sigAscii.length;
    if (!sigLen) continue;

    // Quét tối đa 64 byte sau tên class để tìm bộ 3 số double (x, y, z)
    const start = i + sigLen;
    for (let off = start; off + 24 <= Math.min(bytes.length, start + 64); off += 1) {
      const x = view.getFloat64(off, true);
      const y = view.getFloat64(off + 8, true);
      const z = view.getFloat64(off + 16, true);
      if (isPlausibleInch(x) && isPlausibleInch(y) && isPlausibleInch(z) && (x !== 0 || y !== 0 || z !== 0)) {
        vertices.push([x, y, z]);
        break;
      }
    }
  }

  if (vertices.length < 3) {
    throw new Error(
      'Không đọc được đỉnh 3D từ file .SKP này (có thể đang nén). Hãy lưu dạng SketchUp 2017–2020 hoặc xuất .OBJ / .DAE / .DXF.'
    );
  }

  return buildProjectedViews(vertices, [], fileName, 0.0254);
}

/** Đọc file 3D Wavefront .OBJ và chiếu tự động Top + Mặt đứng. */
export function parseObjText(text, fileName = 'Model OBJ') {
  const vertices = [];
  const edges = [];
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
        .map((tok) => parseInt(tok.split('/')[0], 10) - 1)
        .filter((idx) => Number.isInteger(idx) && idx >= 0);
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
  return buildProjectedViews(vertices, edges, fileName, unitScale);
}

/** Đọc file 3D COLLADA (.dae xuất từ SketchUp) và chiếu tự động Top + Mặt đứng. */
export function parseDaeText(text, fileName = 'Model DAE') {
  const match = String(text || '').match(/<float_array[^>]*>([\s\S]*?)<\/float_array>/i);
  if (!match) {
    throw new Error('Không tìm thấy dữ liệu hình học 3D trong file .DAE.');
  }
  const nums = match[1].trim().split(/\s+/).map(Number).filter(Number.isFinite);
  const vertices = [];
  for (let i = 0; i + 2 < nums.length; i += 3) {
    vertices.push([nums[i], nums[i + 1], nums[i + 2]]);
  }
  let maxAbs = 0;
  for (const [x, y, z] of vertices) {
    maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y), Math.abs(z));
  }
  const unitScale = maxAbs > 20 ? 0.001 : 1;
  return buildProjectedViews(vertices, [], fileName, unitScale);
}
