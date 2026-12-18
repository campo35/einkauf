// Regelbasierte Auswertung von Kassenbon-Text (für die lokale OCR ohne KI).
// Unterstützt typische Formate deutscher Händler (REWE, EDEKA, ALDI, LIDL, PENNY, NETTO, KAUFLAND, dm, Rossmann …).

const STORES = [
  ['REWE', /\brewe\b/i], ['EDEKA', /\bedeka\b/i], ['ALDI SÜD', /aldi\s*s(ü|u)d/i], ['ALDI Nord', /aldi\s*nord/i], ['ALDI', /\baldi\b/i],
  ['Lidl', /\blidl\b/i], ['PENNY', /\bpenny\b/i], ['Netto', /\bnetto\s*(marken|city|$)|netto-online|\bnetto\b(?!\s*\d)/i], ['Kaufland', /kaufland/i],
  ['dm', /\bdm[- ]?drogerie|\bdm\s*markt/i], ['Rossmann', /rossmann/i], ['Globus', /\bglobus\b/i], ['Norma', /\bnorma\b/i],
  ['Marktkauf', /marktkauf/i], ['real', /\breal\s*,?-?\s*(markt|gmbh)/i], ['Tegut', /tegut/i], ['Müller', /drogerie\s*m(ü|u)ller/i],
  ['Hit', /\bhit\s*(markt|ullrich)/i], ['Famila', /famila/i], ['Combi', /\bcombi\b/i], ['Denns', /denns/i], ['Alnatura', /alnatura/i],
];

const SKIP = /(pfand|leergut|mwst|mehrwert|steuer|netto|brutto|summe|zwischens|zu zahlen|gesamt|total|bar\b|rückgeld|rueckgeld|wechselgeld|gegeben|ec[- ]?cash|girocard|karte|kartenzahlung|zahlung|visa|mastercard|maestro|paypal|kunden|beleg|bon[- ]?nr|kasse|bediener|terminal|trace|autorisier|uhrzeit|datum|vielen dank|danke|steuer-nr|ust|payback|punkte|filiale|markt\b|gmbh|str\.|straße|strasse|tel\.|www\.|öffnungszeit|eur\s*$|^eur\b|a\s*=\s*\d|b\s*=\s*\d|posten|artikel\s*\d|stück\s*\d+$)/i;
const DISCOUNT = /(rabatt|preisvorteil|nachlass|coupon|gutschein|aktion|sofortrabatt|preisreduz|-\s*\d+\s*%)/i;
const TOTAL = /(summe|zu zahlen|gesamtbetrag|gesamt|total|endbetrag)/i;

const money = (s) => Number(String(s).replace(/\s/g, '').replace(',', '.'));

export function findStore(text) {
  const head = text.split('\n').slice(0, 12).join('\n');
  for (const [name, re] of STORES) if (re.test(head)) return name;
  for (const [name, re] of STORES) if (re.test(text)) return name;
  return null;
}

export function findDate(text) {
  const re = /\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2}|\d{4})\b/g;
  let m;
  while ((m = re.exec(text))) {
    let [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (y < 100) y += 2000;
    if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 2000 || y > 2100) continue;
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}

/** Aus "MILCH 1,5% 1L" wird "Milch 1,5% 1l"; Artikelnummern und Steuerkennzeichen werden entfernt. */
export function cleanName(raw) {
  let s = String(raw)
    .replace(/^\s*\d{4,}\s+/, '') // Artikelnummer am Anfang (ALDI)
    .replace(/\s+[A-D]\s*$/, '')
    .replace(/[*#_|~]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  s = s.toLowerCase().replace(/(^|[\s\-/(])([a-zäöü])/g, (x, a, b) => a + b.toUpperCase());
  return s.replace(/(\d)(Kg|G|L|Ml)\b/g, (x, a, b) => a + b.toLowerCase());
}

/** Gattungsname für die Produktzuordnung: "H-Milch 1,5% 1l" -> "H-Milch" */
export function genericName(name) {
  const g = String(name)
    .replace(/\b\d+\s*[x×]\s*\d+([.,]\d+)?\s*(kg|g|l|ml|cl)?\b/gi, ' ')
    .replace(/\b\d+([.,]\d+)?\s*(%|kg|g|l|ml|cl|st|stk|er|x)\b/gi, ' ')
    .replace(/\b\d+([.,]\d+)?\b/g, ' ')
    .replace(/[%()]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return g || name;
}

export function parseReceiptText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((l) => l.replace(/[—–]/g, '-').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out = { store_name: findStore(text), purchased_at: findDate(text), total: null, items: [] };
  let afterTotal = false;
  const itemRe = /^(.*?[A-Za-zÄÖÜäöüß].*?)\s+(-?\d{1,4}[.,]\d{2})(?:\s*-)?\s*(?:[A-D]|[A-D]\s*\*|\*)?\s*$/;
  const qtyLine = /^(\d+(?:[.,]\d+)?)\s*(?:stk|st|x)?\s*[x×*]\s*(\d{1,4}[.,]\d{2})(?:\s*(?:eur)?)?(?:\s+(-?\d{1,4}[.,]\d{2}))?\s*(?:[A-D])?$/i;
  const weightLine = /(\d+[.,]\d{2,3})\s*kg\s*[x×*]\s*(\d{1,4}[.,]\d{2})\s*(?:eur)?\s*\/?\s*kg/i;
  for (const line of lines) {
    if (afterTotal) break;
    const tm = line.match(TOTAL);
    if (tm && /\d[.,]\d{2}/.test(line) && !/zwischen/i.test(line)) {
      const amounts = line.match(/-?\d{1,5}[.,]\d{2}/g);
      if (amounts) { out.total = money(amounts[amounts.length - 1]); afterTotal = true; continue; }
    }
    const prev = out.items[out.items.length - 1];
    let m;
    if ((m = line.match(weightLine))) {
      if (prev) { prev.quantity = money(m[1]); prev.unit = 'kg'; prev.unit_price = money(m[2]); }
      continue;
    }
    if ((m = line.match(qtyLine)) && prev) {
      prev.quantity = money(m[1]);
      prev.unit_price = money(m[2]);
      if (m[3]) prev.total_price = money(m[3]);
      continue;
    }
    if (!(m = line.match(itemRe))) continue;
    let [, rawName, amount] = m;
    const value = money(amount);
    if (DISCOUNT.test(rawName) || (value < 0 && !/pfand|leergut/i.test(rawName))) {
      if (prev && value < 0) prev.total_price = Math.round((prev.total_price + value) * 100) / 100;
      continue;
    }
    if (SKIP.test(rawName) || rawName.replace(/[^A-Za-zÄÖÜäöüß]/g, '').length < 2) continue;
    let quantity = 1, unitPrice = null;
    // Inline-Menge: "Joghurt 0,99 x 2" oder "Joghurt 2 x 0,99"
    let q;
    if ((q = rawName.match(/\s(\d{1,4}[.,]\d{2})\s*[x×*]\s*(\d{1,3})$/))) { unitPrice = money(q[1]); quantity = Number(q[2]); rawName = rawName.slice(0, q.index); }
    else if ((q = rawName.match(/\s(\d{1,3})\s*[x×*]\s*(\d{1,4}[.,]\d{2})$/))) { quantity = Number(q[1]); unitPrice = money(q[2]); rawName = rawName.slice(0, q.index); }
    const name = cleanName(rawName);
    // Mehrfachpackung "6X1,5L": 6 Flaschen statt 1 Position
    const multi = rawName.match(/\b(\d{1,2})\s*[x×]\s*\d+(?:[.,]\d+)?\s*(l|ml|cl|g|kg)\b/i);
    if (multi && quantity === 1) { quantity = Number(multi[1]); unitPrice = Math.round((value / quantity) * 100) / 100; }
    const unit = multi && /l$/i.test(multi[2]) ? 'Fl' : 'Stk';
    out.items.push({ raw_text: rawName.trim(), name, generic_name: genericName(name), quantity, unit, unit_price: unitPrice, total_price: value, kind: 'product' });
  }
  for (const it of out.items) {
    if (it.unit_price == null && it.total_price != null) it.unit_price = Math.round((it.total_price / it.quantity) * 100) / 100;
  }
  return out;
}
