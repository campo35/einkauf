// Gemeinsame Fachlogik für Server und App (reines JavaScript, keine Abhängigkeiten).
// Hier liegt die zentrale Regel, wie Einkaufsliste und Inventar miteinander abgeglichen werden.

/** Rundet auf 3 Nachkommastellen, damit sich Gleitkommafehler nicht aufsummieren. */
export const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
export const EPS = 0.0005;

/** Einheiten: Kürzel -> [Singular, Plural]. Mengen werden immer in der Einheit des Produkts geführt. */
export const UNITS = {
  Stk: ['Stück', 'Stück'],
  Pck: ['Packung', 'Packungen'],
  Fl: ['Flasche', 'Flaschen'],
  Dose: ['Dose', 'Dosen'],
  Glas: ['Glas', 'Gläser'],
  Becher: ['Becher', 'Becher'],
  Beutel: ['Beutel', 'Beutel'],
  Tüte: ['Tüte', 'Tüten'],
  Kiste: ['Kiste', 'Kisten'],
  Rolle: ['Rolle', 'Rollen'],
  Tube: ['Tube', 'Tuben'],
  Bund: ['Bund', 'Bund'],
  Tafel: ['Tafel', 'Tafeln'],
  kg: ['kg', 'kg'],
  g: ['g', 'g'],
  l: ['l', 'l'],
  ml: ['ml', 'ml'],
};
export const UNIT_KEYS = Object.keys(UNITS);
/** Einheiten für die Verpackungsgröße (Inhalt), z. B. 500 g, 1,5 l */
export const CONTENT_UNITS = ['g', 'kg', 'ml', 'l', 'Stk'];

export function unitLabel(unit, qty) {
  const u = UNITS[unit];
  if (!u) return unit || '';
  return Math.abs(qty - 1) < EPS ? u[0] : u[1];
}

export function fmtNum(n) {
  return r3(n).toLocaleString('de-DE', { maximumFractionDigits: 3 });
}

export function fmtQty(qty, unit) {
  return `${fmtNum(qty)} ${unitLabel(unit, qty)}`.trim();
}

/** Normalisiert Text für Vergleiche: klein, Umlaute ausgeschrieben, nur Buchstaben/Ziffern/Leerzeichen. */
export function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function bigrams(s) {
  const t = ` ${s} `;
  const m = new Map();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}

/** Ähnlichkeit zweier Bezeichnungen (0..1), Dice-Koeffizient über Zeichenpaare, mit Bonus für enthaltene Wörter. */
export function similarity(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const A = bigrams(x), B = bigrams(y);
  let inter = 0, total = 0;
  for (const [g, c] of A) { inter += Math.min(c, B.get(g) || 0); total += c; }
  for (const c of B.values()) total += c;
  let score = (2 * inter) / total;
  // "milch" in "h milch 1 5" -> Wortbonus
  const wx = new Set(x.split(' ')), wy = y.split(' ');
  const shared = wy.filter((w) => w.length > 2 && wx.has(w)).length;
  if (shared) score = Math.max(score, Math.min(0.95, 0.55 + 0.2 * shared));
  return Math.round(score * 1000) / 1000;
}

/** Erkennt Mengenangaben in Schnelleingaben: "6 Wasser", "2x Milch", "Milch 2", "500 g Mehl". */
export function parseQuickAdd(input) {
  let s = String(input || '').trim().replace(/\s+/g, ' ');
  let quantity = null, unit = null;
  const unitRe = UNIT_KEYS.map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  let m = s.match(new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(?:x|×)?\\s*(${unitRe}|stück|packung(?:en)?|flasche(?:n)?|dose(?:n)?)?\\.?\\s+(.+)$`, 'i'));
  if (m) {
    quantity = parseFloat(m[1].replace(',', '.'));
    unit = m[2] ? unitFromWord(m[2]) : null;
    s = m[3];
  } else if ((m = s.match(/^(.+?)\s+(?:x\s*)?(\d+(?:[.,]\d+)?)\s*(?:x)?$/i))) {
    quantity = parseFloat(m[2].replace(',', '.'));
    s = m[1];
  }
  return { name: s.trim(), quantity: quantity && quantity > 0 ? quantity : null, unit };
}

function unitFromWord(w) {
  const x = w.toLowerCase();
  if (x.startsWith('stück')) return 'Stk';
  if (x.startsWith('packung')) return 'Pck';
  if (x.startsWith('flasche')) return 'Fl';
  if (x.startsWith('dose')) return 'Dose';
  return UNIT_KEYS.find((u) => u.toLowerCase() === x) || null;
}

/** Baut aus der flachen Lagerortliste Pfade wie "Garage › Regal 1 › Schublade B". */
export function locationPaths(locations) {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const cache = new Map();
  const path = (id, seen = new Set()) => {
    if (cache.has(id)) return cache.get(id);
    const l = byId.get(id);
    if (!l) return '';
    if (seen.has(id)) return l.name; // Schutz gegen fehlerhafte Zyklen
    seen.add(id);
    const p = l.parent_id && byId.has(l.parent_id) ? `${path(l.parent_id, seen)} › ${l.name}` : l.name;
    cache.set(id, p);
    return p;
  };
  const out = {};
  for (const l of locations) out[l.id] = path(l.id);
  return out;
}

/** Alle Nachfahren eines Lagerorts (inklusive ihm selbst). */
export function locationSubtree(locations, rootId) {
  const kids = new Map();
  for (const l of locations) {
    if (!kids.has(l.parent_id)) kids.set(l.parent_id, []);
    kids.get(l.parent_id).push(l.id);
  }
  const out = new Set();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    for (const k of kids.get(id) || []) stack.push(k);
  }
  return out;
}

/** Bestand je Produkt: { total, byLocation: [{location_id, quantity, best_before_min}] , nextExpiry } */
export function stockSummary(lots) {
  const out = new Map();
  for (const lot of lots) {
    if (lot.quantity <= EPS) continue;
    let s = out.get(lot.product_id);
    if (!s) { s = { total: 0, byLocation: new Map(), nextExpiry: null }; out.set(lot.product_id, s); }
    s.total = r3(s.total + lot.quantity);
    const loc = s.byLocation.get(lot.location_id) || { location_id: lot.location_id, quantity: 0, best_before: null };
    loc.quantity = r3(loc.quantity + lot.quantity);
    if (lot.best_before && (!loc.best_before || lot.best_before < loc.best_before)) loc.best_before = lot.best_before;
    s.byLocation.set(lot.location_id, loc);
    if (lot.best_before && (!s.nextExpiry || lot.best_before < s.nextExpiry)) s.nextExpiry = lot.best_before;
  }
  for (const s of out.values()) s.byLocation = [...s.byLocation.values()].sort((a, b) => b.quantity - a.quantity);
  return out;
}

/** "im Kühlschrank 1", "in der Schublade B", "in der Garage" */
export function inPhrase(name) {
  const n = String(name || '').trim();
  const first = n.split(/\s+/)[0].toLowerCase();
  const fem = /(lade|kammer|truhe|kiste|box|garage|küche|kueche|tür|tuer|ablage|dose|tasche|wand|ecke|hütte|abstellkammer)$/;
  return `${fem.test(first) ? 'in der' : 'im'} ${n}`;
}

/**
 * Kernfunktion: Inventarprüfung eines Einkaufslisten-Eintrags.
 * item.quantity ist die benötigte Menge. Ergebnis enthält Status, vorhandene Menge, Fehlmenge,
 * vorgeschlagene Kaufmenge und einen fertigen Hinweistext.
 */
export function checkShoppingItem(item, product, summary, paths) {
  const needed = r3(item.quantity > 0 ? item.quantity : 1);
  const unit = product?.unit || item.unit || 'Stk';
  if (!product) {
    return {
      status: 'missing', linked: false, available: 0, needed, missing: needed, buy: needed, unit, locations: [],
      message: 'Nicht vorhanden – bitte einkaufen.',
      detail: 'Noch nicht im Inventar. Beim Einkauf wird das Produkt angelegt.',
    };
  }
  const available = r3(summary?.total || 0);
  const locations = (summary?.byLocation || []).map((l) => ({ ...l, path: paths[l.location_id] || '?' }));
  if (available <= EPS) {
    return { status: 'missing', linked: true, available: 0, needed, missing: needed, buy: needed, unit, locations,
      message: 'Nicht vorhanden – bitte einkaufen.', detail: '' };
  }
  if (available + EPS >= needed) {
    const single = locations.length === 1;
    return {
      status: 'available', linked: true, available, needed, missing: 0, buy: item.force_buy ? needed : 0, unit, locations,
      message: `Bereits vorhanden – ${fmtQty(available, unit)} ${single ? inPhrase(locations[0].path.split(' › ').pop()) : `an ${locations.length} Lagerorten`}.`,
      detail: single ? `Lagerort: ${locations[0].path}` : `Lagerorte: ${locations.map((l) => `${l.path} (${fmtNum(l.quantity)})`).join(', ')}`,
    };
  }
  const missing = r3(needed - available);
  return {
    status: 'partial', linked: true, available, needed, missing, buy: item.force_buy ? needed : missing, unit, locations,
    message: `Teilweise vorhanden – ${fmtNum(available)} von ${fmtQty(needed, unit)}. Es fehlen noch ${fmtQty(missing, unit)}.`,
    detail: `Lagerort${locations.length > 1 ? 'e' : ''}: ${locations.map((l) => `${l.path} (${fmtNum(l.quantity)})`).join(', ')}`,
  };
}

/** Produkte unter Mindestbestand (Nachkaufempfehlungen). */
export function lowStock(products, summaries, openItemsByProduct, today = new Date().toISOString().slice(0, 10)) {
  const out = [];
  for (const p of products) {
    if (p.archived || !(p.min_stock > 0)) continue;
    const total = summaries.get(p.id)?.total || 0;
    if (total + EPS >= p.min_stock) continue;
    if (p.snoozed_until && p.snoozed_until > today) continue;
    out.push({ product_id: p.id, total, min_stock: p.min_stock, suggested: r3(p.min_stock - total), on_list: openItemsByProduct.has(p.id) });
  }
  return out;
}

/** Ablaufstatus eines MHD gegenüber heute. */
export function expiryState(date, today = new Date().toISOString().slice(0, 10), soonDays = 3) {
  if (!date) return null;
  if (date < today) return 'expired';
  const d = (Date.parse(date) - Date.parse(today)) / 86400000;
  return d <= soonDays ? 'soon' : 'ok';
}

/** Prüft EAN-8/EAN-13/UPC-A/GTIN-14 Prüfziffern. Andere Codes werden als gültig angesehen. */
export function validGtin(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return true;
  const digits = code.split('').map(Number);
  const check = digits.pop();
  let sum = 0;
  digits.reverse().forEach((d, i) => { sum += d * (i % 2 === 0 ? 3 : 1); });
  return (10 - (sum % 10)) % 10 === check;
}

export const LOCATION_KINDS = {
  room: { label: 'Raum', icon: '🏠' },
  fridge: { label: 'Kühlschrank', icon: '🧊' },
  freezer: { label: 'Gefrierschrank', icon: '❄️' },
  cabinet: { label: 'Schrank', icon: '🗄️' },
  shelf: { label: 'Regal', icon: '🧱' },
  drawer: { label: 'Schublade', icon: '🗃️' },
  compartment: { label: 'Fach', icon: '▫️' },
  box: { label: 'Kiste/Box', icon: '📦' },
  other: { label: 'Sonstiges', icon: '📍' },
};

export const MOVEMENT_TYPES = {
  purchase: 'Einkauf',
  consume: 'Verbrauch',
  remove: 'Entnahme',
  correction: 'Korrektur',
  move: 'Verschoben',
  discard: 'Entsorgt',
};
