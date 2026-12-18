// Zentrale Konfiguration über Umgebungsvariablen (siehe .env.example)
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|ja|on)$/i.test(v));

export const config = {
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  dataDir: path.resolve(env.DATA_DIR || path.join(here, '..', 'data')),
  publicDir: path.resolve(env.PUBLIC_DIR || path.join(here, '..', 'dist')),
  appUrl: (env.APP_URL || 'http://localhost:3000').replace(/\/$/, ''),
  // "invite": Nach dem ersten Konto ist eine Registrierung nur mit Einladungscode möglich. "open": jeder darf.
  registration: env.REGISTRATION === 'open' ? 'open' : 'invite',
  secureCookies: bool(env.SECURE_COOKIES, (env.APP_URL || '').startsWith('https://')),
  sessionDays: Number(env.SESSION_DAYS || 60),
  trustProxy: bool(env.TRUST_PROXY, true),
  // Anmelde-/Registrierungsversuche je IP bzw. E-Mail pro 15 Minuten (Schutz vor Passwort-Raten)
  loginRateLimit: Math.max(1, Number(env.LOGIN_RATE_LIMIT) || 10),
  // KI-Kassenbonerkennung (Claude). Ohne Schlüssel wird lokale OCR (Tesseract) verwendet.
  anthropicApiKey: env.ANTHROPIC_API_KEY || '',
  claudeBaseUrl: env.CLAUDE_BASE_URL || undefined,
  receiptModel: env.RECEIPT_AI_MODEL || 'claude-opus-5-5',
  receiptEffort: env.RECEIPT_AI_EFFORT || 'medium',
  // Produktdatenbank (Open Food Facts & Co.)
  productLookup: bool(env.PRODUCT_LOOKUP, true),
  // Datensicherung
  backupHour: Number(env.BACKUP_HOUR ?? 3),
  backupKeep: Number(env.BACKUP_KEEP || 14),
  // Web-Push
  vapidSubject: env.VAPID_SUBJECT || 'mailto:admin@example.invalid',
  timezone: env.TZ_APP || 'Europe/Berlin',
  schedulers: bool(env.SCHEDULERS, true),
};
