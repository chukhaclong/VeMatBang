/**
 * Tiện ích truy cập và tạo phần tử DOM.
 */

/** Lấy phần tử theo ID. */
export function $(id) {
  return document.getElementById(id);
}

/** Tạo nút bấm chuẩn, gắn sự kiện click và thêm vào phần tử cha. */
export function createButton(parent, label, onClick, id) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = onClick;
  if (id) button.id = id;
  parent.append(button);
  return button;
}
