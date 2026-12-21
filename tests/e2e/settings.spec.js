// Einstellungen: Export/Import, Kategorien, Mindestbestände, Automatik
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { api, state, registerHousehold, open, locId, product, total, HANDY } from './helpers.js';

const exportControl = (page, name) => page.getByRole(HANDY ? 'button' : 'link', { name });

test('Datenexport (JSON/CSV), CSV-Import mit Lagerortpfaden, Mindestbestände, Kategorien', async ({ page }, info) => {
  await registerHousehold(page);
  const st0 = await state(page);
  await api(page, 'POST', '/api/products', { name: 'Nudeln', unit: 'Pck', quantity: 3, location_id: locId(st0, 'Vorratsschrank') });

  await open(page, 'settings/data');
  const [dl] = await Promise.all([page.waitForEvent('download'), exportControl(page, /Inventarliste \(CSV/).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  expect(csv).toContain('Nudeln;');
  expect(csv).toContain('Küche › Vorratsschrank');
  const [dj] = await Promise.all([page.waitForEvent('download'), exportControl(page, /Vollständige Sicherung|Sicherung herunterladen/).click()]);
  const json = JSON.parse(fs.readFileSync(await dj.path(), 'utf8'));
  expect(json.format).toBe('vorratsheld-export');
  expect(json.data.products.some((p) => p.name === 'Nudeln')).toBe(true);

  // CSV-Import legt neue Lagerorte (Pfad) und Bestände an
  const file = path.resolve('test-results/e2e-assets/import.csv'); // ASCII-Pfad (Chromium liest Upload-Dateien aus Umlaut-Pfaden im Test nicht)
  fs.writeFileSync(file, 'Produkt;Kategorie;Marke;Barcode;Menge;Einheit;Lagerort;MHD;Mindestbestand\nMineralwasser;Getränke;;;6;Fl;Keller › Regal links;;4\n');
  await page.locator('input[type=file][accept*=csv]').setInputFiles(file);
  await expect(page.getByRole('status')).toContainText('1 neu');
  let st = await state(page);
  expect(total(st, 'Mineralwasser')).toBe(6);
  const regal = st.locations.find((l) => l.name === 'Regal links');
  expect(st.locations.find((l) => l.id === regal.parent_id).name).toBe('Keller');

  // Mindestbestand als Sammelbearbeitung
  await open(page, 'settings/minstock');
  await page.getByRole('textbox', { name: 'Mindestbestand Nudeln' }).fill('5');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('status')).toContainText('1 Mindestbestände gespeichert');
  st = await state(page);
  expect(product(st, 'Nudeln').min_stock).toBe(5);

  // Automatik: unter Mindestbestand automatisch auf die Liste
  await open(page, 'settings/automation');
  await page.locator('.toggle-row', { hasText: 'Automatisch nachbestellen' }).locator('input').check();
  await expect.poll(async () => (await state(page)).household.settings.auto_add_low_stock).toBe(true);
  await api(page, 'POST', '/api/stock/remove', { product_id: product(st, 'Nudeln').id, quantity: 1, type: 'consume' });
  await expect.poll(async () => (await state(page)).items.some((i) => i.name === 'Nudeln')).toBe(true);

  // Kategorie anlegen
  await open(page, 'settings/categories');
  await page.getByPlaceholder('Neue Kategorie').fill('Grillzubehör');
  await page.getByPlaceholder('Neue Kategorie').press('Enter');
  await expect(page.getByRole('button', { name: 'Grillzubehör' })).toBeVisible();
});
