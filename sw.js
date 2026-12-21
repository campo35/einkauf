// Diese Version ist eingestellt. Der Service Worker räumt den alten Offline-Cache auf
// und meldet sich ab, damit Handys die Hinweisseite statt der alten App anzeigen.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) await caches.delete(k);
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
  })());
});
