/**
 * Thanh tiêu đề: tên công trình và menu "Lưu" (Lưu tên bản vẽ, Lưu .dxf, Lưu .dae, Lưu .png).
 */

import { $ } from '../core/dom.js';
import { getProjectName, onProjectNameChange, setProjectName } from '../core/projectName.js';
import { setNotice } from '../core/state.js';

function renderProjectName(name) {
  const el = $('project-name');
  if (el) el.textContent = name;
  document.title = `${name} — Mặt Bằng Studio`;
}

function setMenuOpen(open) {
  const menu = $('save-menu');
  const btn = $('save-menu-btn');
  if (!menu || !btn) return;
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  btn.classList.toggle('active', open);
  if (open) {
    const input = $('save-name-input');
    input.value = getProjectName();
  }
}

/** Gắn sự kiện menu Lưu; các mục .dxf / .dae / .png đã có xử lý riêng, ở đây chỉ đóng menu sau khi bấm. */
export function initSaveMenu() {
  renderProjectName(getProjectName());
  onProjectNameChange(renderProjectName);

  const menu = $('save-menu');
  const btn = $('save-menu-btn');
  if (!menu || !btn) return;

  btn.onclick = (event) => {
    event.stopPropagation();
    setMenuOpen(menu.hidden);
  };

  $('save-name-form').onsubmit = (event) => {
    event.preventDefault();
    setProjectName($('save-name-input').value);
    setMenuOpen(false);
    setNotice(`Đã lưu tên bản vẽ: ${getProjectName()}.`);
  };

  for (const item of menu.querySelectorAll('.save-item')) {
    item.addEventListener('click', () => setMenuOpen(false));
  }

  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !btn.contains(event.target)) setMenuOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      setMenuOpen(false);
      btn.focus();
    }
  });
}
