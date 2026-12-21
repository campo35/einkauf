// Haushaltsdaten-Schnittstelle: Inventar, Lagerorte, Produkte, Einkaufslisten, Einkäufe, Kassenbons, Export/Import.
// Wird vom Server (Express) und vom Handy-Modus (Router im Browser, siehe client/src/local) gleichermaßen genutzt,
// damit beide Varianten exakt dieselbe Fachlogik ausführen.
import { newId } from './db.js';
import { bad, notFound } from './errors.js';
import { buildState } from './services/core.js';
import { exportJson, importJson, exportCsv, importCsv } from './services/transfer.js';

/**
 * Führt Änderungen atomar aus: Datenbanktransaktion + Idempotenz-Schlüssel (keine Doppelbuchung bei Wiederholung)
 * + Versionserhöhung. onCommit wird nach erfolgreicher Buchung aufgerufen (Live-Benachrichtigung bzw. Speichern).
 */
export function createMutate(db, core, { onCommit, onLowStock } = {}) {
  const bumpStmt = db.prepare('UPDATE households SET version = version + 1 WHERE id = ? RETURNING version');
  const idemGet = db.prepare('SELECT * FROM idempotency_keys WHERE user_id = ? AND key = ?');
  const idemPut = db.prepare('INSERT INTO idempotency_keys (key, user_id, status, response) VALUES (?,?,?,?)');

  function mutate(req, fn) {
    const key = req.get('Idempotency-Key');
    let replay = false, version = null;
    try {
      const result = db.transaction(() => {
        if (key) {
          const prev = idemGet.get(req.user.id, key);
          if (prev) { replay = true; return JSON.parse(prev.response); }
        }
        const r = fn() ?? { ok: true };
        if (req.hid) version = bumpStmt.get(req.hid).version;
        if (key) idemPut.run(key, req.user.id, 200, JSON.stringify(r));
        return r;
      })();
      if (!replay) {
        if (req.hid) onCommit?.(req.hid, version, req.user.id);
        const ev = core.drainLowEvents();
        if (ev.length) onLowStock?.(ev);
      }
      return result;
    } catch (e) {
      core.drainLowEvents();
      throw e;
    }
  }
  const bump = (hid) => bumpStmt.get(hid).version;
  return { mutate, bump };
}

export function registerHouseholdRoutes(app, ctx) {
  const { db, core, receipts, lookup, mutate, requireHousehold, requireOwner, aiEnabled, parseImage, parseText } = ctx;

  app.patch('/api/household', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const h = db.prepare('SELECT * FROM households WHERE id = ?').get(req.hid);
    const b = req.body || {};
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) : h.name;
    if (!name) throw bad('Bitte einen Namen angeben.');
    const s = JSON.parse(h.settings || '{}');
    if (b.settings) {
      for (const k of ['auto_add_low_stock', 'ai_receipts']) if (k in b.settings) s[k] = !!b.settings[k];
      if ('expiry_days' in b.settings) s.expiry_days = Math.max(0, Math.min(60, Number(b.settings.expiry_days) || 0));
    }
    db.prepare('UPDATE households SET name = ?, settings = ? WHERE id = ?').run(name, JSON.stringify(s), req.hid);
    return { ok: true };
  })));

  /* ---------------- Datenstand & Live-Synchronisation ---------------- */
  app.get('/api/state', requireHousehold, (req, res) => {
    const v = db.prepare('SELECT version FROM households WHERE id = ?').get(req.hid).version;
    const etag = `W/"${req.hid}-${v}-${req.user.id}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.get('If-None-Match') === etag) return res.status(304).end();
    res.json({ ...buildState(db, req.hid, req.user.id), role: req.role, ai_receipts: aiEnabled() });
  });


  /* ---------------- Kategorien ---------------- */
  app.post('/api/categories', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const name = String(req.body?.name || '').trim().slice(0, 60);
    if (!name) throw bad('Bitte einen Namen angeben.');
    const id = newId();
    const max = db.prepare('SELECT IFNULL(MAX(sort_order), -1) AS m FROM categories WHERE household_id = ?').get(req.hid).m;
    db.prepare('INSERT INTO categories (id, household_id, name, icon, sort_order) VALUES (?,?,?,?,?)').run(id, req.hid, name, String(req.body?.icon || '🛒').slice(0, 8), max + 1);
    return { id };
  })));
  app.patch('/api/categories/:id', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const c = db.prepare('SELECT * FROM categories WHERE id = ? AND household_id = ?').get(req.params.id, req.hid);
    if (!c) throw notFound('Kategorie nicht gefunden.');
    const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 60) : c.name;
    if (!name) throw bad('Bitte einen Namen angeben.');
    db.prepare('UPDATE categories SET name = ?, icon = ? WHERE id = ?').run(name, req.body?.icon !== undefined ? String(req.body.icon).slice(0, 8) : c.icon, c.id);
    return { ok: true };
  })));
  app.delete('/api/categories/:id', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const r = db.prepare('DELETE FROM categories WHERE id = ? AND household_id = ?').run(req.params.id, req.hid);
    if (!r.changes) throw notFound('Kategorie nicht gefunden.');
    return { ok: true };
  })));
  app.post('/api/categories/order', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const upd = db.prepare('UPDATE categories SET sort_order = ? WHERE id = ? AND household_id = ?');
    ids.forEach((id, i) => upd.run(i, id, req.hid));
    return { ok: true };
  })));

  /* ---------------- Lagerorte ---------------- */
  app.post('/api/locations', requireHousehold, (req, res) => res.json(mutate(req, () => core.createLocation(req.hid, req.body || {}))));
  app.patch('/api/locations/:id', requireHousehold, (req, res) => res.json(mutate(req, () => core.updateLocation(req.hid, req.params.id, req.body || {}))));
  app.delete('/api/locations/:id', requireHousehold, (req, res) => res.json(mutate(req, () => core.deleteLocation(req.hid, req.user.id, req.params.id, req.body?.move_to || req.query.move_to))));

  /* ---------------- Produkte ---------------- */
  app.post('/api/products', requireHousehold, (req, res) => res.status(201).json(mutate(req, () => core.createProduct(req.hid, req.user.id, req.body || {}))));
  app.patch('/api/products/:id', requireHousehold, (req, res) => res.json(mutate(req, () => core.updateProduct(req.hid, req.params.id, req.body || {}))));
  app.delete('/api/products/:id', requireHousehold, (req, res) => res.json(mutate(req, () => core.deleteProduct(req.hid, req.user.id, req.params.id))));
  app.get('/api/products/:id/history', requireHousehold, (req, res) => {
    core.getProduct(req.hid, req.params.id);
    const movements = db.prepare(`SELECT m.*, u.name AS user_name FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id
                                   WHERE m.product_id = ? AND m.household_id = ? ORDER BY m.created_at DESC LIMIT 300`).all(req.params.id, req.hid);
    const purchases = db.prepare(`SELECT pi.quantity, pi.unit_price, pi.total_price, pi.raw_text, p.purchased_at, p.store_name, p.source, p.id AS purchase_id
                                  FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
                                  WHERE pi.product_id = ? AND pi.household_id = ? ORDER BY p.purchased_at DESC, p.created_at DESC LIMIT 200`).all(req.params.id, req.hid);
    const byStore = db.prepare(`SELECT p.store_name, ROUND(AVG(pi.unit_price), 2) AS avg_price, MIN(pi.unit_price) AS min_price, COUNT(*) AS n
                                FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
                                WHERE pi.product_id = ? AND pi.unit_price IS NOT NULL AND p.store_name IS NOT NULL GROUP BY p.store_name ORDER BY avg_price`).all(req.params.id);
    res.json({ movements, purchases, by_store: byStore });
  });

  /* ---------------- Bestand ---------------- */
  app.post('/api/stock/add', requireHousehold, (req, res) => res.json(mutate(req, () => core.add(req.hid, req.user.id, { ...req.body, type: req.body?.type === 'purchase' ? 'purchase' : 'correction' }))));
  app.post('/api/stock/remove', requireHousehold, (req, res) => res.json(mutate(req, () => core.remove(req.hid, req.user.id, req.body || {}))));
  app.post('/api/stock/move', requireHousehold, (req, res) => res.json(mutate(req, () => core.move(req.hid, req.user.id, req.body || {}))));
  app.post('/api/stock/set', requireHousehold, (req, res) => res.json(mutate(req, () => core.setQuantity(req.hid, req.user.id, req.body || {}))));

  /* ---------------- Barcode ---------------- */
  app.get('/api/barcode/:code', requireHousehold, async (req, res) => {
    const code = String(req.params.code).replace(/\s+/g, '').slice(0, 64);
    if (!code) throw bad('Kein Barcode angegeben.');
    const product = db.prepare('SELECT * FROM products WHERE household_id = ? AND barcode = ? AND archived = 0').get(req.hid, code) || null;
    let external = null;
    if (!product) external = await lookup(code).catch(() => null);
    if (external?.category_name) external.category_id = db.prepare('SELECT id FROM categories WHERE household_id = ? AND name = ?').get(req.hid, external.category_name)?.id || null;
    // Gleichnamiges Produkt ohne Barcode vorschlagen (z. B. "Milch" schon manuell angelegt)
    const similar = !product && external ? core.findProductByName(req.hid, external.name) : null;
    res.json({ code, product, external, similar: similar && !similar.barcode ? similar : null });
  });

  /* ---------------- Einkaufslisten ---------------- */
  app.post('/api/lists', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const name = String(req.body?.name || '').trim().slice(0, 60);
    if (!name) throw bad('Bitte einen Namen angeben.');
    const id = newId();
    const max = db.prepare('SELECT IFNULL(MAX(sort_order), -1) AS m FROM shopping_lists WHERE household_id = ?').get(req.hid).m;
    db.prepare('INSERT INTO shopping_lists (id, household_id, name, store_id, sort_order) VALUES (?,?,?,?,?)').run(id, req.hid, name, req.body?.store_id || null, max + 1);
    return { id };
  })));
  app.patch('/api/lists/:id', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const l = core.getList(req.hid, req.params.id);
    const b = req.body || {};
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) : l.name;
    if (!name) throw bad('Bitte einen Namen angeben.');
    const store = b.store_id !== undefined ? b.store_id || null : l.store_id;
    if (store && !db.prepare('SELECT 1 FROM stores WHERE id = ? AND household_id = ?').get(store, req.hid)) throw bad('Supermarkt nicht gefunden.');
    const mode = ['category', 'store', 'alpha', 'added'].includes(b.sort_mode) ? b.sort_mode : l.sort_mode;
    db.prepare('UPDATE shopping_lists SET name = ?, store_id = ?, sort_mode = ? WHERE id = ?').run(name, store, mode, l.id);
    return { ok: true };
  })));
  app.delete('/api/lists/:id', requireHousehold, (req, res) => res.json(mutate(req, () => {
    core.getList(req.hid, req.params.id);
    if (db.prepare('SELECT COUNT(*) AS n FROM shopping_lists WHERE household_id = ?').get(req.hid).n <= 1) throw bad('Die letzte Einkaufsliste kann nicht gelöscht werden.');
    db.prepare('DELETE FROM shopping_lists WHERE id = ?').run(req.params.id);
    return { ok: true };
  })));
  app.post('/api/lists/:id/items', requireHousehold, (req, res) => res.status(201).json(mutate(req, () => core.addItem(req.hid, req.user.id, req.params.id, req.body || {}))));
  app.patch('/api/items/:id', requireHousehold, (req, res) => res.json(mutate(req, () => core.updateItem(req.hid, req.user.id, req.params.id, req.body || {}))));
  app.delete('/api/items/:id', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const r = db.prepare('DELETE FROM shopping_items WHERE id = ? AND household_id = ?').run(req.params.id, req.hid);
    return { ok: true, deleted: r.changes };
  })));
  app.post('/api/lists/:id/checkout', requireHousehold, (req, res) => res.json(mutate(req, () => core.checkout(req.hid, req.user.id, req.params.id, req.body || {}))));

  app.post('/api/recommendations/:productId/add', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const p = core.getProduct(req.hid, req.params.productId);
    const listId = req.body?.list_id || db.prepare('SELECT id FROM shopping_lists WHERE household_id = ? ORDER BY sort_order, created_at LIMIT 1').get(req.hid).id;
    const open = db.prepare('SELECT 1 FROM shopping_items WHERE product_id = ? AND checked = 0').get(p.id);
    if (open) return { ok: true, already: true };
    return core.addItem(req.hid, req.user.id, listId, { product_id: p.id, quantity: p.min_stock > 0 ? p.min_stock : 1, source: 'recommendation' });
  })));

  /* ---------------- Supermärkte ---------------- */
  app.post('/api/stores', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const name = String(req.body?.name || '').trim().slice(0, 60);
    if (!name) throw bad('Bitte einen Namen angeben.');
    const id = newId();
    const order = db.prepare('SELECT id FROM categories WHERE household_id = ? ORDER BY sort_order').all(req.hid).map((c) => c.id);
    db.prepare('INSERT INTO stores (id, household_id, name, category_order) VALUES (?,?,?,?)').run(id, req.hid, name, JSON.stringify(order));
    return { id };
  })));
  app.patch('/api/stores/:id', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const s = db.prepare('SELECT * FROM stores WHERE id = ? AND household_id = ?').get(req.params.id, req.hid);
    if (!s) throw notFound('Supermarkt nicht gefunden.');
    const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 60) : s.name;
    const order = Array.isArray(req.body?.category_order) ? JSON.stringify(req.body.category_order.map(String)) : s.category_order;
    db.prepare('UPDATE stores SET name = ?, category_order = ? WHERE id = ?').run(name || s.name, order, s.id);
    return { ok: true };
  })));
  app.delete('/api/stores/:id', requireHousehold, (req, res) => res.json(mutate(req, () => {
    db.prepare('DELETE FROM stores WHERE id = ? AND household_id = ?').run(req.params.id, req.hid);
    return { ok: true };
  })));

  /* ---------------- Einkäufe ---------------- */
  app.post('/api/purchases', requireHousehold, (req, res) => res.status(201).json(mutate(req, () => core.bookPurchase(req.hid, req.user.id, req.body || {}))));
  app.get('/api/purchases', requireHousehold, (req, res) => {
    const limit = Math.min(200, Number(req.query.limit) || 50);
    res.json(db.prepare(`SELECT p.*, u.name AS user_name, (SELECT COUNT(*) FROM purchase_items WHERE purchase_id = p.id) AS item_count
                         FROM purchases p LEFT JOIN users u ON u.id = p.user_id WHERE p.household_id = ? ORDER BY p.purchased_at DESC, p.created_at DESC LIMIT ?`).all(req.hid, limit));
  });
  app.get('/api/purchases/:id', requireHousehold, (req, res) => {
    const p = db.prepare('SELECT * FROM purchases WHERE id = ? AND household_id = ?').get(req.params.id, req.hid);
    if (!p) throw notFound('Einkauf nicht gefunden.');
    res.json({ ...p, items: db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').all(p.id) });
  });

  app.get('/api/stats', requireHousehold, (req, res) => {
    const months = db.prepare(`SELECT substr(p.purchased_at, 1, 7) AS month, ROUND(SUM(IFNULL(pi.total_price, 0)), 2) AS spent, COUNT(DISTINCT p.id) AS purchases
                               FROM purchases p LEFT JOIN purchase_items pi ON pi.purchase_id = p.id
                               WHERE p.household_id = ? AND p.purchased_at >= date('now', '-6 months') GROUP BY month ORDER BY month`).all(req.hid);
    const consumed = db.prepare(`SELECT m.product_id, pr.name, pr.unit, ROUND(-SUM(m.quantity), 3) AS quantity FROM stock_movements m JOIN products pr ON pr.id = m.product_id
                                 WHERE m.household_id = ? AND m.type IN ('consume','remove') AND m.created_at >= datetime('now', '-30 days')
                                 GROUP BY m.product_id ORDER BY quantity DESC LIMIT 10`).all(req.hid);
    const discarded = db.prepare(`SELECT COUNT(*) AS n FROM stock_movements WHERE household_id = ? AND type = 'discard' AND created_at >= datetime('now', '-30 days')`).get(req.hid).n;
    res.json({ months, consumed, discarded_last_30_days: discarded });
  });

  /* ---------------- Kassenbons ---------------- */
  app.post('/api/receipts', requireHousehold, parseImage, async (req, res) => {
    const draft = await receipts.analyze(req.hid, req.user.id, req.body);
    res.status(201).json(draft);
  });
  app.get('/api/receipts/:id', requireHousehold, (req, res) => res.json(receipts.getDraft(req.hid, req.params.id)));
  app.post('/api/receipts/:id/confirm', requireHousehold, (req, res) => res.json(mutate(req, () => receipts.confirm(req.hid, req.user.id, req.params.id, req.body || {}))));
  app.post('/api/receipts/:id/discard', requireHousehold, (req, res) => res.json(receipts.discard(req.hid, req.params.id)));

  /* ---------------- Export / Import ---------------- */
  app.get('/api/export/json', requireHousehold, (req, res) => {
    res.setHeader('Content-Disposition', `attachment; filename="vorratsheld-export-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(exportJson(db, req.hid));
  });
  app.get('/api/export/csv', requireHousehold, (req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="inventar-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(exportCsv(db, req.hid));
  });
  app.post('/api/import/json', requireHousehold, requireOwner, (req, res) => {
    if (req.body?.confirm !== 'ERSETZEN') throw bad('Bitte den Import mit "ERSETZEN" bestätigen.');
    res.json(mutate(req, () => importJson(db, req.hid, req.body.data)));
  });
  app.post('/api/import/csv', requireHousehold, parseText, (req, res) => {
    const text = typeof req.body === 'string' ? req.body : req.body?.text;
    if (!text) throw bad('Leere Datei.');
    res.json(mutate(req, () => importCsv(db, core, req.hid, req.user.id, text)));
  });

}
