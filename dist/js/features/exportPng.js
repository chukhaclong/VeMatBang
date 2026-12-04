/**
 * Lưu ảnh PNG của khung làm việc đúng như đang hiển thị trên màn hình (mặt bằng, mặt đứng hoặc 3D).
 */

import { COLORS } from '../core/config.js';
import { $ } from '../core/dom.js';
import { projectFileName } from '../core/projectName.js';
import { setNotice } from '../core/state.js';
import { draw } from '../canvas/renderer.js';

/** Chụp Canvas khung làm việc hiện tại (giữ nguyên góc nhìn, thu phóng, dim…) và tải xuống tệp .png. */
export function exportPlanAsPng() {
  const canvas = $('plan');
  if (!canvas || !canvas.width || !canvas.height) {
    setNotice('Không thể chụp khung làm việc.');
    return;
  }
  draw();

  // Nền đặc phía dưới để ảnh không bị trong suốt
  const output = document.createElement('canvas');
  output.width = canvas.width;
  output.height = canvas.height;
  const ctx = output.getContext('2d');
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, output.width, output.height);
  ctx.drawImage(canvas, 0, 0);

  const fileName = projectFileName('png');
  output.toBlob((blob) => {
    if (!blob) {
      setNotice('Không thể tạo tệp PNG.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setNotice(`Đã lưu ảnh màn hình hiện tại: ${fileName}.`);
  });
}

/** Gắn sự kiện mục "Lưu .png". */
export function initExportPng() {
  $('export').onclick = exportPlanAsPng;
}
