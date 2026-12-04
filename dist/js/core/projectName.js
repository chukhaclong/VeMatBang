/**
 * Tên công trình / bản vẽ: hiện trên thanh tiêu đề và dùng làm tên tệp khi lưu (.dxf, .dae, .png).
 */

const PROJECT_NAME_KEY = 'mat-bang-studio-project-name-v1';
export const DEFAULT_PROJECT_NAME = 'Công trình chưa đặt tên';

const listeners = new Set();

let projectName = (() => {
  try {
    return localStorage.getItem(PROJECT_NAME_KEY) || DEFAULT_PROJECT_NAME;
  } catch {
    return DEFAULT_PROJECT_NAME;
  }
})();

/** Tên công trình hiện tại. */
export function getProjectName() {
  return projectName;
}

/** Đổi tên công trình (rỗng = tên mặc định), lưu lại và báo cho giao diện cập nhật. */
export function setProjectName(name) {
  projectName = String(name ?? '').trim() || DEFAULT_PROJECT_NAME;
  try {
    localStorage.setItem(PROJECT_NAME_KEY, projectName);
  } catch {
    // Bỏ qua lỗi khi trình duyệt chặn lưu trữ
  }
  for (const fn of listeners) fn(projectName);
}

export function onProjectNameChange(fn) {
  listeners.add(fn);
}

/** Tên tệp an toàn từ tên công trình (bỏ ký tự cấm trong tên tệp), kèm hậu tố và phần mở rộng. */
export function projectFileName(ext, suffix = '') {
  const base =
    projectName === DEFAULT_PROJECT_NAME
      ? 'mat-bang'
      : projectName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() || 'mat-bang';
  return `${base}${suffix}.${ext}`;
}
