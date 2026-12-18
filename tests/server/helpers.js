// Testhilfen: startet einen echten Server auf einem freien Port mit eigener Datenbank
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../../server/app.js';

export async function startServer(overrides = {}, deps = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh-test-'));
  const config = {
    port: 0, host: '127.0.0.1', dataDir, publicDir: path.join(dataDir, 'none'), appUrl: 'http://localhost',
    registration: 'invite', secureCookies: false, sessionDays: 30, trustProxy: false,
    anthropicApiKey: '', claudeBaseUrl: undefined, receiptModel: 'claude-opus-5-5', receiptEffort: 'medium',
    productLookup: false, backupHour: 3, backupKeep: 3, vapidSubject: 'mailto:test@example.invalid', timezone: 'Europe/Berlin', schedulers: false,
    ...overrides,
  };
  const ctx = createApp(config, { lookupBarcode: async () => null, ...deps });
  const server = await new Promise((r) => { const s = ctx.app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    ...ctx, base,
    async close() { await new Promise((r) => server.close(r)); server.closeAllConnections?.(); ctx.db.close(); fs.rmSync(dataDir, { recursive: true, force: true }); },
  };
}

/** Einfacher API-Client mit Cookie-Speicher (wie ein Gerät/Browser) */
export function client(base) {
  let cookie = '';
  async function req(method, url, body, { headers = {}, raw = false, idem } = {}) {
    const h = { 'X-Requested-With': 'vorratsheld', ...headers };
    if (cookie) h.Cookie = cookie;
    if (idem) h['Idempotency-Key'] = idem;
    let payload;
    if (body instanceof Buffer) payload = body;
    else if (typeof body === 'string') payload = body;
    else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const r = await fetch(base + url, { method, headers: h, body: payload });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    if (raw) return r;
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  }
  return {
    get: (u, o) => req('GET', u, undefined, o),
    post: (u, b, o) => req('POST', u, b, o),
    patch: (u, b, o) => req('PATCH', u, b, o),
    del: (u, b, o) => req('DELETE', u, b, o),
    req,
    get cookie() { return cookie; },
  };
}

export const key = () => crypto.randomUUID();

export async function setupHousehold(base) {
  const a = client(base);
  const r = await a.post('/api/auth/register', { name: 'Anna', email: 'anna@example.org', password: 'geheim1234', household_name: 'Familie Test' });
  if (r.status !== 201) throw new Error(JSON.stringify(r));
  const st = (await a.get('/api/state')).data;
  return { a, st };
}
