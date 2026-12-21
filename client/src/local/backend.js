// Handy-Modus: Die komplette Fachlogik des Servers läuft im Browser. Daten liegen in einer SQLite-Datenbank
// (WebAssembly) und werden nach jeder Änderung vollständig im Gerätespeicher (IndexedDB) gesichert, bevor die
// App die Änderung als erledigt meldet. Die App spricht weiterhin dieselben /api-Adressen an; statt über das
// Netz beantwortet sie dieser Router lokal.
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import migration001 from '../../../server/migrations/001_init.sql?raw';
import { SqlJsDatabase } from '../../../shared/sqljsAdapter.js';
import { newId } from '../../../server/db.js';
import { AppError, notFound } from '../../../server/errors.js';
import { createCore } from '../../../server/services/core.js';
import { createReceipts } from '../../../server/services/receipts.js';
import { lookupBarcode } from '../../../server/services/productLookup.js';
import { createMutate, registerHouseholdRoutes } from '../../../server/householdRoutes.js';
import { readDatabase, readGeneration, writeDatabase, withLock, requestPersistence } from './persist.js';
import { createRouter } from './router.js';

const MIGRATIONS = [['001_init.sql', migration001]];
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('vorratsheld-handy') : null;
const listeners = new Set();
/** Benachrichtigung bei Änderungen (auch aus anderen Tabs der App) */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
channel?.addEventListener('message', (e) => { if (e.data?.type === 'saved') listeners.forEach((f) => f(e.data)); });

let SQL = null;
let ctx = null; // { db, gen, router, ... }

function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  let changed = false;
  for (const [name, sql] of MIGRATIONS) {
    if (done.has(name)) continue;
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(name, new Date().toISOString());
    })();
    changed = true;
  }
  return changed;
}

/** Legt beim ersten Start die Gerätenutzerin bzw. den Gerätenutzer und den Haushalt an. */
function ensureProfile(db, core) {
  let user = db.prepare('SELECT * FROM users ORDER BY created_at LIMIT 1').get();
  let changed = false;
  if (!user) {
    const uid = newId();
    db.prepare('INSERT INTO users (id, email, name, password_hash, is_admin, settings) VALUES (?,?,?,?,?,?)')
      .run(uid, 'geraet@vorratsheld.local', 'Ich', '-', 1, JSON.stringify({ push_low_stock: false, daily_reminder: false, reminder_hour: 18 }));
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
    changed = true;
  }
  let m = db.prepare('SELECT * FROM memberships WHERE user_id = ?').get(user.id);
  if (!m) {
    const hid = newId();
    db.transaction(() => {
      db.prepare('INSERT INTO households (id, name, invite_code, settings) VALUES (?,?,?,?)')
        .run(hid, 'Mein Haushalt', 'LOKAL', JSON.stringify({ auto_add_low_stock: false, ai_receipts: false, expiry_days: 3 }));
      db.prepare("INSERT INTO memberships (household_id, user_id, role) VALUES (?,?, 'owner')").run(hid, user.id);
      core.seedHousehold(hid);
    })();
    m = db.prepare('SELECT * FROM memberships WHERE user_id = ?').get(user.id);
    changed = true;
  }
  return { user, hid: m.household_id, changed };
}

function openDatabase(bytes) {
  const db = new SqlJsDatabase(bytes ? new SQL.Database(bytes) : new SQL.Database());
  db.pragma('foreign_keys = ON');
  return db;
}

function build(db) {
  const core = createCore(db);
  const receipts = createReceipts(db, core, { anthropicApiKey: '' });
  const { mutate } = createMutate(db, core);
  const lookup = (code) => lookupBarcode(code, { fetchImpl: (url, o) => fetch(url, { signal: o?.signal }) });
  const router = createRouter();
  const userSettings = (uid) => { try { return JSON.parse(db.prepare('SELECT settings FROM users WHERE id = ?').get(uid).settings || '{}'); } catch { return {}; } };

  const requireHousehold = (req, res, next) => {
    const user = db.prepare('SELECT id, email, name, is_admin FROM users ORDER BY created_at LIMIT 1').get();
    const m = user && db.prepare('SELECT * FROM memberships WHERE user_id = ?').get(user.id);
    if (!m) return next(new AppError(409, 'Kein Haushalt auf diesem Gerät.', { no_household: true }));
    req.user = user;
    req.hid = m.household_id;
    req.role = m.role;
    next();
  };
  const requireOwner = (req, res, next) => next();
  const pass = (req, res, next) => next();

  router.get('/api/health', (req, res) => res.json({ ok: true, local: true }));
  router.get('/api/config', (req, res) => res.json({ registration: 'local', local: true, ai_receipts: false, product_lookup: true, vapid_public_key: null }));
  router.get('/api/auth/me', requireHousehold, (req, res) => res.json({ user: { ...req.user, settings: userSettings(req.user.id) }, household_id: req.hid, role: 'owner' }));
  router.patch('/api/me', requireHousehold, (req, res) => res.json(mutate(req, () => {
    const name = req.body?.name !== undefined ? String(req.body.name).trim().slice(0, 60) : req.user.name;
    if (!name) throw new AppError(400, 'Bitte einen Namen angeben.');
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
    return { ok: true };
  })));
  registerHouseholdRoutes(router, {
    db, core, receipts, lookup, mutate, requireHousehold, requireOwner, aiEnabled: () => false, parseImage: pass, parseText: pass,
  });
  router.all('/api/*', (req, res, next) => next(notFound('Diese Funktion gibt es im Handy-Modus nicht.')));
  return { core, receipts, router };
}

async function load() {
  const rec = await readDatabase();
  const db = openDatabase(rec.bytes);
  const migrated = migrate(db);
  const parts = build(db);
  const profile = ensureProfile(db, parts.core);
  ctx = { db, gen: rec.gen || 0, ...parts };
  if (!rec.bytes || migrated || profile.changed) await save();
  requestPersistence();
}

/** Speichert die Datenbank; schlägt das fehl, wird der letzte gespeicherte Stand wiederhergestellt. */
async function save() {
  const bytes = ctx.db.export();
  const gen = ctx.gen + 1;
  try {
    await writeDatabase(bytes, gen);
  } catch (e) {
    await reloadFromDisk().catch(() => {});
    throw new AppError(507, `Die Änderung konnte nicht auf dem Gerät gespeichert werden (${e?.message || e}). Sie wurde nicht übernommen.`);
  }
  ctx.gen = gen;
  channel?.postMessage({ type: 'saved', gen });
  queueMicrotask(() => listeners.forEach((f) => f({ type: 'saved', gen })));
}

async function reloadFromDisk() {
  const rec = await readDatabase();
  ctx.db.replace(rec.bytes ? new SQL.Database(rec.bytes) : new SQL.Database());
  ctx.gen = rec.gen || 0;
}

let ready = null;
export function init() {
  if (!ready) {
    ready = (async () => {
      SQL = await initSqlJs({ locateFile: () => wasmUrl });
      await withLock(load);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const totalChanges = () => ctx.db.prepare('SELECT total_changes() AS n').get().n;

async function readBody(init) {
  const b = init?.body;
  if (b === undefined || b === null) return undefined;
  const type = String(new Headers(init.headers).get('Content-Type') || '');
  if (b instanceof Blob) return new Uint8Array(await b.arrayBuffer());
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  if (typeof b === 'string') {
    if (type.includes('json')) { try { return JSON.parse(b); } catch { throw new AppError(400, 'Ungültige Daten.'); } }
    return b;
  }
  return b;
}

function errorResponse(err) {
  if (err instanceof AppError) return { status: err.status, body: { error: err.message, details: err.details } };
  if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
    console.warn('[db]', err.message);
    return { status: 409, body: { error: 'Die Änderung verletzt eine Datenregel (z. B. doppelter Barcode oder negativer Bestand).' } };
  }
  console.error(err);
  return { status: 500, body: { error: 'Interner Fehler. Bitte erneut versuchen.' } };
}

/** fetch-Ersatz für /api-Adressen im Handy-Modus. Liefert eine echte Response. */
export async function localFetch(url, init = {}) {
  await init_();
  const u = new URL(url, location.href);
  const method = String(init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers || {});
  const body = await readBody(init);
  const out = await withLock(async () => {
    if ((await readGeneration()) !== ctx.gen) await reloadFromDisk(); // anderer Tab hat gespeichert
    const before = totalChanges();
    let result;
    try {
      result = await ctx.router.handle({ method, path: u.pathname.replace(/^.*?(\/api\/)/, '/api/'), query: Object.fromEntries(u.searchParams), headers, body });
    } catch (e) {
      result = errorResponse(e);
    }
    if (totalChanges() !== before) {
      try { await save(); } catch (e) { result = errorResponse(e); }
    }
    return result;
  });
  const h = new Headers(out.headers || {});
  let payload = null;
  if (out.body !== undefined && out.body !== null) {
    if (typeof out.body === 'string' || out.body instanceof Uint8Array) payload = out.body;
    else { payload = JSON.stringify(out.body); h.set('Content-Type', 'application/json'); }
  }
  return new Response(out.status === 304 ? null : payload, { status: out.status || 200, headers: h });
}
const init_ = init;

