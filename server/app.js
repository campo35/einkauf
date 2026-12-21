// HTTP-Schnittstelle (Express). Alle schreibenden Anfragen laufen über mutate():
// eine Datenbanktransaktion + Idempotenz-Schlüssel + Versionserhöhung + Live-Benachrichtigung aller Geräte.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, newId, now, sha256 } from './db.js';
import { AppError, bad, forbidden, notFound, conflict } from './errors.js';
import { createSessions, hashPassword, verifyPassword, validatePassword, createRateLimiter, inviteCode } from './auth.js';
import { createHub } from './realtime.js';
import { createCore } from './services/core.js';
import { createReceipts } from './services/receipts.js';
import { lookupBarcode } from './services/productLookup.js';
import { createPush } from './services/push.js';
import { createBackups } from './services/backup.js';
import { createMutate, registerHouseholdRoutes } from './householdRoutes.js';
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

  const { mutate, bump } = createMutate(db, core, {
    onCommit: (hid, version, uid) => hub.publish(hid, { version, by: uid }),
    onLowStock: (ev) => push.notifyLowStock(ev).catch((e) => console.warn('[push]', e.message)),
  });
  const touchHousehold = (hid, by) => { const v = bump(hid); hub.publish(hid, { version: v, by }); };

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

  app.get('/api/events', requireHousehold, (req, res) => hub.subscribe(req.hid, req, res));

  // Haushaltsdaten (gemeinsam mit dem Handy-Modus, siehe householdRoutes.js)
  registerHouseholdRoutes(app, {
    db, core, receipts, lookup, mutate, requireHousehold, requireOwner, aiEnabled: () => receipts.aiEnabled(),
    parseImage: express.raw({ type: ['image/*', 'application/octet-stream'], limit: '15mb' }),
    parseText: express.text({ type: ['text/*', 'application/csv'], limit: '5mb' }),
  });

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
