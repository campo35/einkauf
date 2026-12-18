// Integrationstests: Inventar, Lagerorte, Einkaufsliste, Buchungen, Synchronisation, Export/Import
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, client, key, setupHousehold } from './helpers.js';
import { checkShoppingItem, stockSummary, locationPaths } from '../../shared/logic.js';

let srv, a, st;
const state = async () => (await a.get('/api/state')).data;
const ids = {};

before(async () => {
  srv = await startServer();
  ({ a, st } = await setupHousehold(srv.base));
});
after(async () => srv.close());

/** Berechnet die Listenprüfung genau wie die App */
function check(s, itemName) {
  const it = s.items.find((i) => i.name === itemName && !i.checked);
  const p = s.products.find((x) => x.id === it.product_id);
  return checkShoppingItem(it, p, stockSummary(s.lots).get(p?.id), locationPaths(s.locations));
}

test('Registrierung: erster Nutzer legt Haushalt an, weitere nur mit Einladung', async () => {
  assert.equal(st.household.name, 'Familie Test');
  assert.equal(st.members.length, 1);
  assert.ok(st.categories.length >= 10);
  assert.ok(st.locations.find((l) => l.name === 'Kühlschrank'));
  const b = client(srv.base);
  const r1 = await b.post('/api/auth/register', { name: 'Ben', email: 'ben@example.org', password: 'geheim1234' });
  assert.equal(r1.status, 403);
  const r2 = await b.post('/api/auth/register', { name: 'Ben', email: 'ben@example.org', password: 'geheim1234', invite_code: st.household.invite_code });
  assert.equal(r2.status, 201);
  const sb = (await b.get('/api/state')).data;
  assert.equal(sb.household.id, st.household.id);
  const bad = await client(srv.base).post('/api/auth/login', { email: 'ben@example.org', password: 'falsch' });
  assert.equal(bad.status, 401);
  const csrf = await fetch(srv.base + '/api/lists', { method: 'POST', headers: { Cookie: a.cookie, 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
  assert.equal(csrf.status, 403, 'Schreibzugriff ohne App-Header muss abgelehnt werden');
});

test('Lagerorte: Hierarchie anlegen, Pfade, Zyklen verhindern', async () => {
  const mk = async (name, parent, kind = 'other') => (await a.post('/api/locations', { name, parent_id: parent, kind })).data.id;
  ids.kitchen = st.locations.find((l) => l.name === 'Küche').id;
  ids.fridge1 = st.locations.find((l) => l.name === 'Kühlschrank').id;
  await a.patch(`/api/locations/${ids.fridge1}`, { name: 'Kühlschrank 1' });
  ids.garage = await mk('Garage', null, 'room');
  ids.g_regal1 = await mk('Regal 1', ids.garage, 'shelf');
  ids.g_regal2 = await mk('Regal 2', ids.garage, 'shelf');
  ids.g_schubB = await mk('Schublade B', ids.g_regal1, 'drawer');
  ids.keller = await mk('Keller', null, 'room');
  ids.k_links = await mk('Regal links', ids.keller, 'shelf');
  const s = await state();
  const paths = locationPaths(s.locations);
  assert.equal(paths[ids.g_schubB], 'Garage › Regal 1 › Schublade B');
  assert.equal(paths[ids.fridge1], 'Küche › Kühlschrank 1');
  const cyc = await a.patch(`/api/locations/${ids.garage}`, { parent_id: ids.g_schubB });
  assert.equal(cyc.status, 400);
});

test('Manuelle Erfassung und mehrere Lagerorte je Produkt (Gesamtmenge wird berechnet)', async () => {
  const milk = await a.post('/api/products', { name: 'Milch', unit: 'Pck', quantity: 2, location_id: ids.fridge1, min_stock: 1, brand: 'Weihenstephan', barcode: '4008452011003', package_size: 1, package_unit: 'l' }, { idem: key() });
  assert.equal(milk.status, 201);
  ids.milk = milk.data.id;
  const water = await a.post('/api/products', { name: 'Mineralwasser', unit: 'Fl', quantity: 6, location_id: ids.k_links, min_stock: 6 });
  ids.water = water.data.id;
  await a.post('/api/stock/add', { product_id: ids.water, location_id: ids.g_regal2, quantity: 4, type: 'purchase' });
  const coffee = await a.post('/api/products', { name: 'Kaffee', unit: 'Pck', min_stock: 2 });
  ids.coffee = coffee.data.id;
  const s = await state();
  const sum = stockSummary(s.lots);
  assert.equal(sum.get(ids.water).total, 10);
  assert.equal(sum.get(ids.water).byLocation.length, 2);
  assert.equal(sum.get(ids.milk).total, 2);
  assert.equal(s.products.find((p) => p.id === ids.milk).default_location_id, ids.fridge1);
  const dupBarcode = await a.post('/api/products', { name: 'Andere Milch', barcode: '4008452011003' });
  assert.equal(dupBarcode.status, 409);
});

test('Einkaufsliste: automatische Inventarprüfung (vorhanden / nicht vorhanden / teilweise)', async () => {
  const list = st.lists[0].id;
  ids.list = list;
  // Wasser auf 3 Flaschen reduzieren (Garage leeren, Keller auf 3)
  await a.post('/api/stock/remove', { product_id: ids.water, location_id: ids.g_regal2, quantity: 4, type: 'remove' });
  await a.post('/api/stock/set', { product_id: ids.water, location_id: ids.k_links, quantity: 3 });
  await a.post(`/api/lists/${list}/items`, { name: 'milch' });
  await a.post(`/api/lists/${list}/items`, { name: 'Kaffee' });
  await a.post(`/api/lists/${list}/items`, { name: 'Mineralwasser', quantity: 6 });
  const s = await state();
  const m = check(s, 'Milch');
  assert.equal(m.status, 'available');
  assert.equal(m.message, 'Bereits vorhanden – 2 Packungen im Kühlschrank 1.');
  const k = check(s, 'Kaffee');
  assert.equal(k.status, 'missing');
  assert.equal(k.message, 'Nicht vorhanden – bitte einkaufen.');
  const w = check(s, 'Mineralwasser');
  assert.equal(w.status, 'partial');
  assert.equal(w.message, 'Teilweise vorhanden – 3 von 6 Flaschen. Es fehlen noch 3 Flaschen.');
  assert.equal(w.buy, 3);
  assert.equal(w.locations[0].path, 'Keller › Regal links');
  // Doppelt hinzufügen erhöht die Menge statt eines zweiten Eintrags
  const again = await a.post(`/api/lists/${list}/items`, { name: 'Kaffee', quantity: 1 });
  assert.equal(again.data.merged, true);
  assert.equal((await state()).items.filter((i) => i.product_id === ids.coffee).length, 1);
});

test('Verbrauch: Lagerortwahl bei mehreren Orten, kein negativer Bestand, Umrechnung g -> Packung', async () => {
  await a.post('/api/stock/add', { product_id: ids.water, location_id: ids.g_regal2, quantity: 2, type: 'purchase' });
  const amb = await a.post('/api/stock/remove', { product_id: ids.water, quantity: 1, type: 'consume' });
  assert.equal(amb.status, 400);
  assert.equal(amb.data.details.needs_location, true);
  const ok = await a.post('/api/stock/remove', { product_id: ids.water, location_id: ids.g_regal2, quantity: 2, type: 'consume' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.total, 3);
  const neg = await a.post('/api/stock/remove', { product_id: ids.water, location_id: ids.k_links, quantity: 4, type: 'consume' });
  assert.equal(neg.status, 409);
  assert.match(neg.data.error, /nur 3 Flaschen/);
  const flour = await a.post('/api/products', { name: 'Mehl', unit: 'Pck', package_size: 1000, package_unit: 'g', quantity: 2, location_id: ids.kitchen });
  const g = await a.post('/api/stock/remove', { product_id: flour.data.id, quantity: 500, input_unit: 'g', type: 'consume' });
  assert.equal(g.data.total, 1.5);
  const s = await state();
  assert.ok(s.lots.every((l) => l.quantity > 0));
});

test('MHD: Entnahme nach "zuerst ablaufend", Entsorgung, Umlagern', async () => {
  const y = await a.post('/api/products', { name: 'Joghurt', unit: 'Becher', quantity: 2, location_id: ids.fridge1, best_before: '2030-01-10' });
  await a.post('/api/stock/add', { product_id: y.data.id, location_id: ids.fridge1, quantity: 3, best_before: '2030-01-05', type: 'purchase' });
  await a.post('/api/stock/remove', { product_id: y.data.id, location_id: ids.fridge1, quantity: 2, type: 'consume' });
  let lots = (await state()).lots.filter((l) => l.product_id === y.data.id).sort((x, z) => x.best_before.localeCompare(z.best_before));
  assert.deepEqual(lots.map((l) => [l.best_before, l.quantity]), [['2030-01-05', 1], ['2030-01-10', 2]]);
  await a.post('/api/stock/remove', { lot_id: lots[0].id, product_id: y.data.id, quantity: 1, type: 'discard' });
  await a.post('/api/stock/move', { product_id: y.data.id, from_location_id: ids.fridge1, to_location_id: ids.g_schubB, quantity: 1 });
  lots = (await state()).lots.filter((l) => l.product_id === y.data.id);
  assert.equal(lots.length, 2);
  assert.ok(lots.every((l) => l.best_before === '2030-01-10'));
  const hist = (await a.get(`/api/products/${y.data.id}/history`)).data;
  assert.deepEqual([...new Set(hist.movements.map((m) => m.type))].sort(), ['consume', 'discard', 'move', 'purchase']);
});

test('Doppelte Buchungen: gleicher Idempotency-Key wird nur einmal gebucht', async () => {
  const k = key();
  const r1 = await a.post('/api/stock/add', { product_id: ids.coffee, location_id: ids.kitchen, quantity: 1, type: 'purchase' }, { idem: k });
  const r2 = await a.post('/api/stock/add', { product_id: ids.coffee, location_id: ids.kitchen, quantity: 1, type: 'purchase' }, { idem: k });
  assert.equal(r1.status, 200);
  assert.deepEqual(r2.data, r1.data);
  assert.equal(stockSummary((await state()).lots).get(ids.coffee).total, 1);
});

test('Mindestbestand: Empfehlung, Übernahme mit einem Klick, automatisches Setzen auf die Liste', async () => {
  // Kaffee: Bestand 1, Mindestbestand 2 -> Empfehlung (steht schon auf Liste)
  const s = await state();
  const coffeeItem = s.items.find((i) => i.product_id === ids.coffee);
  await a.del(`/api/items/${coffeeItem.id}`);
  const rec = await a.post(`/api/recommendations/${ids.coffee}/add`, {});
  assert.equal(rec.status, 200);
  const it = (await state()).items.find((i) => i.product_id === ids.coffee);
  assert.equal(it.quantity, 2);
  assert.equal(it.source, 'recommendation');
  await a.patch('/api/household', { settings: { auto_add_low_stock: true } });
  // Milch: 2 vorhanden, Mindestbestand 1 -> nach Verbrauch von 2 automatisch auf die Liste (Milch steht dort schon -> keine Dublette)
  await a.del(`/api/items/${(await state()).items.find((i) => i.product_id === ids.milk).id}`);
  await a.post('/api/stock/remove', { product_id: ids.milk, quantity: 2, type: 'consume' });
  const milkItems = (await state()).items.filter((i) => i.product_id === ids.milk && !i.checked);
  assert.equal(milkItems.length, 1);
  assert.equal(milkItems[0].source, 'auto');
  await a.patch('/api/household', { settings: { auto_add_low_stock: false } });
});

test('Einkauf abschließen: abgehakte Einträge werden mit Lagerort ins Inventar gebucht', async () => {
  let s = await state();
  const water = s.items.find((i) => i.product_id === ids.water);
  const coffee = s.items.find((i) => i.product_id === ids.coffee);
  const free = (await a.post(`/api/lists/${ids.list}/items`, { name: 'Basilikum', quantity: 1 })).data.item;
  for (const it of [water, coffee, free]) await a.patch(`/api/items/${it.id}`, { checked: true });
  const k = key();
  const body = { store_name: 'REWE', items: [
    { item_id: water.id, quantity: 3, location_id: ids.k_links, unit_price: 0.49 },
    { item_id: coffee.id, quantity: 1, unit_price: 7.99 },
    { item_id: free.id, quantity: 1, location_id: ids.fridge1 },
  ] };
  const r = await a.post(`/api/lists/${ids.list}/checkout`, body, { idem: k });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const r2 = await a.post(`/api/lists/${ids.list}/checkout`, body, { idem: k });
  assert.deepEqual(r2.data, r.data);
  s = await state();
  const sum = stockSummary(s.lots);
  assert.equal(sum.get(ids.water).total, 6);
  assert.equal(sum.get(ids.coffee).total, 2);
  const basil = s.products.find((p) => p.name === 'Basilikum');
  assert.ok(basil, 'freier Eintrag wird als Produkt angelegt');
  assert.equal(sum.get(basil.id).total, 1);
  assert.ok(!s.items.find((i) => [water.id, coffee.id, free.id].includes(i.id)));
  const pc = s.products.find((p) => p.id === ids.coffee);
  assert.equal(pc.last_price, 7.99);
  assert.equal(s.recent_purchases[0].store_name, 'REWE');
});

test('Barcode: bekanntes Produkt wird erkannt, unbekanntes aus Produktdatenbank vorgeschlagen', async () => {
  const known = await a.get('/api/barcode/4008452011003');
  assert.equal(known.data.product.id, ids.milk);
  const unknown = await a.get('/api/barcode/4000417025005');
  assert.equal(unknown.data.product, null);
});

test('Lagerort löschen: Bestand muss umgelagert werden', async () => {
  const r = await a.del(`/api/locations/${ids.garage}`);
  assert.equal(r.status, 409);
  const ok = await a.del(`/api/locations/${ids.garage}`, { move_to: ids.keller });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.deleted, 4);
  const s = await state();
  assert.ok(!s.locations.find((l) => l.id === ids.garage));
  assert.ok(s.lots.some((l) => l.location_id === ids.keller));
});

test('Synchronisation: andere Geräte erhalten Änderungen live (SSE)', async () => {
  const b = client(srv.base);
  await b.post('/api/auth/login', { email: 'ben@example.org', password: 'geheim1234' });
  const ctrl = new AbortController();
  const res = await fetch(srv.base + '/api/events', { headers: { Cookie: b.cookie }, signal: ctrl.signal });
  const reader = res.body.getReader();
  const got = (async () => {
    let buf = '';
    while (!buf.includes('event: change')) buf += new TextDecoder().decode((await reader.read()).value);
    return buf;
  })();
  await a.post(`/api/lists/${ids.list}/items`, { name: 'Brot' });
  const msg = await got;
  ctrl.abort();
  const version = JSON.parse(msg.split('data: ')[1].split('\n')[0]).version;
  const sb = (await b.get('/api/state')).data;
  assert.equal(sb.version, version);
  assert.ok(sb.items.find((i) => i.name === 'Brot'));
  // Unverändert -> 304
  const etag = (await b.get('/api/state', { raw: true })).headers.get('etag');
  const nm = await b.get('/api/state', { raw: true, headers: { 'If-None-Match': etag } });
  assert.equal(nm.status, 304);
});

test('Export und Import (JSON + CSV)', async () => {
  const before = await state();
  const exp = (await a.get('/api/export/json')).data;
  assert.equal(exp.format, 'vorratsheld-export');
  const csv = (await a.get('/api/export/csv')).data;
  assert.match(csv, /Produkt;Kategorie/);
  assert.match(csv, /Mineralwasser/);
  const imp = await a.post('/api/import/json', { confirm: 'ERSETZEN', data: exp });
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  const after2 = await state();
  assert.equal(after2.products.length, before.products.length);
  assert.equal(after2.locations.length, before.locations.length);
  const tot = (s) => [...stockSummary(s.lots).values()].reduce((x, v) => x + v.total, 0);
  assert.equal(tot(after2), tot(before));
  const paths = locationPaths(after2.locations);
  assert.ok(Object.values(paths).includes('Keller › Regal links'));
  const csvImp = await a.req('POST', '/api/import/csv', 'Produkt;Menge;Einheit;Lagerort;Mindestbestand\nReis;3;Pck;Keller › Vorratsraum;2\n', { headers: { 'Content-Type': 'text/csv' } });
  assert.equal(csvImp.status, 200, JSON.stringify(csvImp.data));
  const s = await state();
  const rice = s.products.find((p) => p.name === 'Reis');
  assert.equal(stockSummary(s.lots).get(rice.id).total, 3);
  assert.equal(locationPaths(s.locations)[rice.default_location_id], 'Keller › Vorratsraum');
});

test('Datensicherung erzeugt eine lesbare Kopie', async () => {
  const f = await srv.backups.run();
  assert.ok(f.endsWith('.sqlite'));
  assert.equal(srv.backups.list().length, 1);
});
