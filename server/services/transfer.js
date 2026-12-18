// Export und Import der Haushaltsdaten (JSON = vollständige Sicherung, CSV = Inventarliste für Tabellenprogramme)
import { newId } from '../db.js';
import { bad } from '../errors.js';
import { locationPaths, norm, UNIT_KEYS, stockSummary } from '../../shared/logic.js';

const TABLES = [
  // [Tabelle, Fremdschlüssel-Spalten, die mitübersetzt werden]
  ['categories', []],
  ['locations', ['parent_id']],
  ['stores', []],
  ['products', ['category_id', 'default_location_id']],
  ['product_aliases', ['product_id']],
  ['stock_lots', ['product_id', 'location_id']],
  ['purchases', ['receipt_id']],
  ['purchase_items', ['purchase_id', 'product_id', 'location_id']],
  ['stock_movements', ['product_id', 'location_id', 'to_location_id', 'purchase_id']],
  ['shopping_lists', ['store_id']],
  ['shopping_items', ['list_id', 'product_id', 'category_id']],
];

export function exportJson(db, hid) {
  const h = db.prepare('SELECT id, name, settings, created_at FROM households WHERE id = ?').get(hid);
  const out = { format: 'vorratsheld-export', version: 1, exported_at: new Date().toISOString(), household: h, data: {} };
  for (const [t] of TABLES) out.data[t] = db.prepare(`SELECT * FROM ${t} WHERE household_id = ?`).all(hid);
  return out;
}

/** Ersetzt alle Daten des Haushalts durch den Export (IDs werden neu vergeben). */
export function importJson(db, hid, payload) {
  if (payload?.format !== 'vorratsheld-export' || !payload.data) throw bad('Die Datei ist kein gültiger Vorratsheld-Export.');
  const map = new Map();
  const mapId = (old) => {
    if (old === null || old === undefined) return old;
    if (!map.has(old)) map.set(old, newId());
    return map.get(old);
  };
  // Alte Daten entfernen (Reihenfolge wegen Fremdschlüsseln)
  for (const t of ['shopping_items', 'shopping_lists', 'stock_movements', 'purchase_items', 'purchases', 'stock_lots', 'product_aliases', 'products', 'stores']) {
    db.prepare(`DELETE FROM ${t} WHERE household_id = ?`).run(hid);
  }
  db.prepare("UPDATE receipts SET status = 'discarded' WHERE household_id = ? AND status = 'draft'").run(hid);
  db.prepare('UPDATE locations SET parent_id = NULL WHERE household_id = ?').run(hid);
  db.prepare('DELETE FROM locations WHERE household_id = ?').run(hid);
  db.prepare('DELETE FROM categories WHERE household_id = ?').run(hid);
  const counts = {};
  for (const [t, fks] of TABLES) {
    const rows = Array.isArray(payload.data[t]) ? payload.data[t] : [];
    const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    // Lagerorte: Eltern vor Kindern einfügen
    if (t === 'locations') {
      const ids = new Set(rows.map((r) => r.id));
      const ordered = [];
      const done = new Set();
      const visit = (r, depth = 0) => {
        if (done.has(r.id) || depth > 50) return;
        if (r.parent_id && ids.has(r.parent_id)) visit(rows.find((x) => x.id === r.parent_id), depth + 1);
        done.add(r.id); ordered.push(r);
      };
      rows.forEach((r) => visit(r));
      rows.splice(0, rows.length, ...ordered);
    }
    let n = 0;
    for (const r of rows) {
      const row = { ...r, household_id: hid };
      if ('id' in row) row.id = mapId(row.id);
      for (const fk of fks) if (row[fk]) row[fk] = mapId(row[fk]);
      if (t === 'purchases') row.receipt_id = null;
      if (t === 'products') row.name_norm = norm(row.name);
      const keys = Object.keys(row).filter((k) => cols.includes(k));
      db.prepare(`INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
      n++;
    }
    counts[t] = n;
  }
  if (payload.household?.settings) db.prepare('UPDATE households SET settings = ? WHERE id = ?').run(payload.household.settings, hid);
  if (!db.prepare('SELECT 1 FROM shopping_lists WHERE household_id = ?').get(hid)) {
    db.prepare('INSERT INTO shopping_lists (id, household_id, name) VALUES (?,?,?)').run(newId(), hid, 'Einkaufsliste');
  }
  return counts;
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const numDe = (n) => (n === null || n === undefined ? '' : String(n).replace('.', ','));

export const CSV_HEADER = ['Produkt', 'Kategorie', 'Marke', 'Barcode', 'Menge', 'Einheit', 'Lagerort', 'MHD', 'Mindestbestand', 'Verpackungsgröße', 'Verpackungseinheit', 'Letzter Preis'];

export function exportCsv(db, hid) {
  const products = db.prepare('SELECT * FROM products WHERE household_id = ? AND archived = 0 ORDER BY name_norm').all(hid);
  const cats = new Map(db.prepare('SELECT id, name FROM categories WHERE household_id = ?').all(hid).map((c) => [c.id, c.name]));
  const paths = locationPaths(db.prepare('SELECT * FROM locations WHERE household_id = ?').all(hid));
  const lots = db.prepare('SELECT * FROM stock_lots WHERE household_id = ? AND quantity > 0').all(hid);
  const lastPrice = db.prepare(`SELECT pi.unit_price FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
                                WHERE pi.product_id = ? AND pi.unit_price IS NOT NULL ORDER BY p.purchased_at DESC, p.created_at DESC LIMIT 1`);
  const rows = [CSV_HEADER];
  for (const p of products) {
    const pl = lots.filter((l) => l.product_id === p.id);
    const base = (l) => [p.name, cats.get(p.category_id) || '', p.brand || '', p.barcode || '', numDe(l ? l.quantity : 0), p.unit,
      l ? paths[l.location_id] : '', l?.best_before || '', numDe(p.min_stock), numDe(p.package_size), p.package_unit || '', numDe(lastPrice.get(p.id)?.unit_price)];
    if (!pl.length) rows.push(base(null));
    else for (const l of pl) rows.push(base(l));
  }
  return '\ufeff' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n';
}

export function parseCsv(text) {
  const s = String(text).replace(/^\ufeff/, '');
  const firstLine = s.split(/\r?\n/)[0] || '';
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

/** CSV-Import (Inventur): legt fehlende Produkte, Kategorien und Lagerorte an und setzt Bestände per Korrekturbuchung. */
export function importCsv(db, core, hid, uid, text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw bad('Die CSV-Datei enthält keine Daten.');
  const head = rows[0].map((h) => norm(h));
  const col = (name) => head.indexOf(norm(name));
  const iName = col('Produkt');
  if (iName < 0) throw bad('Spalte "Produkt" fehlt in der CSV-Datei.');
  const get = (r, name) => { const i = col(name); return i >= 0 ? String(r[i] ?? '').trim() : ''; };
  const num = (v) => (v === '' ? null : Number(v.replace(/\./g, '').replace(',', '.')));
  const cats = () => db.prepare('SELECT * FROM categories WHERE household_id = ?').all(hid);
  let created = 0, updated = 0, stockRows = 0;
  const errors = [];
  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    try {
      const name = r[iName]?.trim();
      if (!name) return;
      let catId = null;
      const catName = get(r, 'Kategorie');
      if (catName) {
        let c = cats().find((x) => norm(x.name) === norm(catName));
        if (!c) { const id = newId(); db.prepare('INSERT INTO categories (id, household_id, name, icon, sort_order) VALUES (?,?,?,?,?)').run(id, hid, catName.slice(0, 60), '🛒', 999); c = { id }; }
        catId = c.id;
      }
      const locId = ensureLocationPath(db, core, hid, get(r, 'Lagerort'));
      const unitRaw = get(r, 'Einheit');
      const unit = UNIT_KEYS.find((u) => norm(u) === norm(unitRaw)) || 'Stk';
      const barcode = get(r, 'Barcode') || null;
      let p = barcode ? db.prepare('SELECT * FROM products WHERE household_id = ? AND barcode = ? AND archived = 0').get(hid, barcode) : null;
      if (!p) p = db.prepare('SELECT * FROM products WHERE household_id = ? AND name_norm = ? AND archived = 0').get(hid, norm(name));
      const fields = { name, brand: get(r, 'Marke') || undefined, barcode: barcode || undefined, unit,
        min_stock: num(get(r, 'Mindestbestand')) ?? undefined, package_size: num(get(r, 'Verpackungsgröße')) ?? undefined,
        package_unit: get(r, 'Verpackungseinheit') || undefined, category_id: catId || undefined, default_location_id: locId || undefined };
      if (!p) { p = core.createProduct(hid, uid, fields); created++; } else { core.updateProduct(hid, p.id, fields); updated++; }
      const q = num(get(r, 'Menge'));
      if (q !== null && locId) { core.setQuantity(hid, uid, { product_id: p.id, location_id: locId, quantity: q, best_before: get(r, 'MHD') || null, note: 'CSV-Import' }); stockRows++; }
    } catch (e) {
      errors.push(`Zeile ${line}: ${e.message}`);
    }
  });
  return { created, updated, stock_rows: stockRows, errors };
}

function ensureLocationPath(db, core, hid, pathText) {
  if (!pathText) return null;
  const parts = pathText.split(/\s*(?:›|>|\/)\s*/).map((x) => x.trim()).filter(Boolean);
  let parent = null;
  for (const name of parts) {
    const ex = db.prepare(`SELECT * FROM locations WHERE household_id = ? AND IFNULL(parent_id, '') = IFNULL(?, '') AND lower(name) = lower(?)`).get(hid, parent, name);
    parent = ex ? ex.id : core.createLocation(hid, { name, parent_id: parent, kind: parent ? 'other' : 'room' }).id;
  }
  return parent;
}

export { stockSummary };
