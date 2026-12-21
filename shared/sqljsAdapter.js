// SQLite im Browser (sql.js/WebAssembly) mit derselben Programmierschnittstelle wie better-sqlite3.
// Damit läuft exakt derselbe Fachkern (Buchungen, Prüfungen, Transaktionen) auf dem Server und im Handy-Modus.
// Unterstützt: prepare().get/all/run (Positions- und @Namensparameter), transaction() mit Verschachtelung
// (Savepoints), exec, pragma, export. Die zugrunde liegende Datenbank lässt sich austauschen (replace),
// vorbereitete Anweisungen werden dann automatisch neu übersetzt.

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array) && !(v instanceof ArrayBuffer);

function toValue(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  return v;
}

function bindArgs(args) {
  if (args.length === 1 && isPlainObject(args[0])) {
    const o = {};
    for (const [k, v] of Object.entries(args[0])) o[`@${k}`] = toValue(v);
    return o;
  }
  return args.flat().map(toValue);
}

function mapError(e) {
  const msg = String(e?.message || e);
  if (/constraint failed/i.test(msg)) {
    const err = new Error(msg);
    const kind = msg.match(/(CHECK|UNIQUE|NOT NULL|FOREIGN KEY|PRIMARY KEY) constraint failed/i)?.[1];
    err.code = kind ? `SQLITE_CONSTRAINT_${kind.toUpperCase().replace(' ', '')}` : 'SQLITE_CONSTRAINT';
    return err;
  }
  return e instanceof Error ? e : new Error(msg);
}

export class SqlJsDatabase {
  /** @param sqlDb eine geöffnete sql.js-Datenbank */
  constructor(sqlDb) {
    this.raw = sqlDb;
    this.epoch = 0;
    this.depth = 0;
    this.open = true;
    this.settings = [];
    this.cache = new Map(); // übersetzte Anweisungen je SQL-Text (werden bei replace/export verworfen)
  }

  compiled(sql) {
    let s = this.cache.get(sql);
    if (!s) {
      try { s = this.raw.prepare(sql); } catch (e) { throw mapError(e); }
      this.cache.set(sql, s);
    }
    return s;
  }

  resetCache() { this.cache = new Map(); this.epoch++; }

  /** Tauscht die Datenbank aus (z. B. nach Änderung in einem anderen Tab). Alte Anweisungen werden verworfen. */
  replace(sqlDb) {
    const old = this.raw;
    this.raw = sqlDb;
    this.resetCache();
    this.depth = 0;
    try { old.close(); } catch { /* bereits geschlossen */ }
    this.reapply();
  }

  reapply() { for (const p of this.settings) this.raw.exec(`PRAGMA ${p}`); }

  prepare(sql) {
    return new Statement(this, sql);
  }

  exec(sql) {
    try { this.raw.exec(sql); } catch (e) { throw mapError(e); }
    return this;
  }

  pragma(text) {
    if (text.includes('=') && !this.settings.includes(text)) this.settings.push(text);
    return this.prepare(`PRAGMA ${text}`).all();
  }

  transaction(fn) {
    const self = this;
    return function tx(...args) {
      const level = self.depth;
      const sp = `sp${level}`;
      self.raw.exec(level === 0 ? 'BEGIN' : `SAVEPOINT ${sp}`);
      self.depth++;
      try {
        const r = fn.apply(this, args);
        self.depth--;
        self.raw.exec(level === 0 ? 'COMMIT' : `RELEASE ${sp}`);
        return r;
      } catch (e) {
        self.depth--;
        try { self.raw.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`); } catch { /* Transaktion bereits beendet */ }
        throw e;
      }
    };
  }

  get inTransaction() { return this.depth > 0; }

  /** Datenbank als Datei (Uint8Array). sql.js öffnet die Datenbank dabei neu: Anweisungen und Pragmas werden erneuert. */
  export() {
    if (this.depth > 0) throw new Error('Export während einer Transaktion ist nicht möglich.');
    const bytes = this.raw.export();
    this.resetCache();
    this.reapply();
    return bytes;
  }

  close() {
    if (!this.open) return;
    this.cache = new Map();
    this.open = false;
    try { this.raw.close(); } catch { /* egal */ }
  }
}

class Statement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.compile(); // Syntaxfehler sofort melden (wie better-sqlite3)
  }

  compile() { return this.db.compiled(this.sql); }

  execute(args, onRow) {
    const s = this.compile();
    try {
      s.bind(bindArgs(args));
      while (s.step()) if (onRow(s.getAsObject()) === false) break;
    } catch (e) {
      throw mapError(e);
    } finally {
      s.reset();
    }
  }

  get(...args) {
    let row;
    this.execute(args, (r) => { row = r; return false; });
    return row;
  }

  all(...args) {
    const rows = [];
    this.execute(args, (r) => { rows.push(r); });
    return rows;
  }

  run(...args) {
    this.execute(args, () => {});
    const changes = this.db.raw.getRowsModified();
    let lastInsertRowid = 0;
    try { lastInsertRowid = this.db.raw.exec('SELECT last_insert_rowid()')[0]?.values[0][0] ?? 0; } catch { /* egal */ }
    return { changes, lastInsertRowid };
  }
}
