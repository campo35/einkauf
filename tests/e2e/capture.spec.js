// QA-Abläufe: Kassenbon fotografieren und übernehmen (inkl. Doppelerfassungsschutz), Barcode scannen und hinzufügen
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { api, state, registerHousehold, open, locId, product, total, selectByName, field, TEST_EAN } from './helpers.js';

const RECEIPT = path.resolve('tests/fixtures/receipt-rewe.jpg');

test('Kassenbon: erkennen, prüfen, bestätigen, Inventar und Liste aktualisieren, Doppelerfassung verhindern', async ({ page }) => {
  test.setTimeout(120_000);
  await registerHousehold(page);
  let st = await state(page);
  const fridge = locId(st, 'Kühlschrank');
  await api(page, 'POST', '/api/products', { name: 'Milch', unit: 'Pck', quantity: 1, location_id: fridge, initial_type: 'correction' });
  await api(page, 'POST', `/api/lists/${st.lists[0].id}/items`, { name: 'Milch', quantity: 2 });

  await open(page, 'capture/receipt');
  await page.getByTestId('receipt-file').setInputFiles(RECEIPT);
  const rows = page.getByTestId('receipt-row');
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });
  await expect(rows).toHaveCount(5);
  await expect(field(page.locator('.card.form-grid'), 'Händler').locator('input')).toHaveValue('REWE');
  await expect(field(page.locator('.card.form-grid'), 'Datum').locator('input')).toHaveValue('2026-12-12');

  const milkRow = rows.filter({ has: page.locator('code.raw', { hasText: /MILCH/i }) });
  await expect(milkRow).toContainText('zugeordnet');
  // Für alle neuen Produkte einen Lagerort wählen
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    const sel = field(rows.nth(i), 'Lagerort').locator('select');
    if (await sel.count() && !(await sel.inputValue())) await selectByName(sel, 'Vorratsschrank');
  }
  await page.getByRole('button', { name: /Positionen buchen/ }).click();
  await expect(page.getByRole('status')).toContainText('5 Positionen ins Inventar gebucht', { timeout: 15_000 });

  st = await state(page);
  expect(total(st, 'Milch')).toBe(2);
  expect(total(st, 'Mineralwasser')).toBe(6);
  expect(total(st, 'Bananen')).toBeCloseTo(0.534, 3);
  expect(product(st, 'Mineralwasser').unit).toBe('Fl');
  expect(st.items.find((i) => i.name === 'Milch')).toBeUndefined(); // Bedarf gedeckt → von der Liste genommen
  expect(st.recent_purchases[0].store_name).toBe('REWE');

  // Derselbe Bon ein zweites Mal → wird abgelehnt
  await open(page, 'capture/receipt');
  await page.getByTestId('receipt-file').setInputFiles(RECEIPT);
  await expect(page.getByRole('alert')).toContainText('bereits', { timeout: 30_000 });
  expect(total(await state(page), 'Milch')).toBe(2);
});

test('Barcode scannen (Kamera): unbekannt → anlegen, dann einbuchen und per Scan verbrauchen', async ({ page }) => {
  await registerHousehold(page);
  await open(page, 'capture/barcode');
  await page.getByRole('button', { name: 'Scanner starten' }).click();
  const create = page.getByRole('dialog', { name: 'Neues Produkt' });
  await expect(create).toBeVisible({ timeout: 20_000 });
  await expect(field(create, 'Barcode').locator('input')).toHaveValue(TEST_EAN);
  await field(create, 'Produktname').locator('input').fill('Testkaffee');
  await selectByName(field(create, 'Einheit').locator('select'), 'Packung / Packungen');
  await create.getByRole('button', { name: 'Produkt speichern' }).click();

  // Erneut scannen → landet im Korb
  await page.getByRole('button', { name: 'Scanner starten' }).click();
  await expect(page.getByTestId('scanner-msg')).toContainText('+1 Testkaffee im Korb', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Scanner schließen' }).click();
  const qty = Number((await page.getByRole('textbox', { name: 'Menge', exact: true }).first().inputValue()).replace(',', '.'));
  expect(qty).toBeGreaterThanOrEqual(1);
  const lagerort = field(page.locator('main'), 'Lagerort').locator('select').first();
  if (!(await lagerort.inputValue())) await selectByName(lagerort, 'Vorratsschrank');
  await page.getByRole('button', { name: 'Einkauf buchen' }).click();
  await expect(page.getByRole('status')).toContainText('ins Inventar gebucht');
  expect(total(await state(page), 'Testkaffee')).toBe(qty);

  // Verbrauchsmodus: Scan bucht 1 Packung aus
  await page.getByRole('button', { name: 'Verbrauch ausbuchen' }).click();
  await page.getByRole('button', { name: 'Scanner starten' }).click();
  await expect(page.getByTestId('scanner-msg')).toContainText('−1 Testkaffee ausgebucht', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Scanner schließen' }).click();
  await expect.poll(async () => total(await state(page), 'Testkaffee')).toBeLessThan(qty);
});

test('Barcode eintippen mit Produktdatenbank (Open Food Facts): Name, Marke, Größe, Bild', async ({ page }) => {
  test.skip(!!process.env.E2E_OFFLINE, 'Produktdatenbank im Offline-Modus deaktiviert');
  // Kamera bleibt dunkel: sonst kann das Testvideo seinen Barcode lesen, bevor eingetippt wird
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => new Promise(() => {}); });
  await registerHousehold(page);
  await open(page, 'capture/barcode');
  await page.getByRole('button', { name: 'Nur nachschlagen' }).click();
  await page.getByRole('button', { name: 'Scanner starten' }).click();
  await page.getByRole('button', { name: 'Eintippen' }).click();
  await page.getByRole('textbox', { name: 'Barcode' }).fill('4000417025005');
  await page.getByRole('button', { name: 'OK' }).click();
  const create = page.getByRole('dialog', { name: 'Neues Produkt' });
  await expect(create).toBeVisible({ timeout: 20_000 });
  await expect(field(create, 'Produktname').locator('input')).toHaveValue(/Marzipan/i, { timeout: 15_000 });
  await expect(field(create, 'Marke').locator('input')).toHaveValue(/Ritter/i);
  // Produktbild: Adresse aus der Datenbank wird übernommen (siehe unten; das Laden selbst hängt vom Netz ab)
  await create.getByRole('button', { name: 'Produkt speichern' }).click();
  const p = product(await state(page), (await state(page)).products[0]?.name);
  expect(p.barcode).toBe('4000417025005');
  expect(p.package_size).toBe(100);
  expect(p.image_url).toMatch(/^https:\/\//);
});
