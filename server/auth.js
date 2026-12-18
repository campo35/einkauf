// Anmeldung: Passwörter mit scrypt, Sitzungen als zufälliges Token im HttpOnly-Cookie
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { newId, sha256 } from './db.js';
import { AppError } from './errors.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'vh_session';

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const key = await scrypt(pw, Buffer.from(salt, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const ref = Buffer.from(hash, 'base64');
  return ref.length === key.length && crypto.timingSafeEqual(ref, key);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new AppError(400, 'Das Passwort braucht mindestens 8 Zeichen.');
  if (pw.length > 200) throw new AppError(400, 'Das Passwort ist zu lang.');
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function createSessions(db, config) {
  const ins = db.prepare('INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES (?,?,?,?)');
  const get = db.prepare(`SELECT s.*, u.email, u.name, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`);
  const del = db.prepare('DELETE FROM sessions WHERE id = ?');
  const extend = db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?');
  const maxAge = config.sessionDays * 86400;

  const cookie = (token, age) => [
    `${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${age}`, config.secureCookies ? 'Secure' : '',
  ].filter(Boolean).join('; ');

  return {
    start(res, userId, userAgent) {
      const token = crypto.randomBytes(32).toString('base64url');
      ins.run(sha256(token), userId, new Date(Date.now() + maxAge * 1000).toISOString(), String(userAgent || '').slice(0, 200));
      res.setHeader('Set-Cookie', cookie(token, maxAge));
    },
    end(req, res) {
      const t = parseCookies(req.headers.cookie)[COOKIE];
      if (t) del.run(sha256(t));
      res.setHeader('Set-Cookie', cookie('', 0));
    },
    /** Middleware: setzt req.user, wenn eine gültige Sitzung besteht (rollierende Verlängerung). */
    middleware(req, res, next) {
      const t = parseCookies(req.headers.cookie)[COOKIE];
      if (t) {
        const id = sha256(t);
        const s = get.get(id);
        if (s && s.expires_at > new Date().toISOString()) {
          req.user = { id: s.user_id, email: s.email, name: s.name, is_admin: !!s.is_admin };
          req.sessionId = id;
          // Verlängern, wenn weniger als die Hälfte der Laufzeit übrig ist
          if (Date.parse(s.expires_at) - Date.now() < (maxAge * 1000) / 2) {
            extend.run(new Date(Date.now() + maxAge * 1000).toISOString(), id);
            res.setHeader('Set-Cookie', cookie(t, maxAge));
          }
        } else if (s) del.run(id);
      }
      next();
    },
  };
}

/** Einfache Bremse gegen Passwort-Raten (pro IP und E-Mail). */
export function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 10 } = {}) {
  const hits = new Map();
  return (key) => {
    const t = Date.now();
    const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
    arr.push(t);
    hits.set(key, arr);
    if (hits.size > 10000) hits.clear();
    if (arr.length > max) throw new AppError(429, 'Zu viele Versuche. Bitte in einigen Minuten erneut versuchen.');
  };
}

export function inviteCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...crypto.randomBytes(8)].map((b) => A[b % A.length]).join('');
}

export { newId };
