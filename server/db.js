// Datenbankzugriff (SQLite über better-sqlite3, synchron und transaktionssicher)
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

// Nur für Tests: DB_DRIVER=sqljs führt den Server mit der WebAssembly-Datenbank des Handy-Modus aus
// (gleicher Adapter wie im Browser), damit beide Varianten mit denselben Tests geprüft werden.
const SQLJS = process.env.DB_DRIVER === 'sqljs' ? await (await import('sql.js')).default() : null;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  if (SQLJS) return openSqlJs();
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  migrate(db);
  return db;
}

async function openSqlJsAdapter() { return (await import('../shared/sqljsAdapter.js')).SqlJsDatabase; }
const SqlJsDatabase = SQLJS ? await openSqlJsAdapter() : null;
function openSqlJs() {
  const db = new SqlJsDatabase(new SQLJS.Database());
  db.pragma('foreign_keys = ON');
  db.backup = async (target) => fs.writeFileSync(target, db.export());
  migrate(db);
  return db;
}

function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  const dir = path.join(here, 'migrations');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(f, new Date().toISOString());
    })();
  }
}

export const newId = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);
export const sha256 = (x) => crypto.createHash('sha256').update(x).digest('hex');
