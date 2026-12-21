// QA-Abläufe: Produkt auf die Liste, automatische Inventarprüfung, vorhandene Mengen, Fehlmengen,
// Einkauf bestätigen (Bestand wird aktualisiert), Synchronisation zwischen zwei Geräten, Offline-Warteschlange
import { test, expect } from '@playwright/test';
import { api, state, registerHousehold, open, locId, product, total, selectByName, field, PASSWORD, HANDY } from './helpers.js';

async function quickAdd(page, text) {
  const input = page.getByRole('textbox', { name: 'Produkt hinzufügen' });
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toHaveValue('');
}
const item = (page, name) => page.getByTestId('list-item').filter({ has: page.locator('.item-name', { hasText: new RegExp(`^${name}\\b`) }) });

test('Einkaufsliste prüft das Inventar: vorhanden, teilweise, nicht vorhanden – und Einkauf aktualisiert den Bestand', async ({ page }) => {
  await registerHousehold(page);
  let st = await state(page);
  const kueche = locId(st, 'Küche');
  await api(page, 'POST', '/api/locations', { name: 'Kühlschrank 1', kind: 'fridge', parent_id: kueche });
  const keller = await api(page, 'POST', '/api/locations', { name: 'Keller', kind: 'room' });
  st = await state(page);
  await api(page, 'POST', '/api/locations', { name: 'Regal links', kind: 'shelf', parent_id: keller.id ?? locId(st, 'Keller') });
  st = await state(page);
  await api(page, 'POST', '/api/products', { name: 'Milch', unit: 'Pck', quantity: 2, location_id: locId(st, 'Kühlschrank 1') });
  await api(page, 'POST', '/api/products', { name: 'Mineralwasser', unit: 'Fl', quantity: 3, location_id: locId(st, 'Regal links') });

  await open(page, 'list');
  await quickAdd(page, 'Milch');
  await quickAdd(page, '6 Mineralwasser');
  await quickAdd(page, 'Kaffee');

  // Exakte Meldungen der Inventarprüfung
  await expect(item(page, 'Milch')).toContainText('Bereits vorhanden – 2 Packungen im Kühlschrank 1.');
  await expect(item(page, 'Mineralwasser')).toContainText('Teilweise vorhanden – 3 von 6 Flaschen. Es fehlen noch 3 Flaschen.');
  await expect(item(page, 'Kaffee')).toContainText('Nicht vorhanden – bitte einkaufen.');

  // Detailansicht: Lagerort und vorgeschlagene Kaufmenge
  await item(page, 'Mineralwasser').locator('.item-main').click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Keller › Regal links');
  await expect(sheet).toContainText('Vorschlag: 3 Flaschen kaufen.');
  await sheet.getByRole('button', { name: 'Fertig' }).click();

  // Vorhandene Milch bewusst trotzdem kaufen
  await item(page, 'Milch').locator('.item-main').click();
  await sheet.locator('.toggle-row').filter({ hasText: /trotzdem/i }).locator('input').check();
  await sheet.getByRole('button', { name: 'Fertig' }).click();
  await expect(item(page, 'Milch')).toContainText('Wird trotzdem gekauft.');

  // Abhaken (in den Wagen) und Einkauf abschließen
  for (const n of ['Milch', 'Mineralwasser', 'Kaffee']) await page.getByRole('button', { name: `${n} abhaken` }).click();
  await page.getByRole('button', { name: /Einkauf abschließen/ }).click();
  const co = page.getByRole('dialog');
  await expect(co.getByRole('button', { name: 'Ins Inventar buchen' })).toBeDisabled(); // Kaffee ist neu und braucht einen Lagerort
  const rows = co.locator('ul.checkout > li');
  const coffeeRow = rows.filter({ hasText: 'Kaffee' });
  await selectByName(field(coffeeRow, 'Lagerort').locator('select'), 'Vorratsschrank');
  await expect(field(rows.filter({ hasText: 'Mineralwasser' }), 'Menge').locator('input')).toHaveValue('3'); // Fehlmenge vorgeschlagen
  await field(coffeeRow, 'Preis').locator('input').fill('6,99');
  await co.getByRole('button', { name: 'Ins Inventar buchen' }).click();
  await expect(page.getByRole('status')).toContainText('3 Produkte ins Inventar gebucht');

  st = await state(page);
  expect(total(st, 'Mineralwasser')).toBe(6);
  expect(total(st, 'Milch')).toBe(3);
  expect(total(st, 'Kaffee')).toBe(1);
  expect(product(st, 'Kaffee').last_price).toBe(6.99);
  expect(st.items.filter((i) => i.list_id === st.lists[0].id)).toHaveLength(0);
  // Wasser liegt am bisherigen Ort (Standard-Lagerort) → 6 im Keller, Regal links
  const w = product(st, 'Mineralwasser');
  expect(st.lots.filter((l) => l.product_id === w.id).map((l) => l.location_id)).toEqual([locId(st, 'Regal links')]);

  // Jetzt vollständig vorhanden
  await quickAdd(page, '6 Mineralwasser');
  await expect(item(page, 'Mineralwasser')).toContainText('Bereits vorhanden – 6 Flaschen im Regal links.');
});

test('Barcode direkt aus der Einkaufsliste: unbekannter Code → Produkt anlegen und in den Wagen', async ({ page }) => {
  await registerHousehold(page);
  await open(page, 'list');
  await page.getByRole('button', { name: 'Barcode scannen' }).click();
  // Die (simulierte) Kamera zeigt einen Barcode, der noch keinem Produkt zugeordnet ist
  const dlg = page.getByRole('dialog', { name: 'Unbekannter Barcode' });
  await expect(dlg).toBeVisible({ timeout: 20_000 });
  await field(dlg, 'Produktname').locator('input').fill('Hausmarke Spülmittel');
  await dlg.getByRole('button', { name: 'Produkt speichern' }).click();
  await expect(page.getByRole('status')).toContainText('in den Wagen gelegt');
  const st = await state(page);
  const p = product(st, 'Hausmarke Spülmittel');
  expect(p.barcode).toBe('2001234567893');
  expect(st.items.find((i) => i.product_id === p.id)?.checked).toBeTruthy();
});

test('Synchronisation zwischen zwei Geräten (Familie) und Offline-Warteschlange', async ({ browser }) => {
  test.skip(HANDY, 'Gemeinsame Nutzung mehrerer Geräte gibt es nur im Server-Betrieb');
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  await registerHousehold(a, 'Anna');
  const code = (await state(a)).household.invite_code;

  // Ben tritt per Einladungscode über die Oberfläche bei
  await b.goto('/');
  await b.getByRole('button', { name: 'Konto anlegen' }).first().click();
  await b.getByLabel('Dein Name').fill('Ben');
  await b.getByLabel('E-Mail').fill(`ben-${Date.now()}@example.org`);
  await b.getByLabel('Passwort').fill(PASSWORD);
  await b.getByLabel(/Einladungscode/).fill(code);
  await b.locator('form button.btn.primary').click();
  await expect(b.locator('.topbar-title')).toContainText('Familie Anna');

  await open(a, 'list');
  await open(b, 'list');
  await quickAdd(a, 'Zucker');
  await expect(item(b, 'Zucker')).toBeVisible({ timeout: 8000 }); // live, ohne Neuladen
  await b.getByRole('button', { name: 'Zucker abhaken' }).click();
  await expect(a.getByRole('button', { name: 'Zucker wieder offen' })).toBeVisible({ timeout: 8000 });

  // Inventaränderung auf A erscheint auf B
  const st = await state(a);
  await api(a, 'POST', '/api/products', { name: 'Reis', unit: 'Pck', quantity: 2, location_id: locId(st, 'Vorratsschrank') });
  await open(b, 'inventory');
  await expect(b.getByTestId('inv-row').filter({ hasText: 'Reis' })).toContainText('2', { timeout: 8000 });

  // Offline: Eintrag wird gemerkt und nach Wiederverbindung genau einmal übertragen
  await open(b, 'list');
  await ctxB.setOffline(true);
  await quickAdd(b, 'Mehl');
  await expect(b.getByRole('status')).toContainText('Offline gespeichert');
  await ctxB.setOffline(false);
  await b.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await state(a)).items.filter((i) => i.name === 'Mehl').length, { timeout: 15_000 }).toBe(1);
  await expect(item(a, 'Mehl')).toBeVisible({ timeout: 8000 });

  await ctxA.close();
  await ctxB.close();
});
