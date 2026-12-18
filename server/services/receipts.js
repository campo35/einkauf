// Kassenbon-Ablauf: Foto -> Erkennung (KI oder OCR) -> Zuordnung zu Produkten -> Entwurf
// -> Bestätigung durch den Nutzer -> Buchung ins Inventar. Doppelte Erfassung wird verhindert.
import { newId, now, sha256 } from '../db.js';
import { bad, conflict, notFound } from '../errors.js';
import { norm, similarity, r3, UNIT_KEYS } from '../../shared/logic.js';
import { guessCategoryName } from '../../shared/categories.js';
import { parseReceiptText, genericName } from './receiptParser.js';
import { recognizeWithClaude, aiAvailable } from './receiptAi.js';
import { ocrText, prepareForAi, checkImage } from './ocr.js';

const fmtDate = (d) => (d ? d.split('-').reverse().join('.') : '');

export function fingerprint(r, itemCount) {
  if (!r.purchased_at || r.total == null) return null;
  return sha256(`${norm(r.store_name || '')}|${r.purchased_at}|${Number(r.total).toFixed(2)}|${itemCount}`);
}

export function createReceipts(db, core, config, deps = {}) {
  const ai = deps.recognizeWithClaude || recognizeWithClaude;
  const ocr = deps.ocrText || ocrText;
  const st = (sql) => db.prepare(sql);

  function suggestLocation(hid, categoryName) {
    const locs = st('SELECT * FROM locations WHERE household_id = ? ORDER BY sort_order').all(hid);
    const byKind = (k) => locs.find((l) => l.kind === k)?.id;
    if (categoryName === 'Tiefkühl') return byKind('freezer') || null;
    if (['Milch & Käse', 'Fleisch & Fisch'].includes(categoryName)) return byKind('fridge') || null;
    return byKind('cabinet') || byKind('shelf') || null;
  }

  function matchItem(hid, it, products, categories) {
    const raw = it.raw_text || it.name;
    const generic = it.generic_name || genericName(it.name || raw);
    const byId = new Map(products.map((p) => [p.id, p]));
    const result = { candidates: [] };
    // 1. Gelernte Zuordnung aus früheren Bons
    const alias = st('SELECT product_id FROM product_aliases WHERE household_id = ? AND alias_norm = ?').get(hid, norm(raw));
    if (alias && byId.has(alias.product_id)) return { status: 'matched', product_id: alias.product_id, reason: 'gelernt', candidates: [] };
    // 2. Vorschlag der KI
    if (it.matched_product_id && byId.has(it.matched_product_id)) {
      if (it.match_confidence === 'high') return { status: 'matched', product_id: it.matched_product_id, reason: 'KI', candidates: [] };
      if (it.match_confidence === 'medium') result.ai = it.matched_product_id;
    }
    // 3. Namensvergleich
    const scored = products
      .map((p) => ({ id: p.id, score: Math.max(similarity(generic, p.name), similarity(it.name || '', p.name) - 0.05) }))
      .filter((x) => x.score >= 0.55)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);
    if (result.ai && !scored.find((s) => s.id === result.ai)) scored.unshift({ id: result.ai, score: 0.8 });
    if (scored[0] && scored[0].score >= 0.9 && (!scored[1] || scored[1].score < scored[0].score - 0.1)) {
      return { status: 'matched', product_id: scored[0].id, reason: 'Name', candidates: scored.map((s) => s.id) };
    }
    if (scored.length) return { status: 'ambiguous', product_id: result.ai || scored[0].id, reason: 'ähnlich', candidates: scored.map((s) => s.id) };
    const catName = categories.some((c) => c.name === it.category) ? it.category : guessCategoryName(generic) || guessCategoryName(it.name);
    const cat = categories.find((c) => c.name === catName);
    return {
      status: 'new', product_id: null, candidates: [],
      new_product: {
        name: generic.slice(0, 120), brand: it.brand || null, category_id: cat?.id || null,
        unit: UNIT_KEYS.includes(it.unit) ? (it.unit === 'kg' && !/obst|gemüse|fleisch|käse/i.test(catName || '') ? 'kg' : it.unit) : 'Stk',
        package_size: it.package_size || null, package_unit: it.package_unit || null,
        default_location_id: suggestLocation(hid, catName),
      },
    };
  }

  /** Erkennung und Entwurf. Liefert vorhandenen Entwurf zurück, wenn dasselbe Foto erneut hochgeladen wird. */
  async function analyze(hid, uid, buf) {
    if (!buf?.length) throw bad('Kein Bild empfangen.');
    if (!(await checkImage(buf))) throw bad('Das Bild konnte nicht gelesen werden. Bitte ein Foto (JPEG/PNG) aufnehmen.');
    const hash = sha256(buf);
    const same = st("SELECT * FROM receipts WHERE household_id = ? AND image_hash = ? AND status != 'discarded' ORDER BY created_at DESC").get(hid, hash);
    if (same?.status === 'confirmed') {
      throw conflict(`Dieser Kassenbon wurde bereits am ${fmtDate(same.confirmed_at?.slice(0, 10))} erfasst und gebucht.`, { receipt_id: same.id, duplicate: 'image' });
    }
    if (same?.status === 'draft') return getDraft(hid, same.id);

    const settings = core.householdSettings(hid);
    const categories = st('SELECT * FROM categories WHERE household_id = ? ORDER BY sort_order').all(hid);
    const products = st('SELECT * FROM products WHERE household_id = ? AND archived = 0').all(hid);
    let result = null, engine = null, warning = null, rawText = null;
    if (aiAvailable(config) && settings.ai_receipts !== false) {
      try {
        const jpeg = await prepareForAi(buf);
        result = await ai(jpeg, { categories: categories.map((c) => c.name), catalog: products.map((p) => ({ id: p.id, name: p.name, brand: p.brand, unit: p.unit })) }, config);
        engine = 'ai';
        if (result.is_receipt === false) throw bad('Auf dem Foto ist kein Kassenbon zu erkennen.');
      } catch (e) {
        if (e.status === 400 && e.message?.startsWith('Auf dem Foto')) throw e;
        console.warn('[bon] KI-Erkennung fehlgeschlagen, nutze OCR:', e.message);
        warning = 'Die KI-Erkennung war nicht erreichbar. Es wurde die lokale Texterkennung verwendet – bitte Positionen genau prüfen.';
        result = null;
      }
    }
    if (!result) {
      const o = await ocr(buf);
      rawText = o.text;
      result = parseReceiptText(o.text);
      engine = 'ocr';
      if (!result.items.length) {
        throw bad('Auf dem Foto wurden keine Positionen erkannt. Bitte den Bon gerade, vollständig, scharf und gut beleuchtet fotografieren.');
      }
      if (o.confidence < 60) warning = 'Der Bon ist schwer lesbar. Bitte alle Positionen genau prüfen.';
    }
    const products2 = products;
    const items = (result.items || [])
      .filter((it) => (it.kind || 'product') === 'product' && it.quantity > 0)
      .map((it, i) => {
        const m = matchItem(hid, it, products2, categories);
        const p = m.product_id ? products2.find((x) => x.id === m.product_id) : null;
        return {
          key: `i${i}`, raw_text: it.raw_text || it.name, name: it.name, generic_name: it.generic_name || genericName(it.name),
          quantity: r3(it.quantity), unit: it.unit || 'Stk', unit_price: it.unit_price ?? null, total_price: it.total_price ?? null,
          status: m.status, product_id: m.product_id, candidates: m.candidates, match_reason: m.reason || null,
          new_product: m.new_product || null, location_id: p?.default_location_id || m.new_product?.default_location_id || null,
          include: true,
        };
      });
    // Schon über Liste/Scanner gebuchte Produkte (letzte 12 h) markieren, damit sie nicht doppelt gezählt werden
    const since = new Date(Date.now() - 12 * 3600 * 1000).toISOString();
    for (const it of items) {
      if (!it.product_id) continue;
      const prev = st(`SELECT SUM(pi.quantity) AS q FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id
                       WHERE pi.product_id = ? AND p.source != 'receipt' AND p.created_at >= ?`).get(it.product_id, since);
      if (prev?.q > 0) { it.already_booked = prev.q; it.include = false; }
    }
    const fp = fingerprint(result, items.length);
    const id = newId();
    st(`INSERT INTO receipts (id, household_id, status, image_hash, fingerprint, engine, store_name, purchased_at, total, data, raw_text, user_id)
        VALUES (?,?, 'draft', ?,?,?,?,?,?,?,?,?)`).run(id, hid, hash, fp, engine, result.store_name || null, result.purchased_at || null,
      result.total ?? null, JSON.stringify({ items, warning, notes: result.notes || null, time: result.purchased_time || null }), rawText, uid);
    return getDraft(hid, id);
  }

  function getDraft(hid, id) {
    const r = st('SELECT * FROM receipts WHERE id = ? AND household_id = ?').get(id, hid);
    if (!r) throw notFound('Kassenbon nicht gefunden.');
    const data = JSON.parse(r.data);
    let duplicate = null;
    if (r.status === 'draft' && r.fingerprint) {
      const d = st("SELECT id, confirmed_at FROM receipts WHERE household_id = ? AND fingerprint = ? AND status = 'confirmed' AND id != ?").get(hid, r.fingerprint, r.id);
      if (d) duplicate = { receipt_id: d.id, confirmed_at: d.confirmed_at };
    }
    return { id: r.id, status: r.status, engine: r.engine, store_name: r.store_name, purchased_at: r.purchased_at, total: r.total,
      items: data.items, warning: data.warning, notes: data.notes, duplicate, purchase_id: r.purchase_id, created_at: r.created_at };
  }

  /** Bestätigung: nur ausgewählte Positionen werden gebucht. Läuft innerhalb einer Transaktion (Route). */
  function confirm(hid, uid, id, body) {
    const r = st('SELECT * FROM receipts WHERE id = ? AND household_id = ?').get(id, hid);
    if (!r) throw notFound('Kassenbon nicht gefunden.');
    if (r.status === 'confirmed') throw conflict('Dieser Kassenbon wurde bereits gebucht.', { receipt_id: r.id, duplicate: 'confirmed' });
    if (r.status === 'discarded') throw conflict('Dieser Kassenbon wurde verworfen.');
    const items = (Array.isArray(body.items) ? body.items : []).filter((x) => x.include !== false);
    if (!items.length) throw bad('Bitte mindestens eine Position zum Buchen auswählen.');
    const meta = {
      store_name: body.store_name !== undefined ? body.store_name : r.store_name,
      purchased_at: body.purchased_at !== undefined ? body.purchased_at : r.purchased_at,
      total: body.total !== undefined ? body.total : r.total,
    };
    const fp = fingerprint(meta, JSON.parse(r.data).items.length);
    if (fp && !body.force) {
      const d = st("SELECT confirmed_at FROM receipts WHERE household_id = ? AND fingerprint = ? AND status = 'confirmed'").get(hid, fp);
      if (d) {
        throw conflict(`Ein Kassenbon mit gleichem Händler, Datum, Betrag und gleicher Positionszahl wurde bereits am ${fmtDate(d.confirmed_at.slice(0, 10))} gebucht.`, { duplicate: 'fingerprint' });
      }
    }
    const res = core.bookPurchase(hid, uid, {
      source: 'receipt', receipt_id: r.id, ...meta,
      items: items.map((x) => ({ product_id: x.product_id || undefined, new_product: x.product_id ? undefined : x.new_product,
        quantity: x.quantity, location_id: x.location_id, unit_price: x.unit_price, total_price: x.total_price,
        best_before: x.best_before, raw_text: x.raw_text })),
    });
    st("UPDATE receipts SET status = 'confirmed', confirmed_at = ?, purchase_id = ?, fingerprint = ?, store_name = ?, purchased_at = ?, total = ? WHERE id = ?")
      .run(now(), res.purchase_id, fp, meta.store_name || null, meta.purchased_at || null, meta.total ?? null, r.id);
    return res;
  }

  function discard(hid, id) {
    const r = st('SELECT * FROM receipts WHERE id = ? AND household_id = ?').get(id, hid);
    if (!r) throw notFound('Kassenbon nicht gefunden.');
    if (r.status === 'confirmed') throw conflict('Ein gebuchter Kassenbon kann nicht verworfen werden.');
    st("UPDATE receipts SET status = 'discarded' WHERE id = ?").run(id);
    return { ok: true };
  }

  return { analyze, getDraft, confirm, discard, aiEnabled: () => aiAvailable(config) };
}
