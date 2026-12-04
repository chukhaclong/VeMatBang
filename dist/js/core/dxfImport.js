/**
 * Bộ đọc file .DXF (ASCII) đơn giản cho model 2D:
 * Hỗ trợ LINE, LWPOLYLINE, POLYLINE/VERTEX, CIRCLE và chuẩn hóa về kích thước (w, h) tính theo mét.
 */

function parsePairs(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    pairs.push([lines[i].trim(), lines[i + 1].trim()]);
  }
  return pairs;
}

export function parseDxfModel(text, fileName = 'Model DXF') {
  const pairs = parsePairs(text);
  const dxfLines = [];
  const dxfCircles = [];
  const dxfPolylines = [];

  let inEntities = false;
  let current = null;
  let polyPts = null;
  let inPolyline = false;
  let inVertex = false;
  let vx = 0;
  let vy = 0;

  const flushEntity = () => {
    if (!current) return;
    if (current.type === 'LINE' && current.x1 != null && current.x2 != null) {
      dxfLines.push([current.x1, current.y1 ?? 0, current.x2, current.y2 ?? 0]);
    } else if (current.type === 'CIRCLE' && current.cx != null && current.r > 0) {
      dxfCircles.push([current.cx, current.cy ?? 0, current.r]);
    } else if (current.type === 'LWPOLYLINE' && current.pts?.length >= 2) {
      if (current.closed && current.pts.length >= 3) {
        dxfPolylines.push([...current.pts, current.pts[0]]);
      } else {
        dxfPolylines.push(current.pts);
      }
    }
    current = null;
  };

  for (let i = 0; i < pairs.length; i++) {
    const [code, val] = pairs[i];
    if (code === '0' && val === 'SECTION') {
      const next = pairs[i + 1];
      if (next && next[0] === '2' && next[1] === 'ENTITIES') {
        inEntities = true;
      }
      continue;
    }
    if (!inEntities) continue;
    if (code === '0' && val === 'ENDSEC') {
      flushEntity();
      break;
    }

    if (code === '0') {
      if (inVertex && polyPts) {
        polyPts.push([vx, vy]);
        inVertex = false;
      }
      if (val === 'SEQEND' && inPolyline) {
        if (polyPts && polyPts.length >= 2) {
          dxfPolylines.push(polyPts);
        }
        inPolyline = false;
        polyPts = null;
        continue;
      }
      if (inPolyline && val === 'VERTEX') {
        inVertex = true;
        vx = 0;
        vy = 0;
        continue;
      }
      flushEntity();
      if (val === 'POLYLINE') {
        inPolyline = true;
        polyPts = [];
      } else if (val === 'LINE' || val === 'CIRCLE' || val === 'LWPOLYLINE') {
        current = { type: val, pts: [] };
      }
      continue;
    }

    const num = Number(val);
    if (inVertex) {
      if (code === '10' && Number.isFinite(num)) vx = num;
      if (code === '20' && Number.isFinite(num)) vy = num;
      continue;
    }

    if (!current || !Number.isFinite(num)) continue;
    if (current.type === 'LINE') {
      if (code === '10') current.x1 = num;
      if (code === '20') current.y1 = num;
      if (code === '11') current.x2 = num;
      if (code === '21') current.y2 = num;
    } else if (current.type === 'CIRCLE') {
      if (code === '10') current.cx = num;
      if (code === '20') current.cy = num;
      if (code === '40') current.r = num;
    } else if (current.type === 'LWPOLYLINE') {
      if (code === '70') current.closed = (num & 1) === 1;
      if (code === '10') current._px = num;
      if (code === '20') {
        current.pts.push([current._px ?? 0, num]);
      }
    }
  }
  flushEntity();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (x, y) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const [x1, y1, x2, y2] of dxfLines) {
    expand(x1, y1);
    expand(x2, y2);
  }
  for (const pts of dxfPolylines) {
    for (const [x, y] of pts) expand(x, y);
  }
  for (const [cx, cy, r] of dxfCircles) {
    expand(cx - r, cy - r);
    expand(cx + r, cy + r);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    throw new Error('Không tìm thấy hình học hợp lệ (LINE/POLYLINE/CIRCLE) trong file DXF.');
  }

  const rawW = Math.max(1e-4, maxX - minX);
  const rawH = Math.max(1e-4, maxY - minY);
  // Tự động quy đổi mm -> m nếu kích thước DXF lớn hơn 20
  const unitScale = Math.max(rawW, rawH) > 20 ? 0.001 : 1;
  const w = Math.max(0.05, Number((rawW * unitScale).toFixed(3)));
  const h = Math.max(0.05, Number((rawH * unitScale).toFixed(3)));

  // Chuẩn hóa tọa độ về [0..1] × [0..1] (lật Y vì DXF Y hướng lên)
  const normX = (x) => (x - minX) / rawW;
  const normY = (y) => (maxY - y) / rawH;

  const shapes = {
    lines: dxfLines.map(([x1, y1, x2, y2]) => [normX(x1), normY(y1), normX(x2), normY(y2)]),
    polylines: dxfPolylines.map((pts) => pts.map(([x, y]) => [normX(x), normY(y)])),
    circles: dxfCircles.map(([cx, cy, r]) => [normX(cx), normY(cy), r / rawW, r / rawH]),
  };

  const label = String(fileName || 'Model DXF').replace(/\.dxf$/i, '').trim() || 'Model DXF';
  return { label, w, h, c: 0.8, shapes };
}
