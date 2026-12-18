// Verwaltung auf der Kommandozeile:
//   node server/admin.js reset-password <email> <neues-passwort>
//   node server/admin.js backup
//   node server/admin.js users
import path from 'node:path';
import { config } from './config.js';
import { openDb } from './db.js';
import { hashPassword, validatePassword } from './auth.js';
import { createBackups } from './services/backup.js';

const [cmd, ...args] = process.argv.slice(2);
const db = openDb(path.join(config.dataDir, 'vorratsheld.sqlite'));
try {
  if (cmd === 'reset-password') {
    const [email, pw] = args;
    validatePassword(pw);
    const r = db.prepare('UPDATE users SET password_hash = ? WHERE email = ?').run(await hashPassword(pw), String(email).toLowerCase());
    if (!r.changes) throw new Error('Kein Konto mit dieser E-Mail.');
    db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)').run(String(email).toLowerCase());
    console.log('Passwort geändert.');
  } else if (cmd === 'backup') {
    console.log('Sicherung:', await createBackups(db, config).run());
  } else if (cmd === 'users') {
    console.table(db.prepare(`SELECT u.email, u.name, u.is_admin, h.name AS haushalt, m.role FROM users u
      LEFT JOIN memberships m ON m.user_id = u.id LEFT JOIN households h ON h.id = m.household_id`).all());
  } else {
    console.log('Befehle: reset-password <email> <passwort> | backup | users');
  }
} catch (e) {
  console.error('Fehler:', e.message);
  process.exitCode = 1;
} finally {
  db.close();
}
