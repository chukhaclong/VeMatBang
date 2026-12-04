/**
 * Đọc và lưu trữ dữ liệu mặt bằng và cài đặt vào localStorage.
 */

import { SETTINGS_STORAGE_KEY, STORAGE_KEY } from './config.js';
import { getSupabaseConfig, upsertPlanToSupabase } from './supabaseClient.js';

let cloudSyncTimer = null;

function scheduleCloudSync() {
  const cfg = getSupabaseConfig();
  if (!cfg.enabled) return;
  if (cloudSyncTimer) clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    const items = loadPlan() || [];
    const settings = loadSettings() || {};
    upsertPlanToSupabase({ items, settings }).catch(() => {});
  }, 800);
}

/** Tải danh sách đối tượng đã lưu; trả về null nếu không có hoặc dữ liệu lỗi. */
export function loadPlan() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(saved) ? saved : null;
  } catch {
    return null;
  }
}

/** Lưu danh sách đối tượng hiện tại xuống localStorage. */
export function savePlan(items) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    scheduleCloudSync();
  } catch {
    // Bỏ qua lỗi khi trình duyệt chặn lưu trữ hoặc hết dung lượng
  }
}

/** Tải cài đặt người dùng đã lưu; trả về null nếu chưa có. */
export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY));
    return saved && typeof saved === 'object' ? saved : null;
  } catch {
    return null;
  }
}

/** Lưu cài đặt người dùng xuống localStorage. */
export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    scheduleCloudSync();
  } catch {
    // Bỏ qua lỗi khi trình duyệt chặn lưu trữ hoặc hết dung lượng
  }
}
