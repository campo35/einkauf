// Handy-Modus (ohne Server): Speicherung auf dem Gerät, mehrere Tabs, Start ohne Internet, Sicherung und
// Wiederherstellung, Schutz bei Speicherfehlern, Übernahme der Daten aus der alten „Familien-Einkauf“-App.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { api, state, registerHousehold, open, locId, total, product, HANDY } from './helpers.js';

test.skip(!HANDY, 'nur im Handy-Modus');

async function quickAdd(page, text) {
  const input = page.getByRole('textbox', { name: 'Produkt hinzufügen' });
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toHaveValue('');
}
/** Wartet, bis ein Listeneintrag in der Gerätedatenbank gespeichert ist */
const saved = (page, name) => expect.poll(async () => (await state(page)).items.some((i) => i.name === name)).toBe(true);
const item = (page, name) => page.getByTestId('list-item').filter({ has: page.locator('.item-name', { hasText: new RegExp(`^${name}\\b`) }) });

test('Daten bleiben auf dem Gerät gespeichert; ein zweites Fenster sieht Änderungen sofort', async ({ page, context }) => {
  await registerHousehold(page);
  await expect(page.locator('.topbar-title')).toContainText('Mein Haushalt');
  const st = await state(page);
  await api(page, 'POST', '/api/products', { name: 'Kaffee', unit: 'Pck', quantity: 2, location_id: locId(st, 'Vorratsschrank') });
  await open(page, 'list');
  await quickAdd(page, 'Butter');
  await saved(page, 'Butter');

  // Zweites Fenster derselben App
  const p2 = await context.newPage();
  await p2.goto('./#/list');
  await expect(item(p2, 'Butter')).toBeVisible();
  await quickAdd(p2, 'Eier');
  await expect(item(page, 'Eier')).toBeVisible({ timeout: 8000 }); // ohne Neuladen
  await p2.close();

  // Neustart der App: alles noch da
  await page.reload();
  await expect(item(page, 'Butter')).toBeVisible();
  await expect(item(page, 'Eier')).toBeVisible();
  expect(total(await state(page), 'Kaffee')).toBe(2);
});

test('Start und Bedienung ohne Internet (nach dem ersten Laden)', async ({ page, context }) => {
  await registerHousehold(page);
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated');
  await page.reload(); // ab jetzt kontrolliert der Service Worker die Seite
  await expect(page.locator('.tabbar')).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.tabbar')).toBeVisible();
  await open(page, 'list');
  await quickAdd(page, 'Milch');
  await expect(item(page, 'Milch')).toContainText('Nicht vorhanden – bitte einkaufen.');
  await saved(page, 'Milch');
  await page.reload();
  await expect(item(page, 'Milch')).toBeVisible();
  await context.setOffline(false);
});

test('Sicherung herunterladen und auf einem neuen Gerät wiederherstellen', async ({ page, browser }) => {
  await registerHousehold(page);
  const st = await state(page);
  await api(page, 'POST', '/api/products', { name: 'Reis', unit: 'Pck', quantity: 3, location_id: locId(st, 'Vorratsschrank'), min_stock: 2 });
  await expect(page.getByTestId('backup-hint')).toBeVisible();

  await open(page, 'settings/data');
  await expect(page.getByText('Noch keine Sicherung.')).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Sicherung herunterladen/ }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^vorratsheld-sicherung-\d{4}-\d{2}-\d{2}\.json$/);
  const file = path.resolve('test-results/e2e-assets/handy-backup.json');
  fs.copyFileSync(await dl.path(), file);
  await expect(page.getByText('Letzte Sicherung:')).toBeVisible();
  await open(page, 'dashboard');
  await expect(page.getByTestId('backup-hint')).toHaveCount(0);

  // Neues Gerät (leerer Speicher)
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await registerHousehold(p2);
  expect(product(await state(p2), 'Reis')).toBeUndefined();
  await open(p2, 'settings/data');
  await p2.locator('input[type=file][accept*=json]').setInputFiles(file);
  const dlg = p2.getByRole('dialog');
  await dlg.getByRole('textbox').fill('ERSETZEN');
  await dlg.getByRole('button', { name: 'Ersetzen' }).click();
  await expect(p2.getByRole('status')).toContainText('Daten wiederhergestellt');
  const st2 = await state(p2);
  expect(total(st2, 'Reis')).toBe(3);
  expect(product(st2, 'Reis').min_stock).toBe(2);
  await p2.reload();
  expect(total(await state(p2), 'Reis')).toBe(3);
  await ctx2.close();
});

test('Speicherfehler: Änderung wird nicht übernommen und gemeldet', async ({ page }) => {
  await registerHousehold(page);
  await open(page, 'list');
  await quickAdd(page, 'Salz');
  await saved(page, 'Salz');
  // Gerätespeicher voll simulieren
  await page.evaluate(() => {
    window.__put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () { throw new DOMException('Speicher voll', 'QuotaExceededError'); };
  });
  const input = page.getByRole('textbox', { name: 'Produkt hinzufügen' });
  await input.fill('Pfeffer');
  await input.press('Enter');
  await expect(page.getByRole('status')).toContainText('nicht auf dem Gerät gespeichert');
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.__put; });
  await page.reload();
  await expect(item(page, 'Salz')).toBeVisible();
  await expect(item(page, 'Pfeffer')).toHaveCount(0);
  // App arbeitet danach normal weiter
  expect((await state(page)).items.map((i) => i.name)).toEqual(['Salz']);
});

test('Daten aus der alten „Familien-Einkauf“-App übernehmen', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('fe-demo-v1')) return;
    localStorage.setItem('fe-demo-v1', JSON.stringify({
      list: { a: { name: 'Milch', qty: 2, unit: 'l' }, b: { name: 'Brot' } },
      stock: { kaffee: { name: 'Kaffee', qty: 1, unit: 'Pck', min: 2 }, nudeln: { name: 'Nudeln; Spaghetti', qty: 2.5, unit: 'kg' } },
      codes: { 4006381333931: { key: 'kaffee', name: 'Kaffee' } }, members: { demo: { name: 'Du (Demo)' } },
    }));
  });
  await registerHousehold(page);
  const card = page.getByTestId('old-app');
  await expect(card).toContainText('2 Vorratsartikel und 2 Einträge');
  await card.getByRole('button', { name: 'Jetzt übernehmen' }).click();
  await expect(page.getByRole('status')).toContainText('Übernommen: 2 Produkte, 2 Listeneinträge');
  await expect(card).toHaveCount(0);
  const st = await state(page);
  expect(total(st, 'Kaffee')).toBe(1);
  expect(product(st, 'Kaffee').barcode).toBe('4006381333931');
  expect(product(st, 'Kaffee').min_stock).toBe(2);
  expect(total(st, 'Nudeln; Spaghetti')).toBe(2.5);
  expect(st.locations.some((l) => l.name === 'Vorrat')).toBe(true);
  expect(st.items.map((i) => i.name).sort()).toEqual(['Brot', 'Milch']);
  // Kaffee liegt unter dem Mindestbestand → Empfehlung
  await expect(page.getByTestId('recommendation').filter({ hasText: 'Kaffee' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('old-app')).toHaveCount(0); // nicht erneut angeboten
});
