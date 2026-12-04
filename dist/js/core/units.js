/**
 * Chuyển đổi đơn vị đo (m, cm, mm) và định dạng số thập phân theo cài đặt hiển thị.
 */

import { UNIT_FACTORS } from './config.js';

/** Chuyển giá trị từ mét sang đơn vị đích (`m`, `cm`, `mm`). */
export function metersToUnit(meters, unit = 'm') {
  return meters * (UNIT_FACTORS[unit] ?? 1);
}

/** Chuyển giá trị từ đơn vị nhập (`m`, `cm`, `mm`) về mét nội bộ. */
export function unitToMeters(value, unit = 'm') {
  return value / (UNIT_FACTORS[unit] ?? 1);
}

/** Định dạng một giá trị mét thành chuỗi số theo đơn vị và số thập phân (0..3). */
export function formatNumber(meters, settings) {
  const unit = settings?.unit ?? 'm';
  const decimals = Number.isInteger(settings?.decimals) ? settings.decimals : 2;
  return metersToUnit(meters, unit).toFixed(decimals);
}

/** Định dạng chiều dài kèm đơn vị (nếu bật `showUnit`). */
export function formatLength(meters, settings) {
  const value = formatNumber(meters, settings);
  return settings?.showUnit === false ? value : `${value} ${settings?.unit ?? 'm'}`;
}

/** Định dạng tọa độ [x, y] (tính bằng mét) sang chuỗi hiển thị trên thanh trạng thái. */
export function formatCoords(point, settings) {
  const x = formatNumber(point[0], settings);
  const y = formatNumber(point[1], settings);
  return settings?.showUnit === false ? `${x}, ${y}` : `${x}, ${y} ${settings?.unit ?? 'm'}`;
}
