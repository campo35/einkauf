// Web-Push-Benachrichtigungen (Standard-Webpush mit VAPID, kostenlos, ohne Drittanbieterkonto).
// Funktioniert auf Android (Chrome/Firefox/Edge) und iOS ab 16.4 bei installierter App (Home-Bildschirm).
import * as webpush from 'web-push';
import fs from 'node:fs';
import path from 'node:path';
import { fmtQty, stockSummary, expiryState } from '../../shared/logic.js';

export function createPush(db, config) {
  const file = path.join(config.dataDir, 'vapid.json');
  let keys;
  if (fs.existsSync(file)) keys = JSON.parse(fs.readFileSync(file, 'utf8'));
  else {
    keys = webpush.generateVAPIDKeys();
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  }
  webpush.setVapidDetails(config.vapidSubject, keys.publicKey, keys.privateKey);

  const userSettings = (u) => { try { return JSON.parse(u.settings || '{}'); } catch { return {}; } };

  async function sendToUser(userId, payload) {
    const subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId);
    let sent = 0;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys) }, JSON.stringify(payload), { TTL: 3600 * 12 });
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(s.endpoint);
        else console.warn('[push] Fehler:', e.statusCode || e.message);
      }
    }
    return sent;
  }

  /** Sofortmeldung "Bestand niedrig" an alle Mitglieder, die das wünschen. */
  async function notifyLowStock(events) {
    for (const ev of events) {
      const members = db.prepare('SELECT u.* FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.household_id = ?').all(ev.hid);
      const body = ev.autoAdded
        ? `${ev.product.name}: nur noch ${fmtQty(ev.total, ev.product.unit)} – wurde automatisch auf die Einkaufsliste gesetzt.`
        : ev.onList ? `${ev.product.name}: nur noch ${fmtQty(ev.total, ev.product.unit)} (steht bereits auf der Liste).`
          : `${ev.product.name}: nur noch ${fmtQty(ev.total, ev.product.unit)} (Mindestbestand ${fmtQty(ev.product.min_stock, ev.product.unit)}). Zur Einkaufsliste hinzufügen?`;
      for (const u of members) {
        if (userSettings(u).push_low_stock === false) continue;
        await sendToUser(u.id, { title: 'Bestand niedrig', body, tag: `low-${ev.product.id}`, url: '/#/dashboard',
          actions: ev.autoAdded || ev.onList ? [] : [{ action: `add:${ev.product.id}`, title: 'Zur Liste' }] });
      }
    }
  }

  /** Tägliche Erinnerung (zur eingestellten Uhrzeit): niedrige Bestände und ablaufende Produkte. */
  async function dailyReminders(nowDate = new Date()) {
    const hour = Number(new Intl.DateTimeFormat('de-DE', { hour: 'numeric', hour12: false, timeZone: config.timezone }).format(nowDate));
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: config.timezone }).format(nowDate);
    const users = db.prepare(`SELECT u.*, m.household_id FROM users u JOIN memberships m ON m.user_id = u.id
                              WHERE EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`).all();
    let sent = 0;
    for (const u of users) {
      const s = userSettings(u);
      if (!s.daily_reminder) continue;
      if (Number(s.reminder_hour ?? 18) !== hour) continue;
      const already = db.prepare('SELECT 1 FROM notification_log WHERE user_id = ? AND kind = ? AND day = ?').get(u.id, 'daily', day);
      if (already) continue;
      const products = db.prepare('SELECT * FROM products WHERE household_id = ? AND archived = 0').all(u.household_id);
      const lots = db.prepare('SELECT * FROM stock_lots WHERE household_id = ?').all(u.household_id);
      const sum = stockSummary(lots);
      const low = products.filter((p) => p.min_stock > 0 && (sum.get(p.id)?.total || 0) < p.min_stock);
      const exp = lots.filter((l) => ['expired', 'soon'].includes(expiryState(l.best_before, day, 3)));
      if (!low.length && !exp.length) continue;
      const parts = [];
      if (low.length) parts.push(`${low.length} Produkt${low.length > 1 ? 'e' : ''} unter Mindestbestand: ${low.slice(0, 4).map((p) => p.name).join(', ')}${low.length > 4 ? ' …' : ''}`);
      if (exp.length) {
        const names = [...new Set(exp.map((l) => products.find((p) => p.id === l.product_id)?.name).filter(Boolean))];
        parts.push(`Bald ablaufend: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ' …' : ''}`);
      }
      db.prepare('INSERT OR IGNORE INTO notification_log (user_id, kind, day) VALUES (?,?,?)').run(u.id, 'daily', day);
      sent += await sendToUser(u.id, { title: 'Vorratsheld – Erinnerung', body: parts.join('\n'), tag: 'daily', url: '/#/dashboard' });
    }
    return sent;
  }

  return { publicKey: keys.publicKey, sendToUser, notifyLowStock, dailyReminders };
}
