/**
 * Kết nối Supabase REST API (không cần thư viện ngoài) để đồng bộ bản vẽ & cài đặt lên Cloud.
 * Cấu hình qua `window.__SUPABASE_CONFIG__` hoặc `localStorage` (`mat-bang-studio-supabase-v1`).
 */

const SUPABASE_CFG_KEY = 'mat-bang-studio-supabase-v1';
const DEFAULT_SUPABASE_URL = 'https://puopkfwodanedlnlqagb.supabase.co';
const DEFAULT_SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB1b3BrZndvZGFuZWRsbmxxYWdiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3MzkwODgsImV4cCI6MjExMTMxNTA4OH0.7dpPukboRDRQxHc5qDNAhckzZu6cEntrU9rV7W3X4M8';

export function getSupabaseConfig() {
  const winCfg = typeof window !== 'undefined' ? window.__SUPABASE_CONFIG__ : null;
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(SUPABASE_CFG_KEY));
  } catch {
    stored = null;
  }
  const url = String(stored?.url || winCfg?.url || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
  const anonKey = String(stored?.anonKey || winCfg?.anonKey || DEFAULT_SUPABASE_KEY);
  const planId = String(stored?.planId || winCfg?.planId || 'default-plan').trim() || 'default-plan';
  return { url, anonKey, planId, enabled: Boolean(url && anonKey) };
}

export function saveSupabaseConfig(cfg) {
  try {
    localStorage.setItem(
      SUPABASE_CFG_KEY,
      JSON.stringify({
        url: String(cfg?.url || '').replace(/\/+$/, ''),
        anonKey: String(cfg?.anonKey || ''),
        planId: String(cfg?.planId || 'default-plan').trim() || 'default-plan',
      })
    );
  } catch {}
}

export async function fetchPlanFromSupabase() {
  const { url, anonKey, planId, enabled } = getSupabaseConfig();
  if (!enabled) return null;

  const endpoint = `${url}/rest/v1/mat_bang_plans?id=eq.${encodeURIComponent(planId)}&select=id,title,items,settings,updated_at`;
  const res = await fetch(endpoint, {
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Lỗi tải Supabase (${res.status})`);
  }
  const rows = await res.json();
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

export async function upsertPlanToSupabase({ items, settings, title = 'Mặt bằng Studio' }) {
  const { url, anonKey, planId, enabled } = getSupabaseConfig();
  if (!enabled) return false;

  const endpoint = `${url}/rest/v1/mat_bang_plans`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({
      id: planId,
      title,
      items: items ?? [],
      settings: settings ?? {},
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) {
    throw new Error(`Lỗi lưu Supabase (${res.status})`);
  }
  return true;
}
