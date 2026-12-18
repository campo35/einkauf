// HTTP-Schnittstelle (Express). Alle schreibenden Anfragen laufen über mutate():
// eine Datenbanktransaktion + Idempotenz-Schlüssel + Versionserhöhung + Live-Benachrichtigung aller Geräte.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, newId, now, sha256 } from './db.js';
import { AppError, bad, forbidden, notFound, conflict } from './errors.js';
import { createSessions, hashPassword, verifyPassword, validatePassword, createRateLimiter, inviteCode } from './auth.js';
import { createHub } from './realtime.js';
import { createCore, buildState } from './services/core.js';
import { createReceipts } from './services/receipts.js';
import { lookupBarcode } from './services/productLookup.js';
import { createPush } from './services/push.js';
import { createBackups } from './services/backup.js';
import { exportJson, importJson, exportCsv, importCsv } from './services/transfer.js';
import { norm } from '../shared/logic.js';

export function createApp(config, deps = {}) {
  const db = deps.db || openDb(path.join(config.dataDir, 'vorratsheld.sqlite'));
  const hub = createHub();
  const core = createCore(db);
  const receipts = createReceipts(db, core, config, deps.receiptDeps);
  const push = createPush(db, config);
  const backups = createBackups(db, config);
  const sessions = createSessions(db, config);
  const limitLogin = createRateLimiter({ max: config.loginRateLimit || 10 });
  const lookup = deps.lookupBarcode || ((code) => lookupBarcode(code, { enabled: config.productLookup }));

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  // Sicherheits-Header (CSP erlaubt nur eigene Skripte; Produktbilder von Open Food Facts)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://images.openfoodfacts.org https://images.openbeautyfacts.org https://images.openproductsfacts.org https://static.openfoodfacts.org",
      "connect-src 'self'", "media-src 'self' blob:", "worker-src 'self'", "manifest-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'",
    ].join('; '));
    if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  app.use('/api', express.json({ limit: '20mb' }));
  app.use('/api', sessions.middleware);
  // CSRF-Schutz: schreibende Anfragen müssen den App-Header tragen (fremde Webseiten können ihn nicht setzen)
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Requested-With') !== 'vorratsheld') {
      return next(forbidden('Ungültige Anfrage.'));
    }
    next();
  });

  /* ---------------- Hilfen ---------------- */
  const requireUser = (req, res, next) => (req.user ? next() : next(new AppError(401, 'Bitte anmelden.')));
  const membership = (uid) => db.prepare('SELECT * FROM memberships WHERE user_id = ?').get(uid);
  const requireHousehold = (req, res, next) => {
    if (!req.user) return next(new AppError(401, 'Bitte anmelden.'));
    const m = membership(req.user.id);
    if (!m) return next(new AppError(409, 'Du gehörst noch keinem Haushalt an.', { no_household: true }));
    req.hid = m.household_id;
    req.role = m.role;
    next();
  };
  const requireOwner = (req, res, next) => (req.role === 'owner' ? next() : next(forbidden('Nur der Haushaltsverwalter darf das.')));

  const bumpStmt = db.prepare('UPDATE households SET version = version + 1 WHERE id = ? RETURNING version');
  const idemGet = db.prepare('SELECT * FROM idempotency_keys WHERE user_id = ? AND key = ?');
  const idemPut = db.prepare('INSERT INTO idempotency_keys (key, user_id, status, response) VALUES (?,?,?,?)');

  /** Führt eine Änderung atomar aus. Wiederholte Anfragen mit gleichem Idempotency-Key werden nicht erneut gebucht. */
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
        if (req.hid) hub.publish(req.hid, { version, by: req.user.id });
        const ev = core.drainLowEvents();
        if (ev.length) push.notifyLowStock(ev).catch((e) => console.warn('[push]', e.message));
      }
      return result;
    } catch (e) {
      core.drainLowEvents();
      throw e;
    }
  }
  const touchHousehold = (hid, by) => { const v = bumpStmt.get(hid).version; hub.publish(hid, { version: v, by }); };

  const userSettings = (uid) => { try { return JSON.parse(db.prepare('SELECT settings FROM users WHERE id = ?').get(uid).settings || '{}'); } catch { return {}; } };

  /* ---------------- System ---------------- */
  app.get('/api/health', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, time: now(), ai: receipts.aiEnabled() });
  });
  app.get('/api/config', (req, res) => {
    const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    res.json({ registration: users === 0 ? 'first' : config.registration, ai_receipts: receipts.aiEnabled(), product_lookup: config.productLookup, vapid_public_key: push.publicKey });
  });

  /* ---------------- Anmeldung ---------------- */
  app.post('/api/auth/register', async (req, res) => {
    const { name, email, password, invite_code: code, household_name: hname } = req.body || {};
    limitLogin(`reg:${req.ip}`);
    const em = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em) || em.length > 200) throw bad('Bitte eine gültige E-Mail-Adresse angeben.');
    const nm = String(name || '').trim().slice(0, 60);
    if (!nm) throw bad('Bitte einen Namen angeben.');
    validatePassword(password);
    const first = db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
    let household = null;
    if (code) {
      household = db.prepare('SELECT * FROM households WHERE invite_code = ?').get(String(code).toUpperCase().replace(/[^A-Z0-9]/g, ''));
      if (!household) throw bad('Dieser Einladungscode ist ungültig.');
    } else if (!first && config.registration !== 'open') {
      throw forbidden('Neue Konten können nur mit einem Einladungscode eines Haushalts angelegt werden.');
    }
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(em)) throw conflict('Für diese E-Mail gibt es bereits ein Konto.');
    const hash = await hashPassword(password);
    const uid = newId();
    db.transaction(() => {
      db.prepare('INSERT INTO users (id, email, name, password_hash, is_admin, settings) VALUES (?,?,?,?,?,?)')
        .run(uid, em, nm, hash, first ? 1 : 0, JSON.stringify({ push_low_stock: true, daily_reminder: false, reminder_hour: 18 }));
      if (household) {
        db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?,?, 'member')").run(household.id, uid);
      } else {
        const hid = newId();
        db.prepare('INSERT INTO households (id, name, invite_code, settings) VALUES (?,?,?,?)')
          .run(hid, String(hname || 'Unser Haushalt').trim().slice(0, 60) || 'Unser Haushalt', inviteCode(), JSON.stringify({ auto_add_low_stock: false, ai_receipts: true, expiry_days: 3 }));
        db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?,?, 'owner')").run(hid, uid);
        core.seedHousehold(hid);
      }
    })();
    if (household) touchHousehold(household.id, uid);
    sessions.start(res, uid, req.get('user-agent'));
    res.status(201).json({ ok: true });
  });

  app.post('/api/auth/login', async (req, res) => {
    const em = String(req.body?.email || '').trim().toLowerCase();
    limitLogin(`login:${req.ip}`);
    limitLogin(`login:${em}`);
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(em);
    const ok = u ? await verifyPassword(String(req.body?.password || ''), u.password_hash) : await verifyPassword('x', 'scrypt$AAAA$AAAA').then(() => false);
    if (!u || !ok) throw new AppError(401, 'E-Mail oder Passwort ist falsch.');
    sessions.start(res, u.id, req.get('user-agent'));
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', (req, res) => { sessions.end(req, res); res.json({ ok: true }); });

  app.get('/api/auth/me', requireUser, (req, res) => {
    const m = membership(req.user.id);
    res.json({ user: { ...req.user, settings: userSettings(req.user.id) }, household_id: m?.household_id || null, role: m?.role || null });
  });

  app.patch('/api/me', requireUser, (req, res) => {
    const b = req.body || {};
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) : u.name;
    if (!name) throw bad('Bitte einen Namen angeben.');
    const s = { ...userSettings(u.id) };
    if (b.settings) {
      for (const k of ['push_low_stock', 'daily_reminder']) if (k in b.settings) s[k] = !!b.settings[k];
      if ('reminder_hour' in b.settings) { const h = Number(b.settings.reminder_hour); if (!(h >= 0 && h <= 23)) throw bad('Ungültige Uhrzeit.'); s.reminder_hour = h; }
    }
    db.prepare('UPDATE users SET name = ?, settings = ? WHERE id = ?').run(name, JSON.stringify(s), u.id);
    const m = membership(u.id);
    if (m) touchHousehold(m.household_id, u.id);
    res.json({ ok: true });
  });

  app.post('/api/auth/password', requireUser, async (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!(await verifyPassword(String(req.body?.current || ''), u.password_hash))) throw bad('Das aktuelle Passwort stimmt nicht.');
    validatePassword(req.body?.password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(req.body.password), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(u.id, req.sessionId);
    res.json({ ok: true });
  });

  app.post('/api/auth/reset', async (req, res) => {
    limitLogin(`reset:${req.ip}`);
    const t = String(req.body?.token || '');
    const r = db.prepare('SELECT * FROM password_resets WHERE id = ?').get(sha256(t));
    if (!r || r.expires_at < now()) throw bad('Der Link ist ungültig oder abgelaufen.');
    validatePassword(req.body?.password);
    const hash = await hashPassword(req.body.password);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, r.user_id);
      db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(r.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(r.user_id);
    })();
    sessions.start(res, r.user_id, req.get('user-agent'));
    res.json({ ok: true });
  });

  /** Mitgliedschaft beenden. Verlässt der Verwalter den Haushalt, übernimmt das älteste Mitglied; der letzte löscht ihn. */
  function leaveHousehold(uid) {
    const m = membership(uid);
    if (!m) return null;
    db.prepare('DELETE FROM memberships WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(uid);
    const rest = db.prepare('SELECT * FROM memberships WHERE household_id = ? ORDER BY joined_at').all(m.household_id);
    if (!rest.length) {
      deleteHouseholdData(m.household_id);
      hub.closeHousehold(m.household_id);
      return { deleted_household: true };
    }
    if (m.role === 'owner' && !rest.some((x) => x.role === 'owner')) {
      db.prepare("UPDATE memberships SET role = 'owner' WHERE household_id = ? AND user_id = ?").run(m.household_id, rest[0].user_id);
    }
    touchHousehold(m.household_id, uid);
    return { left: m.household_id };
  }
  function deleteHouseholdData(hid) {
    for (const t of ['shopping_items', 'shopping_lists', 'stock_movements', 'purchase_items', 'purchases', 'receipts', 'stock_lots', 'product_aliases', 'products', 'stores']) {
      db.prepare(`DELETE FROM ${t} WHERE household_id = ?`).run(hid);
    }
    db.prepare('UPDATE locations SET parent_id = NULL WHERE household_id = ?').run(hid);
    db.prepare('DELETE FROM households WHERE id = ?').run(hid);
  }

  app.delete('/api/auth/account', requireUser, async (req, res) => {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!(await verifyPassword(String(req.body?.password || ''), u.password_hash))) throw bad('Das Passwort stimmt nicht.');
    db.transaction(() => {
      leaveHousehold(u.id);
      db.prepare('DELETE FROM idempotency_keys WHERE user_id = ?').run(u.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    })();
    sessions.end(req, res);
    res.json({ ok: true });
  });

  /* ---------------- Haushalt ---------------- */
  app.post('/api/household', requireUser, (req, res) => {
    if (membership(req.user.id)) throw conflict('Du bist bereits Mitglied eines Haushalts.');
    const hid = newId();
    db.transaction(() => {
      db.prepare('INSERT INTO households (id, name, invite_code, settings) VALUES (?,?,?,?)')
        .run(hid, String(req.body?.name || 'Unser Haushalt').trim().slice(0, 60) || 'Unser Haushalt', inviteCode(), JSON.stringify({ auto_add_low_stock: false, ai_receipts: true, expiry_days: 3 }));
      db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?,?, 'owner')").run(hid, req.user.id);
      core.seedHousehold(hid);
    })();
    res.status(201).json({ household_id: hid });
  });

  app.post('/api/household/join', requireUser, (req, res) => {
    limitLogin(`join:${req.user.id}`);
    if (membership(req.user.id)) throw conflict('Bitte zuerst den aktuellen Haushalt verlassen.');
    const h = db.prepare('SELECT * FROM households WHERE invite_code = ?').get(String(req.body?.invite_code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
    if (!h) throw bad('Dieser Einladungscode ist ungültig.');
    db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?,?, 'member')").run(h.id, req.user.id);
    touchHousehold(h.id, req.user.id);
    res.json({ household_id: h.id });
  });

  app.post('/api/household/leave', requireHousehold, (req, res) => {
    res.json(db.transaction(() => leaveHousehold(req.user.id))());
  });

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

  app.post('/api/household/invite', requireHousehold, requireOwner, (req, res) => res.json(mutate(req, () => {
    const code = inviteCode();
    db.prepare('UPDATE households SET invite_code = ? WHERE id = ?').run(code, req.hid);
    return { invite_code: code };
  })));

  app.delete('/api/household/members/:uid', requireHousehold, requireOwner, (req, res) => {
    if (req.params.uid === req.user.id) throw bad('Zum Verlassen bitte "Haushalt verlassen" verwenden.');
    const m = db.prepare('SELECT * FROM memberships WHERE household_id = ? AND user_id = ?').get(req.hid, req.params.uid);
    if (!m) throw notFound('Mitglied nicht gefunden.');
    res.json(mutate(req, () => { db.prepare('DELETE FROM memberships WHERE household_id = ? AND user_id = ?').run(req.hid, req.params.uid); return { ok: true }; }));
  });

  app.post('/api/household/members/:uid/reset-link', requireHousehold, requireOwner, (req, res) => {
    const m = db.prepare('SELECT * FROM memberships WHERE household_id = ? AND user_id = ?').get(req.hid, req.params.uid);
    if (!m) throw notFound('Mitglied nicht gefunden.');
    const token = newId().replace(/-/g, '') + newId().replace(/-/g, '');
    db.prepare('INSERT INTO password_resets (id, user_id, expires_at, created_by) VALUES (?,?,?,?)')
      .run(sha256(token), m.user_id, new Date(Date.now() + 24 * 3600 * 1000).toISOString(), req.user.id);
    res.json({ url: `${config.appUrl}/#/reset/${token}`, expires_in_hours: 24 });
  });

  /* ---------------- Datenstand & Live-Synchronisation ---------------- */
  app.get('/api/state', requireHousehold, (req, res) => {
    const v = db.prepare('SELECT version FROM households WHERE id = ?').get(req.hid).version;
    const etag = `W/"${req.hid}-${v}-${req.user.id}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.get('If-None-Match') === etag) return res.status(304).end();
    res.json({ ...buildState(db, req.hid, req.user.id), role: req.role, ai_receipts: receipts.aiEnabled() });
  });

  app.get('/api/events', requireHousehold, (req, res) => hub.subscribe(req.hid, req, res));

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
  app.post('/api/receipts', requireHousehold, express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }), async (req, res) => {
    const draft = await receipts.analyze(req.hid, req.user.id, req.body);
    res.status(201).json(draft);
  });
  app.get('/api/receipts/:id', requireHousehold, (req, res) => res.json(receipts.getDraft(req.hid, req.params.id)));
  app.post('/api/receipts/:id/confirm', requireHousehold, (req, res) => res.json(mutate(req, () => receipts.confirm(req.hid, req.user.id, req.params.id, req.body || {}))));
  app.post('/api/receipts/:id/discard', requireHousehold, (req, res) => res.json(receipts.discard(req.hid, req.params.id)));

  /* ---------------- Push ---------------- */
  app.post('/api/push/subscribe', requireUser, (req, res) => {
    const s = req.body?.subscription;
    if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys?.p256dh || !s.keys?.auth) throw bad('Ungültiges Push-Abonnement.');
    db.prepare('INSERT INTO push_subscriptions (endpoint, user_id, keys) VALUES (?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, keys = excluded.keys')
      .run(s.endpoint, req.user.id, JSON.stringify(s.keys));
    res.json({ ok: true });
  });
  app.post('/api/push/unsubscribe', requireUser, (req, res) => {
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(String(req.body?.endpoint || ''), req.user.id);
    res.json({ ok: true });
  });
  app.post('/api/push/test', requireUser, async (req, res) => {
    const n = await push.sendToUser(req.user.id, { title: 'Vorratsheld', body: 'Benachrichtigungen funktionieren. 👍', tag: 'test', url: '/#/settings' });
    res.json({ sent: n });
  });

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
  app.post('/api/import/csv', requireHousehold, express.text({ type: ['text/*', 'application/csv'], limit: '5mb' }), (req, res) => {
    const text = typeof req.body === 'string' ? req.body : req.body?.text;
    if (!text) throw bad('Leere Datei.');
    res.json(mutate(req, () => importCsv(db, core, req.hid, req.user.id, text)));
  });

  /* ---------------- Administration ---------------- */
  const requireAdmin = (req, res, next) => (req.user?.is_admin ? next() : next(forbidden()));
  app.get('/api/admin/status', requireUser, requireAdmin, (req, res) => {
    res.json({
      users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      households: db.prepare('SELECT COUNT(*) AS n FROM households').get().n,
      backups: backups.list().slice(0, 30), backup_dir: backups.dir, live_connections: hub.count(), ai_receipts: receipts.aiEnabled(),
    });
  });
  app.post('/api/admin/backup', requireUser, requireAdmin, async (req, res) => {
    const f = await backups.run();
    res.json({ ok: true, file: path.basename(f) });
  });

  app.use('/api', (req, res, next) => next(notFound('Unbekannte Schnittstelle.')));

  /* ---------------- App ausliefern (PWA) ---------------- */
  if (fs.existsSync(config.publicDir)) {
    app.use(express.static(config.publicDir, {
      index: false,
      setHeaders(res, file) {
        if (/[\\/]assets[\\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else res.setHeader('Cache-Control', 'no-cache');
        if (file.endsWith('sw.js')) res.setHeader('Service-Worker-Allowed', '/');
      },
    }));
    app.get(/^(?!\/api\/).*/, (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.publicDir, 'index.html'));
    });
  }

  // Fehlerbehandlung: fachliche Fehler mit Meldung, sonst allgemeiner Fehler
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message, details: err.details });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Die Datei ist zu groß.' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ungültige Daten.' });
    if (String(err.code || '').startsWith('SQLITE_CONSTRAINT')) {
      console.warn('[db]', err.message);
      return res.status(409).json({ error: 'Die Änderung verletzt eine Datenregel (z. B. doppelter Barcode oder negativer Bestand).' });
    }
    console.error(err);
    res.status(500).json({ error: 'Interner Fehler. Bitte erneut versuchen.' });
  });

  return { app, db, hub, core, push, backups, receipts, config };
}

export { norm };
