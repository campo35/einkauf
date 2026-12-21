// Dauerhafte Speicherung der Datenbank auf dem Gerät (IndexedDB). Jede Änderung wird vollständig und
// mit "strict"-Haltbarkeit geschrieben, bevor die App sie als erledigt meldet. Eine Generationsnummer
// erkennt, ob ein anderer Tab/Fenster der App inzwischen gespeichert hat.
const DB_NAME = 'vorratsheld-handy';
const STORE = 'files';

let dbPromise = null;
function idb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error || new Error('Gerätespeicher nicht verfügbar.'));
      r.onblocked = () => reject(new Error('Gerätespeicher ist blockiert. Bitte andere Fenster der App schließen.'));
    }).catch((e) => { dbPromise = null; throw e; });
  }
  return dbPromise;
}

function tx(mode, fn) {
  return idb().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
    const store = t.objectStore(STORE);
    let result;
    fn(store, (v) => { result = v; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error('Speichern auf dem Gerät fehlgeschlagen.'));
    t.onabort = () => reject(t.error || new Error('Speichern auf dem Gerät abgebrochen (Speicher voll?).'));
  }));
}

/** Liest die gespeicherte Generation (schnell, ohne die Datenbank selbst). */
export function readGeneration() {
  return tx('readonly', (s, done) => { const r = s.get('gen'); r.onsuccess = () => done(r.result ?? 0); });
}

/** Liest Datenbankdatei und Generation. */
export function readDatabase() {
  return tx('readonly', (s, done) => {
    const out = {};
    const a = s.get('db'); a.onsuccess = () => { out.bytes = a.result || null; };
    const b = s.get('gen'); b.onsuccess = () => { out.gen = b.result ?? 0; done(out); };
  });
}

/** Schreibt Datenbankdatei und neue Generation in einem Schritt. */
export function writeDatabase(bytes, gen) {
  return tx('readwrite', (s) => {
    s.put(bytes, 'db');
    s.put(gen, 'gen');
    s.put(new Date().toISOString(), 'saved_at');
  });
}

export function readValue(key) {
  return tx('readonly', (s, done) => { const r = s.get(key); r.onsuccess = () => done(r.result); });
}
export function writeValue(key, value) {
  return tx('readwrite', (s) => { s.put(value, key); });
}

/** Sperre über alle Tabs/Fenster der App: Änderungen laufen nacheinander, nie gleichzeitig. */
let localQueue = Promise.resolve();
export function withLock(fn) {
  if (navigator.locks?.request) return navigator.locks.request('vorratsheld-db', fn);
  const run = localQueue.then(fn, fn);
  localQueue = run.catch(() => {});
  return run;
}

/** Bittet den Browser, die Daten nicht bei Speicherknappheit zu löschen. */
export async function requestPersistence() {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

export async function storageInfo() {
  const info = { persisted: null, usage: null, quota: null };
  try { info.persisted = await navigator.storage?.persisted?.(); } catch { /* unbekannt */ }
  try { const e = await navigator.storage?.estimate?.(); info.usage = e?.usage ?? null; info.quota = e?.quota ?? null; } catch { /* unbekannt */ }
  return info;
}
