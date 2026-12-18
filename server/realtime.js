// Live-Synchronisation über Server-Sent Events: Jede Änderung erhöht die Haushaltsversion
// und benachrichtigt alle verbundenen Geräte, die daraufhin den neuen Stand laden.
export function createHub() {
  const clients = new Map(); // householdId -> Set<res>

  function subscribe(hid, req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    if (!clients.has(hid)) clients.set(hid, new Set());
    clients.get(hid).add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      clients.get(hid)?.delete(res);
    });
  }

  function publish(hid, event) {
    const set = clients.get(hid);
    if (!set) return;
    const msg = `event: change\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of set) res.write(msg);
  }

  function closeHousehold(hid) {
    for (const res of clients.get(hid) || []) res.end();
    clients.delete(hid);
  }

  return { subscribe, publish, closeHousehold, count: () => [...clients.values()].reduce((s, x) => s + x.size, 0) };
}
