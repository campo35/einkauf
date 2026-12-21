// Zentraler App-Zustand: lädt den Haushaltsstand, hält ihn per Live-Verbindung aktuell und
// berechnet daraus alle abgeleiteten Werte (Gesamtbestände, Lagerortpfade, Listenprüfung, Empfehlungen).
import { useSyncExternalStore } from 'react';
import { api, ApiError, flushOutbox, outbox } from './api.js';
import { HANDY } from './mode.js';
import { stockSummary, locationPaths, checkShoppingItem, lowStock, expiryState } from '../../shared/logic.js';

let snapshot = { status: 'loading', state: null, online: navigator.onLine, pending: outbox.read().length, config: null, toast: null };
const subs = new Set();
function set(patch) { snapshot = { ...snapshot, ...patch }; subs.forEach((f) => f()); }
export const getSnapshot = () => snapshot;
export function useApp(selector = (s) => s) {
  return selector(useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, getSnapshot));
}

/* ---------- Hinweise ---------- */
let toastTimer;
export function toast(text, kind = 'info', ms = 3200) {
  clearTimeout(toastTimer);
  set({ toast: { text, kind, id: Date.now() } });
  toastTimer = setTimeout(() => set({ toast: null }), ms);
}
export function showError(e) { toast(e?.message || 'Das hat nicht geklappt.', 'error', 5000); }

/* ---------- Laden & Synchronisieren ---------- */
let inflight = null, again = false, es = null;
export function refresh() {
  if (inflight) { again = true; return inflight; }
  inflight = (async () => {
    try {
      const r = await api.raw('GET', '/api/state', undefined, { raw: true });
      if (r.status === 401) { closeEvents(); set({ status: 'auth', state: null }); return; }
      if (r.status === 409) { closeEvents(); set({ status: 'nohousehold', state: null }); return; }
      if (r.status === 503 || !r.ok) { if (!snapshot.state) set({ status: 'offline' }); return; }
      const st = await r.json();
      if (!snapshot.state || st.version !== snapshot.state.version || st.household.id !== snapshot.state.household.id) {
        set({ status: 'ready', state: st, derived: derive(st) });
      } else if (snapshot.status !== 'ready') set({ status: 'ready' });
      openEvents();
    } catch (e) {
      if (HANDY) { if (!snapshot.state) set({ status: 'error', error: e?.message || String(e) }); return; }
      if (!snapshot.state) set({ status: 'offline' });
    } finally {
      inflight = null;
      if (again) { again = false; refresh(); }
    }
  })();
  return inflight;
}

function openEvents() {
  if (HANDY) {
    // Änderungen in diesem und anderen Tabs der App melden sich über die lokale Datenbank
    if (!es) es = import('./local/backend.js').then((m) => m.onChange(() => refresh()));
    return;
  }
  if (es || typeof EventSource === 'undefined') return;
  es = new EventSource('/api/events');
  es.addEventListener('change', (ev) => {
    try {
      const { version } = JSON.parse(ev.data);
      if (!snapshot.state || version > snapshot.state.version) refresh();
    } catch { refresh(); }
  });
  es.onerror = () => { if (es?.readyState === EventSource.CLOSED) { es = null; setTimeout(refresh, 3000); } };
}
function closeEvents() { if (!HANDY) es?.close(); if (!HANDY) es = null; }

export async function loadConfig() {
  try { set({ config: await api.get('/api/config') }); } catch { /* offline */ }
}

async function sync() {
  const n = await flushOutbox((e, entry) => toast(`Offline-Änderung abgelehnt: ${e.message}`, 'error', 6000));
  if (n) refresh();
}

export function startSync() {
  if (HANDY) {
    set({ online: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    loadConfig();
    refresh();
    return;
  }
  outbox.onChange((n) => set({ pending: n }));
  addEventListener('online', () => { set({ online: true }); sync(); refresh(); });
  addEventListener('offline', () => set({ online: false }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { sync(); refresh(); } });
  setInterval(() => { if (snapshot.pending) sync(); }, 15000);
  loadConfig();
  refresh().then(sync);
}

/** Lokale Sofortänderung (optimistisch), bis der Server den neuen Stand liefert */
export function patchLocal(fn) {
  if (!snapshot.state) return;
  const st = structuredClone(snapshot.state);
  fn(st);
  set({ state: st, derived: derive(st) });
}

export function resetSession() { closeEvents(); set({ state: null, derived: null }); }

/* ---------- Abgeleitete Daten ---------- */
export function derive(st) {
  const summaries = stockSummary(st.lots);
  const paths = locationPaths(st.locations);
  const productsById = new Map(st.products.map((p) => [p.id, p]));
  const locationsById = new Map(st.locations.map((l) => [l.id, l]));
  const categoriesById = new Map(st.categories.map((c) => [c.id, c]));
  const openItemsByProduct = new Map();
  for (const it of st.items) if (!it.checked && it.product_id) openItemsByProduct.set(it.product_id, it);
  const today = new Date().toISOString().slice(0, 10);
  const days = st.household.settings?.expiry_days ?? 3;
  const checks = new Map();
  for (const it of st.items) checks.set(it.id, checkShoppingItem(it, productsById.get(it.product_id), summaries.get(it.product_id), paths));
  const low = lowStock(st.products, summaries, openItemsByProduct, today);
  const expiring = st.lots
    .map((l) => ({ ...l, state: expiryState(l.best_before, today, days) }))
    .filter((l) => l.state === 'expired' || l.state === 'soon')
    .sort((a, b) => a.best_before.localeCompare(b.best_before));
  return { summaries, paths, productsById, locationsById, categoriesById, openItemsByProduct, checks, low, expiring, today };
}

export { ApiError };
