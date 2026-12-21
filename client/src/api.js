// Verbindung zum Server: jede Änderung erhält einen eindeutigen Schlüssel (keine Doppelbuchungen,
// auch nicht bei Wiederholung). Ohne Netz werden Änderungen zwischengespeichert und später übertragen.
import { HANDY } from './mode.js';

const OUTBOX = 'vh-outbox-v1';
// Handy-Modus: /api-Anfragen beantwortet die Datenbank im Browser (kein Netz nötig)
const doFetch = HANDY ? (url, init) => import('./local/backend.js').then((m) => m.localFetch(url, init)) : (url, init) => fetch(url, init);

export class ApiError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

async function request(method, url, body, { key, headers = {}, raw } = {}) {
  const h = { 'X-Requested-With': 'vorratsheld', ...headers };
  let payload = body;
  if (body !== undefined && !(body instanceof Blob) && typeof body !== 'string') { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  if (key) h['Idempotency-Key'] = key;
  const r = await doFetch(url, { method, headers: h, body: payload, credentials: 'same-origin' });
  if (raw) return r;
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new ApiError(r.status, data?.error || `Fehler ${r.status}`, data?.details);
  return data;
}

export const api = {
  get: (url, o) => request('GET', url, undefined, o),
  post: (url, body, o) => request('POST', url, body ?? {}, { key: uuid(), ...o }),
  patch: (url, body, o) => request('PATCH', url, body ?? {}, { key: uuid(), ...o }),
  del: (url, body, o) => request('DELETE', url, body, { key: uuid(), ...o }),
  raw: request,
};

/* ---------- Offline-Warteschlange ---------- */
const listeners = new Set();
export const outbox = {
  read() { try { return JSON.parse(localStorage.getItem(OUTBOX) || '[]'); } catch { return []; } },
  write(list) { try { localStorage.setItem(OUTBOX, JSON.stringify(list)); } catch { /* voll */ } listeners.forEach((f) => f(list.length)); },
  push(entry) { const l = outbox.read(); l.push(entry); outbox.write(l); },
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
};

/**
 * Schreibende Anfrage, die bei fehlendem Netz in die Warteschlange geht (für Liste, Verbrauch usw.).
 * Der Schlüssel bleibt gleich – kommt die Anfrage doch noch an, wird sie nicht doppelt gebucht.
 */
export async function send(method, url, body, { queue = true } = {}) {
  const key = uuid();
  try {
    return await request(method, url, body, { key });
  } catch (e) {
    if (queue && !HANDY && e instanceof TypeError) { // Netzwerkfehler
      outbox.push({ method, url, body, key, at: Date.now() });
      return { queued: true };
    }
    throw e;
  }
}

let flushing = false;
export async function flushOutbox(onError) {
  if (flushing || !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (;;) {
      const [next] = outbox.read();
      if (!next) break;
      try {
        await request(next.method, next.url, next.body, { key: next.key });
        sent++;
      } catch (e) {
        if (e instanceof TypeError) break; // immer noch offline
        onError?.(e, next); // fachlicher Fehler (z. B. Bestand reicht nicht) – verwerfen und melden
      }
      outbox.write(outbox.read().filter((x) => x.key !== next.key));
    }
  } finally {
    flushing = false;
  }
  return sent;
}
