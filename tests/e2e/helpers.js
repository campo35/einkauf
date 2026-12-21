// Hilfsfunktionen für die E2E-Tests
import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// Gültige EAN-13 aus dem Bereich für interne Nummern (20…) – in keiner Produktdatenbank vorhanden
export const TEST_EAN = '2001234567893';
export const PASSWORD = 'geheim1234';

const H = { 'X-Requested-With': 'vorratsheld' };
/** Handy-Modus (ohne Server): dieselben Tests laufen gegen die Datenbank im Browser, siehe playwright.handy.config.js */
export const HANDY = !!process.env.E2E_HANDY;

/**
 * API-Aufruf mit den Cookies des Browser-Kontexts. Im Handy-Modus wird dieselbe Browser-Datenbank angesprochen
 * wie von der App: Das bereits geladene Modul der App wird in der Seite aufgerufen (funktioniert auch offline).
 */
export async function api(page, method, url, data) {
  if (HANDY) {
    const out = await page.evaluate(async ({ method, url, data, key }) => {
      const find = () => performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\/assets\/backend-[^/]+\.js$/.test(n));
      let src = find();
      for (let i = 0; !src && i < 100; i++) { await new Promise((r) => setTimeout(r, 100)); src = find(); } // App lädt das Modul gerade
      if (!src) throw new Error('Modul der App-Datenbank nicht geladen');
      const mod = await import(src);
      const r = await mod.localFetch(url, { method, headers: { 'X-Requested-With': 'vorratsheld', 'Idempotency-Key': key, ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: data !== undefined ? JSON.stringify(data) : undefined });
      return { ok: r.ok, status: r.status, body: await r.json().catch(() => null) };
    }, { method, url, data, key: randomUUID() });
    if (!out.ok) throw new Error(`${method} ${url} → ${out.status}: ${JSON.stringify(out.body)}`);
    return out.body;
  }
  const r = await page.request.fetch(url, { method, headers: { ...H, 'Idempotency-Key': randomUUID() }, data });
  const body = await r.json().catch(() => null);
  if (!r.ok()) throw new Error(`${method} ${url} → ${r.status()}: ${JSON.stringify(body)}`);
  return body;
}
export const state = (page) => api(page, 'GET', '/api/state');

/** Neues Konto + neuer Haushalt; danach ist der Browser angemeldet */
export async function registerHousehold(page, name = 'Anna') {
  if (HANDY) { // kein Konto nötig: Haushalt wird beim ersten Start auf dem Gerät angelegt
    await page.goto('./');
    await expect(page.locator('.tabbar')).toBeVisible();
    return null;
  }
  const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.org`;
  await api(page, 'POST', '/api/auth/register', { name, email, password: PASSWORD, household_name: `Familie ${name}` });
  return email;
}

export async function open(page, route) {
  await page.goto(`./#/${route}`);
  await expect(page.locator('.tabbar')).toBeVisible();
}

export const locId = (st, name) => {
  const l = st.locations.find((x) => x.name === name);
  if (!l) throw new Error(`Lagerort ${name} fehlt`);
  return l.id;
};
export const product = (st, name) => st.products.find((p) => p.name === name && !p.archived);
export const total = (st, name) => {
  const p = product(st, name);
  return p ? st.lots.filter((l) => l.product_id === p.id).reduce((s, l) => s + l.quantity, 0) : 0;
};

/** Wählt in einem <select> die Option, deren Text (ohne Symbol/Einrückung) genau name ist */
export async function selectByName(select, name) {
  const value = await select.evaluate((el, n) => {
    const o = [...el.options].find((x) => x.textContent.replace(/\u00a0/g, ' ').trim().replace(/^\S+\s/, '') === n || x.textContent.trim() === n);
    return o ? o.value : null;
  }, name);
  if (value === null) throw new Error(`Option „${name}“ nicht gefunden`);
  await select.selectOption(value);
}

export const field = (scope, label) => scope.locator('.field', { has: scope.page().locator('.field-label', { hasText: new RegExp(`^${label}`) }) });
