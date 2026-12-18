// Kern der Anwendung: Inventar-Buchungen, Produkte, Lagerorte, Einkaufslisten und Einkäufe.
// Jede Funktion arbeitet innerhalb einer Datenbanktransaktion (siehe routes), sodass
// Einkauf, Inventar, Lagerort und Einkaufsliste immer gemeinsam und konsistent geändert werden.
import { newId, now, today } from '../db.js';
import { bad, notFound, conflict } from '../errors.js';
import { r3, EPS, norm, similarity, locationSubtree, stockSummary, UNIT_KEYS, fmtQty, LOCATION_KINDS } from '../../shared/logic.js';
import { DEFAULT_CATEGORIES, guessCategoryName } from '../../shared/categories.js';

const MAX_QTY = 1e6;

export function qty(v, field = 'Menge', { allowZero = false } = {}) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n <= 0) || n > MAX_QTY) throw bad(`${field} ist ungültig.`);
  return r3(n);
}
const str = (v, max = 200) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);
const date = (v) => {
  if (!v) return null;
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw bad('Datum ist ungültig (JJJJ-MM-TT).');
  return s;
};
const price = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < -100000 || n > 100000) throw bad('Preis ist ungültig.');
  return Math.round(n * 100) / 100;
};
const unit = (v, d = 'Stk') => {
  if (!v) return d;
  if (!UNIT_KEYS.includes(v)) throw bad(`Unbekannte Einheit "${v}".`);
  return v;
};

export function createCore(db) {
  const st = (sql) => db.prepare(sql);
  const S = {
    product: st('SELECT * FROM products WHERE id = ? AND household_id = ?'),
    location: st('SELECT * FROM locations WHERE id = ? AND household_id = ?'),
    locations: st('SELECT * FROM locations WHERE household_id = ? ORDER BY sort_order, name'),
    lotsOfProduct: st(`SELECT * FROM stock_lots WHERE product_id = ? AND quantity > 0
                       ORDER BY CASE WHEN best_before IS NULL THEN 1 ELSE 0 END, best_before, updated_at`),
    lotExact: st(`SELECT * FROM stock_lots WHERE product_id = ? AND location_id = ? AND IFNULL(best_before,'') = IFNULL(?, '')`),
    lotById: st('SELECT * FROM stock_lots WHERE id = ? AND household_id = ?'),
    lotInsert: st('INSERT INTO stock_lots (id, household_id, product_id, location_id, quantity, best_before, updated_at) VALUES (?,?,?,?,?,?,?)'),
    lotUpdate: st('UPDATE stock_lots SET quantity = ?, updated_at = ? WHERE id = ?'),
    lotDelete: st('DELETE FROM stock_lots WHERE id = ?'),
    movement: st(`INSERT INTO stock_movements (id, household_id, product_id, type, location_id, to_location_id, quantity, best_before, unit_price, purchase_id, user_id, note, created_at)
                  VALUES (@id, @household_id, @product_id, @type, @location_id, @to_location_id, @quantity, @best_before, @unit_price, @purchase_id, @user_id, @note, @created_at)`),
    total: st('SELECT IFNULL(SUM(quantity), 0) AS t FROM stock_lots WHERE product_id = ?'),
    household: st('SELECT * FROM households WHERE id = ?'),
    openItemsOfProduct: st('SELECT * FROM shopping_items WHERE product_id = ? AND checked = 0'),
    firstList: st('SELECT * FROM shopping_lists WHERE household_id = ? ORDER BY sort_order, created_at LIMIT 1'),
    categoryByName: st('SELECT * FROM categories WHERE household_id = ? AND name = ?'),
    category: st('SELECT * FROM categories WHERE id = ? AND household_id = ?'),
  };

  const householdSettings = (hid) => {
    const h = S.household.get(hid);
    try { return JSON.parse(h?.settings || '{}'); } catch { return {}; }
  };

  /* ---------------- Grundobjekte ---------------- */
  function getProduct(hid, id) {
    const p = id && S.product.get(id, hid);
    if (!p) throw notFound('Produkt nicht gefunden.');
    return p;
  }
  function getLocation(hid, id) {
    const l = id && S.location.get(id, hid);
    if (!l) throw notFound('Lagerort nicht gefunden.');
    return l;
  }
  function checkCategory(hid, id) {
    if (!id) return null;
    if (!S.category.get(id, hid)) throw bad('Kategorie nicht gefunden.');
    return id;
  }
  function categoryIdByGuess(hid, name) {
    const c = guessCategoryName(name);
    return c ? S.categoryByName.get(hid, c)?.id || null : null;
  }

  /* ---------------- Haushalt anlegen ---------------- */
  function seedHousehold(hid) {
    const ins = st('INSERT INTO categories (id, household_id, name, icon, sort_order) VALUES (?,?,?,?,?)');
    DEFAULT_CATEGORIES.forEach(([n, i], idx) => ins.run(newId(), hid, n, i, idx));
    const kitchen = createLocation(hid, { name: 'Küche', kind: 'room' });
    createLocation(hid, { name: 'Kühlschrank', kind: 'fridge', parent_id: kitchen.id });
    createLocation(hid, { name: 'Gefrierschrank', kind: 'freezer', parent_id: kitchen.id });
    createLocation(hid, { name: 'Vorratsschrank', kind: 'cabinet', parent_id: kitchen.id });
    st('INSERT INTO shopping_lists (id, household_id, name) VALUES (?,?,?)').run(newId(), hid, 'Einkaufsliste');
  }

  /* ---------------- Lagerorte ---------------- */
  function createLocation(hid, b) {
    const name = str(b.name, 80);
    if (!name) throw bad('Bitte einen Namen für den Lagerort angeben.');
    const kind = LOCATION_KINDS[b.kind] ? b.kind : 'other';
    if (b.parent_id) getLocation(hid, b.parent_id);
    const id = newId();
    const max = st(`SELECT IFNULL(MAX(sort_order), -1) AS m FROM locations WHERE household_id = ? AND IFNULL(parent_id,'') = IFNULL(?, '')`).get(hid, b.parent_id || null).m;
    st('INSERT INTO locations (id, household_id, parent_id, name, kind, sort_order) VALUES (?,?,?,?,?,?)')
      .run(id, hid, b.parent_id || null, name, kind, max + 1);
    return S.location.get(id, hid);
  }

  function updateLocation(hid, id, b) {
    const l = getLocation(hid, id);
    const name = b.name !== undefined ? str(b.name, 80) : l.name;
    if (!name) throw bad('Bitte einen Namen für den Lagerort angeben.');
    const kind = b.kind !== undefined ? (LOCATION_KINDS[b.kind] ? b.kind : 'other') : l.kind;
    let parent = b.parent_id !== undefined ? b.parent_id || null : l.parent_id;
    if (parent) {
      getLocation(hid, parent);
      const sub = locationSubtree(S.locations.all(hid), id);
      if (sub.has(parent)) throw bad('Ein Lagerort kann nicht in sich selbst oder einen seiner Unterorte verschoben werden.');
    }
    const sort = b.sort_order !== undefined ? Number(b.sort_order) || 0 : l.sort_order;
    st('UPDATE locations SET name = ?, kind = ?, parent_id = ?, sort_order = ? WHERE id = ?').run(name, kind, parent, sort, id);
    return S.location.get(id, hid);
  }

  /** Löscht einen Lagerort samt Unterorten. Bestand muss vorher woanders hin (moveTo) – sonst Fehler. */
  function deleteLocation(hid, uid, id, moveTo) {
    getLocation(hid, id);
    const all = S.locations.all(hid);
    const sub = locationSubtree(all, id);
    const ids = [...sub];
    const ph = ids.map(() => '?').join(',');
    const lots = st(`SELECT * FROM stock_lots WHERE location_id IN (${ph}) AND quantity > 0`).all(...ids);
    if (lots.length) {
      if (!moveTo) {
        throw conflict('Dieser Lagerort enthält noch Produkte. Bitte einen Ziel-Lagerort für den Bestand wählen.', { count: lots.length });
      }
      if (sub.has(moveTo)) throw bad('Der Ziel-Lagerort wird mitgelöscht. Bitte einen anderen wählen.');
      getLocation(hid, moveTo);
      for (const lot of lots) {
        move(hid, uid, { lot_id: lot.id, to_location_id: moveTo, quantity: lot.quantity, note: 'Lagerort gelöscht' });
      }
    }
    st(`DELETE FROM stock_lots WHERE location_id IN (${ph})`).run(...ids);
    st(`UPDATE products SET default_location_id = NULL WHERE default_location_id IN (${ph})`).run(...ids);
    // Kinder zuerst löschen (Fremdschlüssel)
    const depth = (lid) => { let d = 0, cur = all.find((x) => x.id === lid); while (cur?.parent_id) { d++; cur = all.find((x) => x.id === cur.parent_id); } return d; };
    for (const lid of ids.sort((a, b) => depth(b) - depth(a))) st('DELETE FROM locations WHERE id = ?').run(lid);
    return { deleted: ids.length, moved: lots.length };
  }

  /* ---------------- Produkte ---------------- */
  function productFields(hid, b, existing = {}) {
    const name = b.name !== undefined ? str(b.name, 120) : existing.name;
    if (!name) throw bad('Bitte einen Produktnamen angeben.');
    let barcode = b.barcode !== undefined ? str(b.barcode, 64) : existing.barcode ?? null;
    if (barcode) barcode = barcode.replace(/\s+/g, '');
    const pkgSize = b.package_size !== undefined ? (b.package_size === null || b.package_size === '' ? null : qty(b.package_size, 'Verpackungsgröße')) : existing.package_size ?? null;
    const pkgUnit = b.package_unit !== undefined ? str(b.package_unit, 10) : existing.package_unit ?? null;
    const minStock = b.min_stock !== undefined ? qty(b.min_stock || 0, 'Mindestbestand', { allowZero: true }) : existing.min_stock ?? 0;
    const defLoc = b.default_location_id !== undefined ? b.default_location_id || null : existing.default_location_id ?? null;
    if (defLoc) getLocation(hid, defLoc);
    const cat = b.category_id !== undefined ? checkCategory(hid, b.category_id) : existing.category_id ?? categoryIdByGuess(hid, name);
    let image = b.image_url !== undefined ? str(b.image_url, 500) : existing.image_url ?? null;
    if (image && !/^https:\/\//.test(image)) image = null;
    return {
      name, name_norm: norm(name), barcode, package_size: pkgSize, package_unit: pkgUnit, min_stock: minStock,
      default_location_id: defLoc, category_id: cat,
      brand: b.brand !== undefined ? str(b.brand, 80) : existing.brand ?? null,
      unit: b.unit !== undefined ? unit(b.unit) : existing.unit || 'Stk',
      notes: b.notes !== undefined ? str(b.notes, 1000) : existing.notes ?? null,
      image_url: image,
    };
  }

  function assertBarcodeFree(hid, barcode, exceptId) {
    if (!barcode) return;
    const other = st('SELECT id, name FROM products WHERE household_id = ? AND barcode = ? AND archived = 0 AND id != ?').get(hid, barcode, exceptId || '');
    if (other) throw conflict(`Der Barcode ist bereits dem Produkt "${other.name}" zugeordnet.`, { product_id: other.id });
  }

  function createProduct(hid, uid, b) {
    const f = productFields(hid, b);
    assertBarcodeFree(hid, f.barcode);
    const id = newId();
    st(`INSERT INTO products (id, household_id, name, name_norm, category_id, brand, barcode, package_size, package_unit, unit, min_stock, default_location_id, image_url, notes)
        VALUES (@id, @hid, @name, @name_norm, @category_id, @brand, @barcode, @package_size, @package_unit, @unit, @min_stock, @default_location_id, @image_url, @notes)`)
      .run({ id, hid, ...f });
    // Optional direkt mit Anfangsbestand (manuelle Erfassung)
    if (b.quantity !== undefined && b.quantity !== null && b.quantity !== '' && Number(b.quantity) > 0) {
      const loc = b.location_id || f.default_location_id;
      if (!loc) throw bad('Bitte einen Lagerort für den Bestand wählen.');
      if (!f.default_location_id) st('UPDATE products SET default_location_id = ? WHERE id = ?').run(loc, id);
      if (b.initial_type === 'correction') add(hid, uid, { product_id: id, location_id: loc, quantity: b.quantity, best_before: b.best_before, type: 'correction', note: 'Anfangsbestand' });
      // Als Einkauf buchen, damit Preis, Einkaufsdatum und Historie vollständig sind
      else bookPurchase(hid, uid, { source: 'manual', store_name: b.store_name, items: [{ product_id: id, quantity: b.quantity, location_id: loc, best_before: b.best_before, unit_price: b.unit_price }] });
    }
    linkOpenItems(hid, id);
    return S.product.get(id, hid);
  }

  function updateProduct(hid, id, b) {
    const p = getProduct(hid, id);
    const f = productFields(hid, b, p);
    assertBarcodeFree(hid, f.barcode, id);
    if (b.snoozed_until !== undefined) f.snoozed_until = b.snoozed_until ? date(b.snoozed_until) : null;
    else f.snoozed_until = p.snoozed_until;
    st(`UPDATE products SET name=@name, name_norm=@name_norm, category_id=@category_id, brand=@brand, barcode=@barcode, package_size=@package_size,
        package_unit=@package_unit, unit=@unit, min_stock=@min_stock, default_location_id=@default_location_id, image_url=@image_url, notes=@notes,
        snoozed_until=@snoozed_until, updated_at=@now WHERE id=@id`).run({ ...f, id, now: now() });
    if (f.unit !== p.unit) st('UPDATE shopping_items SET unit = ? WHERE product_id = ?').run(f.unit, id);
    lowStockCheck(hid, id);
    return S.product.get(id, hid);
  }

  /** Löschen: Produkte mit Historie werden archiviert (Einkaufshistorie bleibt erhalten). */
  function deleteProduct(hid, uid, id) {
    getProduct(hid, id);
    const lots = S.lotsOfProduct.all(id);
    for (const lot of lots) remove(hid, uid, { product_id: id, lot_id: lot.id, quantity: lot.quantity, type: 'correction', note: 'Produkt gelöscht' });
    st('DELETE FROM shopping_items WHERE product_id = ? AND checked = 0').run(id);
    const hasHistory = st('SELECT 1 FROM purchase_items WHERE product_id = ? LIMIT 1').get(id);
    if (hasHistory) {
      st('UPDATE products SET archived = 1, barcode = NULL, min_stock = 0, updated_at = ? WHERE id = ?').run(now(), id);
      return { archived: true };
    }
    st('DELETE FROM products WHERE id = ?').run(id);
    return { deleted: true };
  }

  /** Sucht ein vorhandenes Produkt zu einem Namen (exakt, Alias oder sehr ähnlich). */
  function findProductByName(hid, name, { fuzzy = true } = {}) {
    const n = norm(name);
    if (!n) return null;
    const exact = st('SELECT * FROM products WHERE household_id = ? AND name_norm = ? AND archived = 0').get(hid, n);
    if (exact) return exact;
    const alias = st('SELECT p.* FROM product_aliases a JOIN products p ON p.id = a.product_id WHERE a.household_id = ? AND a.alias_norm = ? AND p.archived = 0').get(hid, n);
    if (alias) return alias;
    if (!fuzzy) return null;
    let best = null, score = 0;
    for (const p of st('SELECT * FROM products WHERE household_id = ? AND archived = 0').all(hid)) {
      const s = similarity(n, p.name_norm);
      if (s > score) { score = s; best = p; }
    }
    return score >= 0.9 ? best : null;
  }

  function rememberAlias(hid, raw, productId) {
    const a = norm(raw);
    if (!a || a.length < 2) return;
    st('INSERT INTO product_aliases (household_id, alias_norm, product_id) VALUES (?,?,?) ON CONFLICT(household_id, alias_norm) DO UPDATE SET product_id = excluded.product_id')
      .run(hid, a, productId);
  }

  /** Verknüpft offene, freie Listeneinträge mit einem neu angelegten Produkt gleichen Namens. */
  function linkOpenItems(hid, productId) {
    const p = S.product.get(productId, hid);
    for (const it of st('SELECT * FROM shopping_items WHERE household_id = ? AND product_id IS NULL').all(hid)) {
      if (norm(it.name) === p.name_norm) st('UPDATE shopping_items SET product_id = ?, unit = ? WHERE id = ?').run(productId, p.unit, it.id);
    }
  }

  /* ---------------- Bestandsbuchungen ---------------- */
  function logMovement(m) {
    S.movement.run({
      id: newId(), to_location_id: null, best_before: null, unit_price: null, purchase_id: null, note: null, created_at: now(), ...m,
    });
  }

  function putIntoLot(hid, productId, locationId, quantity, bestBefore) {
    const lot = S.lotExact.get(productId, locationId, bestBefore);
    if (lot) S.lotUpdate.run(r3(lot.quantity + quantity), now(), lot.id);
    else S.lotInsert.run(newId(), hid, productId, locationId, r3(quantity), bestBefore, now());
  }

  /** Zugang: Einkauf oder positive Korrektur */
  function add(hid, uid, b) {
    const p = getProduct(hid, b.product_id);
    if (p.archived) throw bad('Dieses Produkt ist archiviert.');
    const loc = getLocation(hid, b.location_id || p.default_location_id);
    const q = qty(b.quantity);
    const bb = date(b.best_before);
    const type = ['purchase', 'correction'].includes(b.type) ? b.type : 'purchase';
    putIntoLot(hid, p.id, loc.id, q, bb);
    logMovement({ household_id: hid, product_id: p.id, type, location_id: loc.id, quantity: q, best_before: bb,
      unit_price: price(b.unit_price), purchase_id: b.purchase_id || null, user_id: uid, note: str(b.note, 300) });
    if (!p.default_location_id) st('UPDATE products SET default_location_id = ? WHERE id = ?').run(loc.id, p.id);
    lowStockCheck(hid, p.id);
    return { total: S.total.get(p.id).t };
  }

  /** Wählt die Chargen, aus denen entnommen wird (zuerst ablaufende zuerst: FEFO). */
  function pickLots(hid, p, b) {
    const lots = S.lotsOfProduct.all(p.id);
    if (b.lot_id) {
      const lot = S.lotById.get(b.lot_id, hid);
      if (!lot || lot.product_id !== p.id) throw notFound('Bestandsposten nicht gefunden.');
      return [lot];
    }
    if (b.location_id) {
      getLocation(hid, b.location_id);
      return lots.filter((l) => l.location_id === b.location_id);
    }
    const locs = new Set(lots.map((l) => l.location_id));
    if (locs.size > 1) throw bad('Das Produkt liegt an mehreren Lagerorten. Bitte den Lagerort wählen, aus dem entnommen wird.', { needs_location: true });
    return lots;
  }

  /** Abgang: Verbrauch, Entnahme, Entsorgung oder negative Korrektur. Negativer Bestand ist ausgeschlossen. */
  function remove(hid, uid, b) {
    const p = getProduct(hid, b.product_id);
    let q = qty(b.quantity);
    // Umrechnung "500 g" bei Produkten, die in Packungen geführt werden (Verpackungsgröße 1 kg)
    if (b.input_unit && b.input_unit !== p.unit) {
      if (!(p.package_size > 0) || b.input_unit !== p.package_unit) throw bad('Diese Einheit kann für das Produkt nicht umgerechnet werden.');
      q = r3(q / p.package_size);
    }
    const type = ['consume', 'remove', 'discard', 'correction'].includes(b.type) ? b.type : 'consume';
    const lots = pickLots(hid, p, b);
    const available = r3(lots.reduce((s, l) => s + l.quantity, 0));
    if (q > available + EPS) {
      throw conflict(available > 0
        ? `Nicht genug Bestand: Es sind nur ${fmtQty(available, p.unit)} vorhanden.`
        : 'Hier ist kein Bestand vorhanden.', { available });
    }
    let rest = q;
    for (const lot of lots) {
      if (rest <= EPS) break;
      const take = r3(Math.min(rest, lot.quantity));
      const left = r3(lot.quantity - take);
      if (left <= EPS) S.lotDelete.run(lot.id); else S.lotUpdate.run(left, now(), lot.id);
      logMovement({ household_id: hid, product_id: p.id, type, location_id: lot.location_id, quantity: -take, best_before: lot.best_before,
        user_id: uid, note: str(b.note, 300) });
      rest = r3(rest - take);
    }
    lowStockCheck(hid, p.id);
    return { total: S.total.get(p.id).t, removed: q };
  }

  /** Umlagern zwischen Lagerorten (MHD bleibt erhalten). */
  function move(hid, uid, b) {
    let lots, p;
    if (b.lot_id) {
      const lot = S.lotById.get(b.lot_id, hid);
      if (!lot) throw notFound('Bestandsposten nicht gefunden.');
      p = getProduct(hid, lot.product_id);
      lots = [lot];
    } else {
      p = getProduct(hid, b.product_id);
      if (!b.from_location_id) throw bad('Bitte den Quell-Lagerort wählen.');
      lots = pickLots(hid, p, { location_id: b.from_location_id });
    }
    const to = getLocation(hid, b.to_location_id);
    const q = qty(b.quantity);
    const available = r3(lots.reduce((s, l) => s + l.quantity, 0));
    if (q > available + EPS) throw conflict(`Nicht genug Bestand am Quell-Lagerort: nur ${fmtQty(available, p.unit)}.`, { available });
    let rest = q;
    for (const lot of lots) {
      if (rest <= EPS) break;
      if (lot.location_id === to.id) continue;
      const take = r3(Math.min(rest, lot.quantity));
      const left = r3(lot.quantity - take);
      if (left <= EPS) S.lotDelete.run(lot.id); else S.lotUpdate.run(left, now(), lot.id);
      putIntoLot(hid, p.id, to.id, take, lot.best_before);
      logMovement({ household_id: hid, product_id: p.id, type: 'move', location_id: lot.location_id, to_location_id: to.id, quantity: take,
        best_before: lot.best_before, user_id: uid, note: str(b.note, 300) });
      rest = r3(rest - take);
    }
    if (rest > EPS) throw bad('Quelle und Ziel sind identisch.');
    return { total: S.total.get(p.id).t };
  }

  /** Inventur/Korrektur: setzt den Bestand an einem Lagerort auf einen exakten Wert. */
  function setQuantity(hid, uid, b) {
    const p = getProduct(hid, b.product_id);
    const loc = getLocation(hid, b.location_id);
    const target = qty(b.quantity, 'Menge', { allowZero: true });
    const current = r3(S.lotsOfProduct.all(p.id).filter((l) => l.location_id === loc.id).reduce((s, l) => s + l.quantity, 0));
    const delta = r3(target - current);
    if (Math.abs(delta) <= EPS) return { total: S.total.get(p.id).t, delta: 0 };
    if (delta > 0) add(hid, uid, { product_id: p.id, location_id: loc.id, quantity: delta, best_before: b.best_before, type: 'correction', note: b.note || 'Bestandskorrektur' });
    else remove(hid, uid, { product_id: p.id, location_id: loc.id, quantity: -delta, type: 'correction', note: b.note || 'Bestandskorrektur' });
    return { total: S.total.get(p.id).t, delta };
  }

  /* ---------------- Mindestbestand ---------------- */
  // Wird nach jeder Bestandsänderung aufgerufen. Sammelt Meldungen für Push (nach dem Commit versendet).
  const lowEvents = [];
  function lowStockCheck(hid, productId) {
    const p = S.product.get(productId, hid);
    if (!p || p.archived || !(p.min_stock > 0)) return;
    const total = S.total.get(p.id).t;
    if (total + EPS >= p.min_stock) {
      if (p.low_notified_at) st('UPDATE products SET low_notified_at = NULL WHERE id = ?').run(p.id);
      return;
    }
    const open = S.openItemsOfProduct.all(p.id);
    const settings = householdSettings(hid);
    if (!open.length && settings.auto_add_low_stock) {
      const list = S.firstList.get(hid);
      if (list) {
        st(`INSERT INTO shopping_items (id, household_id, list_id, product_id, name, quantity, unit, category_id, source)
            VALUES (?,?,?,?,?,?,?,?, 'auto')`).run(newId(), hid, list.id, p.id, p.name, p.min_stock, p.unit, p.category_id);
      }
    }
    if (!p.low_notified_at) {
      st('UPDATE products SET low_notified_at = ? WHERE id = ?').run(now(), p.id);
      lowEvents.push({ hid, product: p, total, autoAdded: !open.length && !!settings.auto_add_low_stock, onList: open.length > 0 });
    }
  }
  const drainLowEvents = () => lowEvents.splice(0);

  /* ---------------- Einkaufslisten ---------------- */
  function getList(hid, id) {
    const l = id && st('SELECT * FROM shopping_lists WHERE id = ? AND household_id = ?').get(id, hid);
    if (!l) throw notFound('Einkaufsliste nicht gefunden.');
    return l;
  }
  function getItem(hid, id) {
    const it = id && st('SELECT * FROM shopping_items WHERE id = ? AND household_id = ?').get(id, hid);
    if (!it) throw notFound('Eintrag nicht gefunden.');
    return it;
  }

  function addItem(hid, uid, listId, b) {
    getList(hid, listId);
    let p = null;
    if (b.product_id) p = getProduct(hid, b.product_id);
    else if (b.barcode) p = st('SELECT * FROM products WHERE household_id = ? AND barcode = ? AND archived = 0').get(hid, String(b.barcode)) || null;
    if (!p && b.name) p = findProductByName(hid, b.name);
    const name = str(b.name, 120) || p?.name;
    if (!name) throw bad('Bitte einen Namen eingeben.');
    const q = b.quantity === undefined || b.quantity === null || b.quantity === '' ? null : qty(b.quantity);
    // Gleiches Produkt schon offen auf dieser Liste? Dann Menge erhöhen statt Doppeleintrag.
    const dup = p
      ? st('SELECT * FROM shopping_items WHERE list_id = ? AND product_id = ? AND checked = 0').get(listId, p.id)
      : st('SELECT * FROM shopping_items WHERE list_id = ? AND product_id IS NULL AND checked = 0 AND lower(name) = lower(?)').get(listId, name);
    if (dup) {
      if (q) st('UPDATE shopping_items SET quantity = ? WHERE id = ?').run(r3(dup.quantity + q), dup.id);
      return { item: getItem(hid, dup.id), merged: true };
    }
    const id = newId();
    const catId = b.category_id ? checkCategory(hid, b.category_id) : p?.category_id || categoryIdByGuess(hid, name);
    const src = ['manual', 'recommendation', 'auto', 'barcode', 'voice'].includes(b.source) ? b.source : 'manual';
    st(`INSERT INTO shopping_items (id, household_id, list_id, product_id, name, quantity, unit, category_id, note, force_buy, source, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, hid, listId, p?.id || null, p?.name || name, q || 1, p?.unit || (b.unit ? unit(b.unit) : 'Stk'),
      catId, str(b.note, 300), b.force_buy ? 1 : 0, src, uid);
    return { item: getItem(hid, id), merged: false };
  }

  function updateItem(hid, uid, id, b) {
    const it = getItem(hid, id);
    const f = { ...it };
    if (b.name !== undefined) { f.name = str(b.name, 120); if (!f.name) throw bad('Bitte einen Namen eingeben.'); }
    if (b.quantity !== undefined) f.quantity = qty(b.quantity);
    if (b.note !== undefined) f.note = str(b.note, 300);
    if (b.force_buy !== undefined) f.force_buy = b.force_buy ? 1 : 0;
    if (b.category_id !== undefined) f.category_id = checkCategory(hid, b.category_id);
    if (b.unit !== undefined && !f.product_id) f.unit = unit(b.unit);
    if (b.list_id !== undefined) { getList(hid, b.list_id); f.list_id = b.list_id; }
    if (b.product_id !== undefined) {
      if (b.product_id) { const p = getProduct(hid, b.product_id); f.product_id = p.id; f.unit = p.unit; f.name = p.name; f.category_id = p.category_id || f.category_id; }
      else f.product_id = null;
    }
    if (b.checked !== undefined) {
      const c = b.checked ? 1 : 0;
      if (c !== it.checked) { f.checked = c; f.checked_at = c ? now() : null; f.checked_by = c ? uid : null; }
    }
    st(`UPDATE shopping_items SET name=@name, quantity=@quantity, note=@note, force_buy=@force_buy, category_id=@category_id, unit=@unit,
        list_id=@list_id, product_id=@product_id, checked=@checked, checked_at=@checked_at, checked_by=@checked_by WHERE id=@id`).run(f);
    return getItem(hid, id);
  }

  /* ---------------- Einkauf buchen (zentrale Stelle für Liste, Barcode, Bon, manuell) ---------------- */
  /**
   * items: [{ product_id | new_product{...}, quantity, location_id, unit_price, total_price, best_before, raw_text, list_item_id, name }]
   * Bucht alles in einer Transaktion: Produkte anlegen, Bestand je Lagerort erhöhen, Protokoll, Preise,
   * Listeneinträge abhaken/entfernen.
   */
  function bookPurchase(hid, uid, b) {
    const source = ['receipt', 'barcode', 'manual', 'list'].includes(b.source) ? b.source : 'manual';
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) throw bad('Der Einkauf enthält keine Positionen.');
    if (items.length > 300) throw bad('Zu viele Positionen.');
    const pid = newId();
    const purchasedAt = date(b.purchased_at) || today();
    st('INSERT INTO purchases (id, household_id, source, store_name, purchased_at, total, receipt_id, user_id) VALUES (?,?,?,?,?,?,?,?)')
      .run(pid, hid, source, str(b.store_name, 80), purchasedAt, price(b.total), b.receipt_id || null, uid);
    const booked = [];
    const touchedProducts = new Map();
    items.forEach((it, idx) => {
      const where = `Position ${idx + 1}`;
      let p;
      if (it.product_id) p = getProduct(hid, it.product_id);
      else if (it.new_product) {
        try { p = createProduct(hid, uid, { ...it.new_product, quantity: undefined }); } catch (e) { e.message = `${where}: ${e.message}`; throw e; }
      } else throw bad(`${where}: Bitte ein Produkt zuordnen oder neu anlegen.`);
      const locationId = it.location_id || p.default_location_id;
      if (!locationId) throw bad(`${where} (${p.name}): Bitte einen Lagerort wählen.`);
      const q = qty(it.quantity, `${where}: Menge`);
      const unitPrice = price(it.unit_price) ?? (price(it.total_price) != null ? Math.round((price(it.total_price) / q) * 100) / 100 : null);
      add(hid, uid, { product_id: p.id, location_id: locationId, quantity: q, best_before: it.best_before, type: 'purchase', unit_price: unitPrice, purchase_id: pid });
      st(`INSERT INTO purchase_items (id, purchase_id, household_id, product_id, raw_text, name, quantity, unit, unit_price, total_price, location_id, best_before)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(newId(), pid, hid, p.id, str(it.raw_text, 200), p.name, q, p.unit, unitPrice,
        price(it.total_price) ?? (unitPrice != null ? Math.round(unitPrice * q * 100) / 100 : null), locationId, date(it.best_before));
      if (it.raw_text) rememberAlias(hid, it.raw_text, p.id);
      if (it.list_item_id) {
        const li = st('SELECT * FROM shopping_items WHERE id = ? AND household_id = ?').get(it.list_item_id, hid);
        if (li) st('DELETE FROM shopping_items WHERE id = ?').run(li.id);
      }
      touchedProducts.set(p.id, (touchedProducts.get(p.id) || 0) + q);
      booked.push({ product_id: p.id, name: p.name, quantity: q, location_id: locationId });
    });
    // Offene Listeneinträge der gekauften Produkte erledigen, sobald der Bedarf gedeckt ist
    const closedItems = [];
    for (const [productId, bought] of touchedProducts) {
      const total = S.total.get(productId).t;
      for (const li of S.openItemsOfProduct.all(productId)) {
        if (total + EPS >= li.quantity || (li.force_buy && bought + EPS >= li.quantity)) {
          st('DELETE FROM shopping_items WHERE id = ?').run(li.id);
          closedItems.push(li.id);
        }
      }
    }
    return { purchase_id: pid, booked, closed_list_items: closedItems };
  }

  /** Abgehakte Einträge einer Liste abschließen: gekaufte Mengen ins Inventar buchen. */
  function checkout(hid, uid, listId, b) {
    getList(hid, listId);
    const lines = Array.isArray(b.items) ? b.items : [];
    const toBook = [];
    const done = [];
    for (const line of lines) {
      const it = getItem(hid, line.item_id);
      if (it.list_id !== listId) throw bad('Eintrag gehört nicht zu dieser Liste.');
      if (line.book === false) { done.push(it.id); continue; }
      const entry = { quantity: line.quantity ?? it.quantity, location_id: line.location_id, unit_price: line.unit_price,
        best_before: line.best_before, list_item_id: it.id };
      if (line.product_id || it.product_id) entry.product_id = line.product_id || it.product_id;
      else entry.new_product = { name: it.name, category_id: it.category_id, unit: it.unit || 'Stk', default_location_id: line.location_id };
      toBook.push(entry);
    }
    for (const id of done) st('DELETE FROM shopping_items WHERE id = ?').run(id);
    const result = toBook.length ? bookPurchase(hid, uid, { source: 'list', store_name: b.store_name, purchased_at: b.purchased_at, items: toBook }) : { booked: [] };
    return { ...result, removed_without_booking: done.length };
  }

  return {
    seedHousehold, getProduct, getLocation, createLocation, updateLocation, deleteLocation,
    createProduct, updateProduct, deleteProduct, findProductByName, rememberAlias, categoryIdByGuess,
    add, remove, move, setQuantity, drainLowEvents, lowStockCheck,
    getList, getItem, addItem, updateItem, bookPurchase, checkout, householdSettings,
  };
}

/** Baut den vollständigen Datenstand eines Haushalts für die App (eine Abfrage pro Tabelle). */
export function buildState(db, hid, uid) {
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const h = db.prepare('SELECT * FROM households WHERE id = ?').get(hid);
  const products = all('SELECT * FROM products WHERE household_id = ? ORDER BY name_norm', hid);
  const lots = all('SELECT id, product_id, location_id, quantity, best_before FROM stock_lots WHERE household_id = ? AND quantity > 0', hid);
  // Preis- und Einkaufsdaten je Produkt
  const prices = all(`SELECT pi.product_id, pi.unit_price, pi.quantity, p.purchased_at, p.store_name
                      FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
                      WHERE pi.household_id = ? AND pi.product_id IS NOT NULL ORDER BY p.purchased_at, p.created_at`, hid);
  const stats = new Map();
  for (const r of prices) {
    const s = stats.get(r.product_id) || { last_purchase: null, last_price: null, sumPrice: 0, sumQty: 0, purchases: 0, last_store: null };
    s.last_purchase = r.purchased_at; s.purchases++;
    s.last_store = r.store_name || s.last_store;
    if (r.unit_price != null) { s.last_price = r.unit_price; s.sumPrice += r.unit_price * r.quantity; s.sumQty += r.quantity; }
    stats.set(r.product_id, s);
  }
  for (const p of products) {
    const s = stats.get(p.id);
    p.last_purchase = s?.last_purchase || null;
    p.last_price = s?.last_price ?? null;
    p.avg_price = s && s.sumQty ? Math.round((s.sumPrice / s.sumQty) * 100) / 100 : null;
    p.purchase_count = s?.purchases || 0;
    delete p.name_norm;
  }
  let settings = {};
  try { settings = JSON.parse(h.settings || '{}'); } catch { /* leer */ }
  const me = db.prepare('SELECT id, email, name, is_admin, settings FROM users WHERE id = ?').get(uid);
  try { me.settings = JSON.parse(me.settings || '{}'); } catch { me.settings = {}; }
  return {
    version: h.version,
    household: { id: h.id, name: h.name, invite_code: h.invite_code, settings },
    me,
    members: all(`SELECT u.id, u.name, u.email, m.role, m.joined_at FROM memberships m JOIN users u ON u.id = m.user_id
                  WHERE m.household_id = ? ORDER BY m.joined_at`, hid),
    categories: all('SELECT * FROM categories WHERE household_id = ? ORDER BY sort_order, name', hid),
    locations: all('SELECT * FROM locations WHERE household_id = ? ORDER BY sort_order, name', hid),
    products,
    lots,
    stores: all('SELECT * FROM stores WHERE household_id = ? ORDER BY name', hid).map((s) => ({ ...s, category_order: JSON.parse(s.category_order || '[]') })),
    lists: all('SELECT * FROM shopping_lists WHERE household_id = ? ORDER BY sort_order, created_at', hid),
    items: all('SELECT * FROM shopping_items WHERE household_id = ? ORDER BY created_at', hid),
    recent_purchases: all(`SELECT p.*, (SELECT COUNT(*) FROM purchase_items WHERE purchase_id = p.id) AS item_count
                           FROM purchases p WHERE p.household_id = ? ORDER BY p.purchased_at DESC, p.created_at DESC LIMIT 10`, hid),
  };
}

export { stockSummary };
