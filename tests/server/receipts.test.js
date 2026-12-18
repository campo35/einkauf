// Kassenbon-Erkennung: lokale OCR mit echtem Bonfoto und KI-Pfad (Claude-SDK gegen einen lokalen Test-Endpunkt)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, setupHousehold, key } from './helpers.js';
import { stockSummary } from '../../shared/logic.js';
import { shutdownOcr } from '../../server/services/ocr.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const photo = fs.readFileSync(path.join(here, '..', 'fixtures', 'receipt-rewe.jpg'));

after(() => shutdownOcr());

test('Bon per OCR: erkennen, zuordnen, bestätigen, Inventar aktualisieren, Doppelerfassung verhindern', async () => {
  const srv = await startServer();
  try {
    const { a, st } = await setupHousehold(srv.base);
    const fridge = st.locations.find((l) => l.kind === 'fridge').id;
    const milk = (await a.post('/api/products', { name: 'Milch', unit: 'Pck', quantity: 1, location_id: fridge, initial_type: 'correction' })).data;
    await a.post(`/api/lists/${st.lists[0].id}/items`, { name: 'Milch', quantity: 2 });
    await a.post(`/api/lists/${st.lists[0].id}/items`, { name: 'Kaffee' });

    const r = await a.req('POST', '/api/receipts', photo, { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const d = r.data;
    assert.equal(d.engine, 'ocr');
    assert.equal(d.store_name, 'REWE');
    assert.equal(d.purchased_at, '2026-12-12');
    assert.equal(d.total, 20.1);
    const names = d.items.map((i) => i.generic_name);
    assert.deepEqual(names, ['Milch', 'Bananen', 'Joghurt Natur', 'Kaffee Crema', 'Mineralwasser']);
    const m = d.items[0];
    assert.equal(m.product_id, milk.id, 'Milch wird dem vorhandenen Produkt zugeordnet');
    const water = d.items.find((i) => i.generic_name === 'Mineralwasser');
    assert.equal(water.status, 'new');
    assert.equal(water.quantity, 6);
    assert.equal(water.new_product.unit, 'Fl');
    const coffee = d.items.find((i) => i.generic_name === 'Kaffee Crema');
    assert.equal(coffee.total_price, 10.99, 'Preisvorteil wird abgezogen');

    // Erneutes Hochladen desselben Fotos liefert denselben Entwurf (keine doppelte Auswertung)
    const again = await a.req('POST', '/api/receipts', photo, { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(again.data.id, d.id);

    const cabinet = st.locations.find((l) => l.kind === 'cabinet').id;
    const items = d.items.map((i) => ({ ...i, location_id: i.location_id || cabinet }));
    // Kaffee bewusst dem Produkt "Kaffee" zuordnen, das neu angelegt wird
    items.find((i) => i.generic_name === 'Kaffee Crema').new_product.name = 'Kaffee';
    items.find((i) => i.generic_name === 'Kaffee Crema').status = 'new';
    items.find((i) => i.generic_name === 'Kaffee Crema').product_id = null;
    const k = key();
    const c = await a.post(`/api/receipts/${d.id}/confirm`, { items }, { idem: k });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    const s = (await a.get('/api/state')).data;
    const sum = stockSummary(s.lots);
    assert.equal(sum.get(milk.id).total, 2);
    const w = s.products.find((p) => p.name === 'Mineralwasser');
    assert.equal(sum.get(w.id).total, 6);
    assert.equal(w.last_price, 0.49);
    // Listeneinträge wurden durch den Einkauf erledigt
    assert.equal(s.items.filter((i) => !i.checked).length, 0, JSON.stringify(s.items));
    assert.equal(s.recent_purchases[0].source, 'receipt');

    // Zweite Bestätigung desselben Bons: abgelehnt
    const c2 = await a.post(`/api/receipts/${d.id}/confirm`, { items });
    assert.equal(c2.status, 409);
    // Gleiches Foto erneut: abgelehnt
    const dup = await a.req('POST', '/api/receipts', photo, { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(dup.status, 409);
    assert.match(dup.data.error, /bereits/);
    // Neu fotografierter, inhaltlich gleicher Bon (anderes Bild): Hinweis + Sperre beim Buchen
    const photo2 = Buffer.concat([photo.subarray(0, photo.length - 2), Buffer.from([0x00]), photo.subarray(photo.length - 2)]);
    const r2 = await a.req('POST', '/api/receipts', photo2, { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(r2.status, 201, JSON.stringify(r2.data));
    assert.ok(r2.data.duplicate, 'inhaltliche Dublette wird erkannt');
    const c3 = await a.post(`/api/receipts/${r2.data.id}/confirm`, { items: r2.data.items.map((i) => ({ ...i, location_id: i.location_id || cabinet })) });
    assert.equal(c3.status, 409);
    // Gelerntes Alias: "MILCH 1,5% 1L" ist jetzt fest zugeordnet
    assert.equal(r2.data.items[0].match_reason, 'gelernt');
  } finally {
    await srv.close();
  }
});

test('Bon per KI (Claude): strukturierte Antwort, Produktzuordnung, Anfrage-Parameter', async () => {
  let captured = null;
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      captured = { url: req.url, headers: req.headers, body: JSON.parse(body) };
      const catalogLine = captured.body.messages[0].content[1].text.split('\n').find((l) => l.includes('| Milch'));
      const milkId = catalogLine.split(' | ')[0];
      const out = {
        is_receipt: true, store_name: 'Lidl', purchased_at: '2026-12-15', purchased_time: '10:12', total: 5.47, notes: null,
        items: [
          { raw_text: 'Frische Vollmilch 3,5%', name: 'Frische Vollmilch 3,5 %', generic_name: 'Milch', brand: null, quantity: 2, unit: 'Pck', package_size: 1, package_unit: 'l', unit_price: 1.19, total_price: 2.38, category: 'Milch & Käse', kind: 'product', matched_product_id: milkId, match_confidence: 'high' },
          { raw_text: 'Barista Kaffeebohnen', name: 'Kaffeebohnen Barista', generic_name: 'Kaffee', brand: 'Bellarom', quantity: 1, unit: 'Pck', package_size: 1, package_unit: 'kg', unit_price: 2.84, total_price: 2.84, category: 'Getränke', kind: 'product', matched_product_id: null, match_confidence: 'none' },
          { raw_text: 'Pfand', name: 'Pfand', generic_name: 'Pfand', brand: null, quantity: 1, unit: 'Stk', package_size: null, package_unit: null, unit_price: 0.25, total_price: 0.25, category: 'Sonstiges', kind: 'deposit', matched_product_id: null, match_confidence: 'none' },
        ],
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: captured.body.model, content: [{ type: 'text', text: JSON.stringify(out) }],
        stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1500, output_tokens: 400 } }));
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const srv = await startServer({ anthropicApiKey: 'sk-ant-api03-test', claudeBaseUrl: `http://127.0.0.1:${mock.address().port}` });
  try {
    const { a, st } = await setupHousehold(srv.base);
    const fridge = st.locations.find((l) => l.kind === 'fridge').id;
    const milk = (await a.post('/api/products', { name: 'Milch', unit: 'Pck', location_id: fridge, default_location_id: fridge })).data;
    const r = await a.req('POST', '/api/receipts', photo, { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.engine, 'ai');
    assert.equal(r.data.items.length, 2, 'Pfand wird nicht als Ware gebucht');
    assert.equal(r.data.items[0].product_id, milk.id);
    assert.equal(r.data.items[0].status, 'matched');
    assert.equal(r.data.items[1].status, 'new');
    // Anfrage an Claude prüfen
    assert.match(captured.url, /^\/v1\/messages/);
    assert.equal(captured.body.model, 'claude-opus-5-5');
    assert.equal(captured.body.fallbacks, 'default');
    assert.match(captured.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
    assert.equal(captured.body.output_config.format.type, 'json_schema');
    assert.equal(captured.body.messages[0].content[0].type, 'image');
    assert.ok(captured.headers['x-api-key'] === 'sk-ant-api03-test' || captured.headers.authorization === 'Bearer sk-ant-api03-test', 'API-Schlüssel wird mitgesendet');
    const c = await a.post(`/api/receipts/${r.data.id}/confirm`, { items: r.data.items.map((i) => ({ ...i, location_id: i.location_id || fridge })) });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    const s = (await a.get('/api/state')).data;
    assert.equal(stockSummary(s.lots).get(milk.id).total, 2);
    assert.equal(s.products.find((p) => p.id === milk.id).last_price, 1.19);
  } finally {
    await srv.close();
    mock.close();
  }
});

test('KI nicht erreichbar: automatische Rückfalllösung auf lokale OCR', async () => {
  const srv = await startServer({ anthropicApiKey: 'sk-test', claudeBaseUrl: 'http://127.0.0.1:9' });
  try {
    const { a } = await setupHousehold(srv.base);
    const r = await a.req('POST', '/api/receipts', photo, { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.engine, 'ocr');
    assert.match(r.data.warning, /lokale Texterkennung/);
    const bad = await a.req('POST', '/api/receipts', Buffer.from('kein bild'), { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(bad.status, 400);
  } finally {
    await srv.close();
  }
});
