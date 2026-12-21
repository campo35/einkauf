// Handy-Modus: Sicherung herunterladen/teilen und Übernahme der Daten aus der alten „Familien-Einkauf“-App.
import { api } from '../api.js';

const LAST_BACKUP = 'vh-last-backup';
const OLD_KEY = 'fe-demo-v1';
const OLD_DONE = 'vh-alt-uebernommen';

export const lastBackup = () => { try { return localStorage.getItem(LAST_BACKUP); } catch { return null; } };
const markBackup = () => { try { localStorage.setItem(LAST_BACKUP, new Date().toISOString()); } catch { /* egal */ } };

/** Holt eine Exportdatei aus der lokalen Datenbank */
export async function exportFile(kind) {
  const r = await api.raw('GET', `/api/export/${kind}`, undefined, { raw: true });
  if (!r.ok) throw new Error('Export fehlgeschlagen.');
  const date = new Date().toISOString().slice(0, 10);
  const name = kind === 'json' ? `vorratsheld-sicherung-${date}.json` : `vorratsheld-inventar-${date}.csv`;
  const type = kind === 'json' ? 'application/json' : 'text/csv';
  return new File([await r.blob()], name, { type });
}

export function canShareFiles() {
  try { return !!navigator.canShare?.({ files: [new File(['x'], 'x.json', { type: 'application/json' })] }); } catch { return false; }
}

export async function downloadExport(kind) {
  const file = await exportFile(kind);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  if (kind === 'json') markBackup();
  return file.name;
}

/** Teilen-Dialog des Handys (z. B. „In Dateien sichern“, Google Drive, E-Mail) */
export async function shareExport(kind) {
  const file = await exportFile(kind);
  try {
    await navigator.share({ files: [file], title: 'Vorratsheld-Sicherung' });
  } catch (e) {
    if (e?.name === 'AbortError') return false;
    throw e;
  }
  if (kind === 'json') markBackup();
  return true;
}

/* ---------- Alte App ---------- */
export function oldAppData() {
  try {
    if (localStorage.getItem(OLD_DONE)) return null;
    const d = JSON.parse(localStorage.getItem(OLD_KEY) || 'null');
    if (!d) return null;
    const ok = (x) => x && typeof x.name === 'string' && x.name.trim();
    const stock = Object.entries(d.stock || {}).map(([id, v]) => ({ id, ...v })).filter(ok);
    const list = Object.values(d.list || {}).filter(ok);
    if (!stock.length && !list.length) return null;
    const codes = {};
    for (const [code, c] of Object.entries(d.codes || {})) if (c?.key && /^\d{8,14}$/.test(code) && !codes[c.key]) codes[c.key] = code;
    return { stock, list, codes };
  } catch {
    return null;
  }
}

export function dismissOldApp() { try { localStorage.setItem(OLD_DONE, new Date().toISOString()); } catch { /* egal */ } }

const UNITS = ['Stk', 'Pck', 'Fl', 'Dose', 'Glas', 'Becher', 'Beutel', 'Tüte', 'Kiste', 'Rolle', 'Tube', 'Bund', 'Tafel', 'kg', 'g', 'l', 'ml'];
const num = (v) => String(Math.round((Number(v) || 0) * 1000) / 1000).replace('.', ',');
const cell = (v) => { const s = String(v ?? ''); return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** Übernimmt Vorrat (als Inventur in den Lagerort „Vorrat“) und offene Listeneinträge. */
export async function importOldApp(data, listId) {
  let stock = { created: 0, updated: 0, stock_rows: 0, errors: [] };
  if (data.stock.length) {
    const rows = [['Produkt', 'Barcode', 'Menge', 'Einheit', 'Lagerort', 'Mindestbestand']];
    for (const s of data.stock) rows.push([s.name.trim(), data.codes[s.id] || '', num(s.qty), UNITS.includes(s.unit) ? s.unit : 'Stk', 'Vorrat', s.min ? num(s.min) : '']);
    const csv = rows.map((r) => r.map(cell).join(';')).join('\r\n');
    stock = await api.raw('POST', '/api/import/csv', csv, { headers: { 'Content-Type': 'text/csv' }, key: `alt-app-csv-${data.stock.length}` });
  }
  let added = 0;
  const errors = [...(stock.errors || [])];
  for (const [i, it] of data.list.entries()) {
    try {
      await api.post(`/api/lists/${listId}/items`, { name: it.name.trim(), quantity: Number(it.qty) > 0 ? Number(it.qty) : undefined, unit: UNITS.includes(it.unit) ? it.unit : undefined }, { key: `alt-app-list-${i}` });
      added++;
    } catch (e) { errors.push(`${it.name}: ${e.message}`); }
  }
  dismissOldApp();
  return { products: stock.created + stock.updated, list: added, errors };
}
