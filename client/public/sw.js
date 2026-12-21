// Service Worker: Offline-Nutzung der App, zuletzt geladener Datenstand offline lesbar (Server-Betrieb),
// komplette App offline (Handy-Modus), Push-Benachrichtigungen (Server-Betrieb).
// Alle Pfade gelten relativ zum Ordner der App (z. B. "/" auf dem eigenen Server, "/einkauf/" auf GitHub Pages).
const VERSION = 'vh-__BUILD__';
const BASE = new URL(self.registration.scope).pathname; // endet mit "/"
const SHELL = [BASE, `${BASE}manifest.webmanifest`, `${BASE}icon.svg`, `${BASE}icon-192.png`];

async function precacheList() {
  try {
    const r = await fetch(`${BASE}precache.json`, { cache: 'no-cache' });
    if (!r.ok) return [];
    return (await r.json()).map((f) => (f === './' ? BASE : BASE + f));
  } catch {
    return [];
  }
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    const extra = await precacheList();
    await c.addAll([...new Set([...SHELL, ...extra])]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keep = new Set([VERSION]);
    // Texterkennung (groß, ändert sich selten) über Versionen hinweg behalten
    for (const k of await caches.keys()) if (!keep.has(k) && k !== 'vh-ocr') await caches.delete(k);
    await self.clients.claim();
  })());
});

const cacheFirst = (req, cacheName) => caches.open(cacheName).then((c) => c.match(req).then((hit) => hit || fetch(req).then((r) => {
  if (r.ok) c.put(req, r.clone());
  return r;
})));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  const p = url.pathname.slice(BASE.length - 1); // Pfad ab dem App-Ordner, beginnt mit "/"
  if (p === '/api/events') return;
  if (p === '/api/state') {
    // Netz zuerst, bei Funkloch der zuletzt bekannte Stand
    e.respondWith(fetch(req).then((r) => {
      if (r.ok) { const c = r.clone(); caches.open(VERSION).then((x) => x.put(`${BASE}api/state`, c)); }
      return r;
    }).catch(() => caches.match(`${BASE}api/state`).then((r) => r || new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } }))));
    return;
  }
  if (p.startsWith('/api/')) return;
  if (p.startsWith('/ocr/')) { e.respondWith(cacheFirst(req, 'vh-ocr')); return; }
  if (p.startsWith('/assets/')) { e.respondWith(cacheFirst(req, VERSION)); return; }
  // App-Seiten: Netz zuerst (immer aktuell), bei fehlendem oder sehr langsamem Netz aus dem Speicher
  const key = req.mode === 'navigate' ? BASE : req;
  e.respondWith((async () => {
    const cached = await caches.match(key);
    const net = fetch(req).then((r) => {
      if (r.ok) { const c = r.clone(); caches.open(VERSION).then((x) => x.put(key, c)); }
      return r;
    });
    if (!cached) return net.catch(() => caches.match(BASE));
    const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), 4000));
    return Promise.race([net.catch(() => cached), timeout]);
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'Vorratsheld', body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Vorratsheld', {
    body: d.body || '', tag: d.tag, icon: `${BASE}icon-192.png`, badge: `${BASE}icon-192.png`, data: { url: d.url || BASE }, actions: d.actions || [],
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || BASE;
  const act = e.action || '';
  e.waitUntil((async () => {
    if (act.startsWith('add:')) {
      await fetch(`${BASE}api/recommendations/${encodeURIComponent(act.slice(4))}/add`, {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'vorratsheld' }, body: '{}',
      }).catch(() => {});
    }
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { c.navigate?.(url); return c.focus(); } }
    return self.clients.openWindow(url);
  })());
});
