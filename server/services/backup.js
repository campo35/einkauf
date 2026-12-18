// Automatische Datensicherung: tägliche, konsistente Kopie der SQLite-Datenbank (Online-Backup),
// rotierend (Standard: 14 Stände). Zusätzlich kann jeder Haushalt seine Daten als JSON/CSV exportieren.
import fs from 'node:fs';
import path from 'node:path';

export function createBackups(db, config) {
  const dir = path.join(config.dataDir, 'backups');

  async function run() {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = path.join(dir, `vorratsheld-${stamp}.sqlite`);
    await db.backup(file);
    const files = list();
    for (const f of files.slice(config.backupKeep)) fs.rmSync(path.join(dir, f.name), { force: true });
    return file;
  }

  function list() {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite'))
      .map((name) => { const s = fs.statSync(path.join(dir, name)); return { name, size: s.size, created_at: s.mtime.toISOString() }; })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  function lastAgeHours() {
    const l = list()[0];
    return l ? (Date.now() - Date.parse(l.created_at)) / 3600000 : Infinity;
  }

  return { run, list, lastAgeHours, dir };
}
