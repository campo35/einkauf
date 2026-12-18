// Barcode-Nachschlagen in offenen Produktdatenbanken (Open Food Facts, Open Beauty Facts, Open Products Facts).
// Es wird ausschließlich die Barcode-Nummer übertragen. Ergebnisse werden 24 h zwischengespeichert.
import { guessCategoryName } from '../../shared/categories.js';

const SOURCES = [
  ['Open Food Facts', 'https://world.openfoodfacts.org'],
  ['Open Beauty Facts', 'https://world.openbeautyfacts.org'],
  ['Open Products Facts', 'https://world.openproductsfacts.org'],
];
const FIELDS = 'product_name,product_name_de,generic_name_de,brands,quantity,product_quantity,product_quantity_unit,image_front_small_url,image_front_url,categories_tags';
const cache = new Map();
const TTL = 24 * 3600 * 1000;

const CAT_MAP = [
  [/condiments|sauces|spices|salts/, 'Gewürze & Saucen'],
  [/waters|beverages|drinks|juices|sodas|coffees|teas|beers|wines/, 'Getränke'],
  [/dairies|milks|cheeses|yogurts|butters|creams/, 'Milch & Käse'],
  [/meats|fishes|seafood|sausages|hams/, 'Fleisch & Fisch'],
  [/frozen/, 'Tiefkühl'],
  [/breads|pastries|biscuits-and-cakes|viennoiseries/, 'Brot & Backwaren'],
  [/breakfast-cereals|spreads|jams|honeys/, 'Frühstück'],
  [/chocolates|candies|snacks|confectioneries|chips|biscuits/, 'Süßes & Snacks'],
  [/fruits|vegetables|fresh/, 'Obst & Gemüse'],
  [/pastas|rices|flours|cereals-and-potatoes|legumes|oils|sugars/, 'Grundnahrungsmittel'],
  [/canned|meals|soups/, 'Konserven & Fertiges'],
  [/baby/, 'Baby & Kind'],
  [/pet-food|cat-food|dog-food/, 'Tierbedarf'],
];

export function parsePackage(quantityText, pq, pqu) {
  if (pq && pqu) {
    const u = String(pqu).toLowerCase();
    if (['g', 'kg', 'ml', 'l'].includes(u)) return { size: Number(pq), unit: u };
    if (u === 'cl') return { size: Number(pq) * 10, unit: 'ml' };
  }
  const m = String(quantityText || '').toLowerCase().replace(',', '.').match(/(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l)\b/);
  if (!m) return null;
  let size = Number(m[2]) * (m[1] ? Number(m[1]) : 1), u = m[3];
  if (u === 'cl') { size *= 10; u = 'ml'; }
  return { size: Math.round(size * 1000) / 1000, unit: u };
}

function suggestUnit(pkg, category) {
  if (category === 'Getränke' && pkg && ['ml', 'l'].includes(pkg.unit)) return 'Fl';
  if (pkg && ['g', 'kg'].includes(pkg.unit)) return 'Pck';
  return 'Stk';
}

export async function lookupBarcode(code, { fetchImpl = fetch, enabled = true } = {}) {
  if (!enabled || !/^\d{6,14}$/.test(code)) return null;
  const c = cache.get(code);
  if (c && Date.now() - c.at < TTL) return c.value;
  let value = null, failed = false;
  for (const [source, base] of SOURCES) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      const r = await fetchImpl(`${base}/api/v2/product/${code}.json?fields=${FIELDS}`, {
        headers: { 'User-Agent': 'Vorratsheld/1.0 (self-hosted household app)' }, signal: ctrl.signal,
      });
      clearTimeout(t);
      if (!r.ok) continue;
      const j = await r.json();
      if (j.status !== 1 || !j.product) continue;
      const p = j.product;
      const name = (p.product_name_de || p.product_name || p.generic_name_de || '').trim();
      if (!name) continue;
      const tags = (p.categories_tags || []).join(' ');
      const category = CAT_MAP.find(([re]) => re.test(tags))?.[1] || guessCategoryName(name);
      const pkg = parsePackage(p.quantity, p.product_quantity, p.product_quantity_unit);
      value = {
        source, barcode: code, name: name.slice(0, 120), brand: (p.brands || '').split(',')[0].trim().slice(0, 80) || null,
        quantity_text: p.quantity || null, package_size: pkg?.size ?? null, package_unit: pkg?.unit ?? null,
        image_url: p.image_front_url || p.image_front_small_url || null, category_name: category, unit: suggestUnit(pkg, category),
      };
      break;
    } catch {
      failed = true; // Netzfehler/Timeout: nächste Quelle versuchen
    }
  }
  if (value || !failed) cache.set(code, { at: Date.now(), value });
  return value;
}
