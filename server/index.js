// Startpunkt: Server, geplante Aufgaben (Datensicherung, Erinnerungen, Aufräumen)
import { config } from './config.js';
import { createApp } from './app.js';
import { shutdownOcr } from './services/ocr.js';

const ctx = createApp(config);
const server = ctx.app.listen(config.port, config.host, () => {
  console.log(`Vorratsheld läuft auf ${config.host}:${config.port} (Daten: ${config.dataDir})`);
  console.log(`KI-Kassenbonerkennung: ${ctx.receipts.aiEnabled() ? `aktiv (${config.receiptModel})` : 'aus – lokale OCR wird verwendet'}`);
});

const timers = [];
if (config.schedulers) {
  const tick = async () => {
    try {
      const hourNow = Number(new Intl.DateTimeFormat('de-DE', { hour: 'numeric', hour12: false, timeZone: config.timezone }).format(new Date()));
      const age = ctx.backups.lastAgeHours();
      if ((hourNow === config.backupHour && age > 20) || age > 26) {
        const f = await ctx.backups.run();
        console.log('[backup] erstellt:', f);
      }
      await ctx.push.dailyReminders();
      ctx.db.prepare("DELETE FROM sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
      ctx.db.prepare("DELETE FROM idempotency_keys WHERE created_at < datetime('now', '-14 days')").run();
      ctx.db.prepare("DELETE FROM password_resets WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
      ctx.db.prepare("DELETE FROM notification_log WHERE day < date('now', '-30 days')").run();
      ctx.db.prepare("UPDATE receipts SET status = 'discarded' WHERE status = 'draft' AND created_at < datetime('now', '-14 days')").run();
    } catch (e) {
      console.error('[zeitplan]', e);
    }
  };
  timers.push(setInterval(tick, 10 * 60 * 1000));
  setTimeout(tick, 15000);
}

function shutdown() {
  console.log('Beende …');
  timers.forEach(clearInterval);
  server.close();
  shutdownOcr().finally(() => { ctx.db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
