// QA-Abläufe: Lagerorte anlegen, manuelle Erfassung, mehrere Lagerorte, Verbrauch/Korrektur, Bestandswarnung
import { test, expect } from '@playwright/test';
import { api, state, registerHousehold, open, locId, product, total, selectByName, field } from './helpers.js';

test.beforeEach(async ({ page }) => { await registerHousehold(page); });

test('Lagerort anlegen: Garage → Regal 1 → Schublade B (beliebig verschachtelt)', async ({ page }) => {
  await open(page, 'locations');
  await page.getByRole('button', { name: 'Raum' }).click();
  const sheet = page.getByRole('dialog');
  await field(sheet, 'Name').locator('input').fill('Garage');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByTestId('tree-row').filter({ hasText: 'Garage' })).toBeVisible();

  await page.getByRole('button', { name: 'Unterort in Garage anlegen' }).click();
  await field(sheet, 'Name').locator('input').fill('Regal 1');
  await sheet.getByRole('button', { name: /Regal/ }).first().click(); // Art: Regal
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByTestId('tree-row').filter({ hasText: 'Regal 1' })).toBeVisible();

  await page.getByRole('button', { name: 'Unterort in Regal 1 anlegen' }).click();
  await field(sheet, 'Name').locator('input').fill('Schublade B');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByTestId('tree-row').filter({ hasText: 'Schublade B' })).toBeVisible();

  const st = await state(page);
  const g = st.locations.find((l) => l.name === 'Garage');
  const r = st.locations.find((l) => l.name === 'Regal 1');
  const s = st.locations.find((l) => l.name === 'Schublade B');
  expect(g.parent_id).toBeNull();
  expect(r.parent_id).toBe(g.id);
  expect(s.parent_id).toBe(r.id);
  expect(r.kind).toBe('shelf');

  // Bearbeiten (umbenennen) und leeren Lagerort löschen
  await page.getByTestId('tree-row').filter({ hasText: 'Schublade B' }).locator('.tree-main').click();
  await page.getByRole('button', { name: 'Lagerort bearbeiten' }).click();
  await field(sheet, 'Name').locator('input').fill('Schublade C');
  await sheet.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.locator('.page-title')).toContainText('Schublade C');
  await page.getByRole('button', { name: 'Lagerort bearbeiten' }).click();
  await sheet.getByRole('button', { name: 'Löschen' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Löschen' }).click();
  await expect.poll(async () => (await state(page)).locations.some((l) => l.name.startsWith('Schublade'))).toBe(false);
});

test('Manuelle Erfassung und ein Produkt an mehreren Lagerorten – Gesamtmenge wird berechnet', async ({ page }) => {
  await open(page, 'capture/manual');
  const form = page.locator('form');
  await field(form, 'Produktname').locator('input').fill('Apfelsaft');
  await selectByName(field(form, 'Einheit').locator('select'), 'Flasche / Flaschen');
  await field(form, 'Mindestbestand').locator('input').fill('2');
  await field(form, 'Menge').locator('input').fill('2');
  await selectByName(field(form, 'Lagerort').locator('select'), 'Kühlschrank');
  await field(form, 'Mindesthaltbarkeit').locator('input').fill('2027-03-01');
  await field(form, 'Preis je Einheit').locator('input').fill('1,49');
  await form.getByRole('button', { name: /speichern|Produkt anlegen|Erfassen/i }).click();
  await expect(page.getByRole('status')).toContainText('Apfelsaft');

  let st = await state(page);
  const p = product(st, 'Apfelsaft');
  expect(p.unit).toBe('Fl');
  expect(p.min_stock).toBe(2);
  expect(total(st, 'Apfelsaft')).toBe(2);

  // Zweiter Lagerort über die Produktseite
  await open(page, `product/${p.id}`);
  await page.getByRole('button', { name: 'Zugang' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox', { name: 'Menge', exact: true }).fill('3');
  await selectByName(field(sheet, 'Lagerort').locator('select'), 'Vorratsschrank');
  await sheet.getByRole('button', { name: 'Buchen' }).click();
  await expect(page.getByTestId('total')).toContainText('5');
  await expect(page.getByTestId('lot')).toHaveCount(2);
  st = await state(page);
  expect(total(st, 'Apfelsaft')).toBe(5);
  expect(st.products.find((x) => x.id === p.id).last_price).toBe(1.49);

  // Inventarliste zeigt beide Orte
  await open(page, 'inventory');
  const row = page.getByTestId('inv-row').filter({ hasText: 'Apfelsaft' });
  await expect(row).toContainText('Kühlschrank');
  await expect(row).toContainText('Vorratsschrank');

  // Erneute manuelle Erfassung desselben Namens erhöht den vorhandenen Bestand statt eine Dublette anzulegen
  await open(page, 'capture/manual');
  await field(page.locator('form'), 'Produktname').locator('input').fill('Apfelsaft');
  await page.locator('.alert .chip', { hasText: 'Apfelsaft' }).click();
  await expect(page.getByText('Vorhandenes Produkt – Bestand wird erhöht.')).toBeVisible();
  await page.locator('form').getByRole('textbox', { name: 'Menge', exact: true }).fill('1');
  await page.locator('form').getByRole('button', { name: /buchen|einbuchen|speichern/i }).click();
  await expect.poll(async () => total(await state(page), 'Apfelsaft')).toBe(6);
  expect((await state(page)).products.filter((x) => x.name === 'Apfelsaft')).toHaveLength(1);
});

test('Verbrauch: Lagerort wählen, Bestand nie negativ, Korrektur und Umlagern', async ({ page }) => {
  let st = await state(page);
  const p = await api(page, 'POST', '/api/products', { name: 'Kaffee', unit: 'Pck', min_stock: 2, quantity: 2, location_id: locId(st, 'Vorratsschrank') });
  await api(page, 'POST', '/api/stock/add', { product_id: p.id, location_id: locId(st, 'Kühlschrank'), quantity: 1, type: 'correction' });

  await open(page, 'inventory');
  await page.getByRole('button', { name: 'Kaffee ausbuchen' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Von welchem Lagerort?')).toBeVisible();
  const ok = sheet.getByRole('button', { name: 'Ausbuchen' });
  await expect(ok).toBeDisabled(); // ohne Ortswahl nicht möglich
  await sheet.locator('.choice', { hasText: 'Kühlschrank' }).click();
  await sheet.getByRole('textbox', { name: 'Menge', exact: true }).fill('5');
  await ok.click();
  await expect(page.getByRole('status')).toContainText('Nicht genug Bestand');
  await sheet.getByRole('textbox', { name: 'Menge', exact: true }).fill('1');
  await ok.click();
  await expect(page.getByRole('status')).toContainText('Neuer Bestand: 2 Packungen');
  st = await state(page);
  expect(total(st, 'Kaffee')).toBe(2);
  expect(st.lots.some((l) => l.quantity < 0)).toBe(false);

  // Unter Mindestbestand → Empfehlung mit Übernahme per Klick
  await open(page, `product/${p.id}`);
  await page.getByRole('button', { name: 'Verbrauch' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ausbuchen' }).click();
  await expect(page.getByTestId('total')).toContainText('1');
  await open(page, 'dashboard');
  const rec = page.getByTestId('recommendation').filter({ hasText: 'Kaffee' });
  await expect(rec).toContainText('Bestand niedrig – Kaffee zur Einkaufsliste hinzufügen?');
  await rec.getByRole('button', { name: 'Zur Liste' }).click();
  await expect(rec).toContainText('auf der Liste');
  st = await state(page);
  const item = st.items.find((i) => i.product_id === p.id);
  expect(item).toBeTruthy();
  expect(item.quantity).toBe(2); // bis zum Mindestbestand aufgefüllt bzw. Mindestmenge

  // Korrektur (Inventur) und Umlagern
  await open(page, `product/${p.id}`);
  await page.getByTestId('lot').first().getByRole('button', { name: 'Bestand korrigieren' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Menge', exact: true }).fill('4');
  await page.getByRole('dialog').getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByTestId('total')).toContainText('4');
  await page.getByTestId('lot').first().getByRole('button', { name: 'Umlagern' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Menge', exact: true }).fill('1');
  await selectByName(field(page.getByRole('dialog'), 'Nach').locator('select'), 'Gefrierschrank');
  await page.getByRole('dialog').getByRole('button', { name: 'Verschieben' }).click();
  await expect(page.getByTestId('lot')).toHaveCount(2);
  st = await state(page);
  expect(total(st, 'Kaffee')).toBe(4);

  const hist = await api(page, 'GET', `/api/products/${p.id}/history`);
  const types = hist.movements.map((m) => m.type);
  for (const t of ['purchase', 'correction', 'consume', 'move']) expect(types).toContain(t);
});
