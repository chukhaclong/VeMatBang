/**
 * Bảng nhập số trên màn hình cho điện thoại / máy tính bảng: chạm vào ô nhập số (cài đặt, ô sửa dim, ô số
 * trong danh mục model…) thì hiện bảng phím số thay bàn phím hệ thống. Ô kích thước khi vẽ (#distance) đã có
 * bàn phím riêng trong bảng nhập nên chỉ tắt bàn phím hệ thống.
 */

import { isTouchUI, onTouchUI } from '../core/touch.js';

const NUMERIC = 'input[type="number"], input[inputmode="decimal"], input[inputmode="numeric"], input[data-numpad], input[data-numpad-ready]';
const KEYS = ['7', '8', '9', '⌫', '4', '5', '6', 'C', '1', '2', '3', 'OK', '0', '.', '-'];

let pad = null;
let target = null;
let fresh = false;

/** Chuẩn bị ô nhập cho cảm ứng: tắt bàn phím hệ thống, ô type=number đổi sang text để gõ dở "1." không bị xóa. */
function prepare(input) {
  if (!input || input.dataset.numpadReady) return;
  input.dataset.numpadReady = '1';
  if (input.type === 'number') {
    input.type = 'text';
  }
  input.setAttribute('inputmode', 'none');
}

function prepareAll(root = document) {
  for (const input of root.querySelectorAll(NUMERIC)) prepare(input);
}

function ensurePad() {
  if (pad) return pad;
  pad = document.createElement('div');
  pad.id = 'num-pad';
  pad.className = 'num-pad';
  pad.hidden = true;
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', 'Bảng nhập số');
  for (const key of KEYS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = key;
    btn.dataset.key = key;
    if (key === 'OK') btn.className = 'primary num-pad-ok';
    pad.append(btn);
  }
  // Giữ tiêu điểm ở ô nhập khi chạm phím
  pad.addEventListener('pointerdown', (event) => event.preventDefault());
  pad.addEventListener('click', (event) => {
    const key = event.target.closest('button')?.dataset.key;
    if (key && target) press(key);
  });
  document.body.append(pad);
  return pad;
}

function emit(type) {
  target?.dispatchEvent(new Event(type, { bubbles: true }));
}

function press(key) {
  const input = target;
  if (key === 'OK') {
    emit('change');
    const form = input.form;
    hide();
    input.blur();
    if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
    return;
  }
  const replaceSelection = fresh && input.selectionStart === 0 && input.selectionEnd === input.value.length;
  let v = replaceSelection ? '' : input.value;
  fresh = false;
  if (key === '⌫') v = v.slice(0, -1);
  else if (key === 'C') v = '';
  else if (key === '.') {
    if (!v.includes('.')) v = `${v || '0'}.`;
  } else if (key === '-') v = v.startsWith('-') ? v.slice(1) : `-${v}`;
  else v += key;
  input.value = v;
  emit('input');
}

function show(input) {
  if (target === input) return;
  ensurePad();
  target = input;
  // Ô sửa dim có thể chọn toàn bộ văn bản ngay sau sự kiện focusin.
  fresh = true;
  pad.hidden = false;
}

function hide() {
  if (pad) pad.hidden = true;
  target = null;
}

export function initNumPad() {
  const enable = () => {
    prepareAll();
    const distance = document.getElementById('distance');
    if (distance) distance.setAttribute('inputmode', 'none');
  };
  if (isTouchUI()) enable();
  onTouchUI(enable);

  // Chuẩn bị ngay trước khi ô nhận tiêu điểm (kể cả ô tạo động), để bàn phím hệ thống không bật lên
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!isTouchUI()) return;
      const input = event.target.closest?.(NUMERIC);
      if (input && input.id !== 'distance') prepare(input);
    },
    { capture: true }
  );
  document.addEventListener('focusin', (event) => {
    if (!isTouchUI()) return;
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.id === 'distance') return;
    if (!input.matches(NUMERIC)) return;
    prepare(input);
    show(input);
  });
  document.addEventListener('click', (event) => {
    if (!isTouchUI()) return;
    const input = event.target.closest?.(NUMERIC);
    if (input && input.id !== 'distance' && !input.disabled && !input.readOnly) show(input);
  });
  document.addEventListener('focusout', (event) => {
    if (event.target === target && !pad?.contains(event.relatedTarget)) {
      emit('change');
      hide();
    }
  });
}
