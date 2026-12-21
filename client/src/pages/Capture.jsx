// Einkauf erfassen: Kassenbon fotografieren, Barcode scannen, manuelle Eingabe
import React, { useMemo, useState } from 'react';
import { Camera, ScanBarcode, PencilLine, ChevronLeft, AlertTriangle, Sparkles, Trash2, Check, ImageUp } from 'lucide-react';
import { useApp, toast, showError, refresh } from '../store.js';
import { HANDY } from '../mode.js';
import { api, send, ApiError } from '../api.js';
import { Sheet, Field, NumInput, Stepper, LocationSelect, CategorySelect, UnitSelect, ProductThumb, Spinner, Badge, cx, confirmDialog, euro, fmtDate } from '../ui.jsx';
import { ProductForm, emptyProduct, productPayload } from '../components/ProductForm.jsx';
import { Scanner } from '../scanner.jsx';
import { fmtQty, norm, similarity, unitLabel } from '../../../shared/logic.js';
import { go } from '../App.jsx';

export default function Capture({ mode }) {
  if (mode === 'receipt') return <ReceiptCapture />;
  if (mode === 'barcode') return <BarcodeCapture />;
  if (mode === 'manual') return <ManualCapture />;
  return (
    <div className="page">
      <h1 className="page-title">Einkauf erfassen</h1>
      <div className="capture-cards">
        <a className="capture-card" href="#/capture/receipt"><Camera size={34} /><b>Kassenbon fotografieren</b><span>Alle Produkte werden automatisch erkannt und nach Bestätigung eingebucht.</span></a>
        <a className="capture-card" href="#/capture/barcode"><ScanBarcode size={34} /><b>Barcode scannen</b><span>Produkte einzeln scannen – für Einkauf oder Verbrauch.</span></a>
        <a className="capture-card" href="#/capture/manual"><PencilLine size={34} /><b>Manuell eingeben</b><span>Produkt mit Menge, Lagerort und MHD erfassen.</span></a>
      </div>
    </div>
  );
}

function Back({ title }) {
  return <div className="page-head"><a className="icon-btn" href="#/capture" aria-label="Zurück"><ChevronLeft size={24} /></a><h1 className="page-title">{title}</h1></div>;
}

/* ===================== Kassenbon ===================== */
async function compressImage(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.88));
    return blob && blob.size < file.size ? blob : file;
  } catch { return file; }
}

function ReceiptCapture() {
  const aiOn = useApp((s) => s.state.ai_receipts && s.state.household.settings.ai_receipts !== false);
  const [phase, setPhase] = useState('idle');
  const [draft, setDraft] = useState(null);
  const [err, setErr] = useState('');
  async function onFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setErr(''); setPhase('upload');
    try {
      const blob = await compressImage(f);
      const r = await api.raw('POST', '/api/receipts', blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } });
      setDraft(r); setPhase('review');
    } catch (x) { setErr(x.message); setPhase('idle'); }
  }
  if (phase === 'review' && draft) return <ReceiptReview draft={draft} onDone={() => { setDraft(null); setPhase('idle'); }} />;
  return (
    <div className="page">
      <Back title="Kassenbon erfassen" />
      {phase === 'upload' ? <Spinner label={aiOn ? 'Bon wird mit KI gelesen … (ca. 10–30 s)' : HANDY ? 'Bon wird auf dem Handy gelesen … (beim ersten Mal wird die Texterkennung geladen, ca. 5 MB)' : 'Bon wird gelesen …'} /> : (
        <div className="card center stack">
          <Camera size={48} className="accent" />
          <p>Den Bon glatt auf eine dunkle Fläche legen, vollständig und scharf fotografieren.</p>
          <label className="btn primary big block"><Camera size={20} /> Kassenbon fotografieren<input type="file" accept="image/*" capture="environment" hidden onChange={onFile} data-testid="receipt-camera" /></label>
          <label className="btn block"><ImageUp size={18} /> Foto aus Galerie wählen<input type="file" accept="image/*" hidden onChange={onFile} data-testid="receipt-file" /></label>
          {err && <p className="error" role="alert">{err}</p>}
          <p className="muted small">{aiOn ? <><Sparkles size={14} /> KI-Erkennung aktiv: Das Foto wird zur Auswertung an die Claude-API (Anthropic) übertragen und dort nicht gespeichert.</> : HANDY ? 'Texterkennung direkt auf dem Handy (keine Übertragung an Dritte).' : 'Lokale Texterkennung auf dem eigenen Server (keine Übertragung an Dritte).'}</p>
        </div>
      )}
    </div>
  );
}

function ReceiptReview({ draft, onDone }) {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const [meta, setMeta] = useState({ store_name: draft.store_name || '', purchased_at: draft.purchased_at || new Date().toISOString().slice(0, 10), total: draft.total });
  const [rows, setRows] = useState(draft.items.map((i) => ({ ...i, new_product: i.new_product || { name: i.generic_name, unit: i.unit, category_id: null } })));
  const [busy, setBusy] = useState(false);
  const upd = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const included = rows.filter((r) => r.include);
  const problems = included.filter((r) => !r.location_id || (!r.product_id && !r.new_product?.name));
  const sum = included.reduce((s, r) => s + (r.total_price || 0), 0);
  const sortedProducts = useMemo(() => [...state.products].filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name, 'de')), [state.products]);

  async function confirm(force = false) {
    setBusy(true);
    try {
      await api.post(`/api/receipts/${draft.id}/confirm`, { ...meta, force, items: rows.map((r) => ({ ...r, new_product: r.product_id ? undefined : { ...r.new_product, default_location_id: r.location_id } })) });
      await refresh();
      toast(`${included.length} Positionen ins Inventar gebucht.`);
      onDone();
      go('dashboard');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.details?.duplicate === 'fingerprint') {
        if (await confirmDialog({ title: 'Möglicherweise doppelt', text: `${e.message} Wirklich ein weiterer Einkauf?`, ok: 'Trotzdem buchen', danger: true })) { setBusy(false); return confirm(true); }
      } else showError(e);
    } finally { setBusy(false); }
  }
  async function discard() {
    await api.post(`/api/receipts/${draft.id}/discard`).catch(() => {});
    onDone();
  }

  return (
    <div className="page">
      <div className="page-head"><button className="icon-btn" onClick={discard} aria-label="Verwerfen"><ChevronLeft size={24} /></button><h1 className="page-title">Bon prüfen</h1>
        <Badge kind={draft.engine === 'ai' ? 'info' : 'neutral'}>{draft.engine === 'ai' ? 'KI' : 'OCR'}</Badge></div>
      {draft.duplicate && <div className="alert danger"><AlertTriangle size={18} /> Ein Bon mit gleichem Händler, Datum und Betrag wurde bereits am {fmtDate(draft.duplicate.confirmed_at)} gebucht.</div>}
      {draft.warning && <div className="alert warn"><AlertTriangle size={18} /> {draft.warning}</div>}
      <div className="card form-grid">
        <Field label="Händler"><input className="input" value={meta.store_name} onChange={(e) => setMeta({ ...meta, store_name: e.target.value })} /></Field>
        <Field label="Datum"><input className="input" type="date" value={meta.purchased_at} onChange={(e) => setMeta({ ...meta, purchased_at: e.target.value })} /></Field>
        <Field label="Summe laut Bon (€)"><NumInput value={meta.total} onChange={(v) => setMeta({ ...meta, total: v })} /></Field>
        <div className="field"><span className="field-label">Summe gewählter Positionen</span><b className={cx(meta.total && Math.abs(sum - meta.total) > 0.05 && 'warn-text')}>{euro(sum)}</b></div>
      </div>
      <ul className="receipt-rows">
        {rows.map((r, i) => {
          const p = r.product_id ? derived.productsById.get(r.product_id) : null;
          const statusBadge = r.status === 'matched' ? <Badge kind="ok">zugeordnet</Badge> : r.status === 'ambiguous' ? <Badge kind="warn">bitte prüfen</Badge> : <Badge kind="info">neues Produkt</Badge>;
          return (
            <li key={r.key} className={cx('receipt-row', !r.include && 'muted-row', r.status === 'ambiguous' && r.include && 'attention')} data-testid="receipt-row">
              <div className="row between">
                <label className="row gap-s"><input type="checkbox" checked={r.include} onChange={(e) => upd(i, { include: e.target.checked })} aria-label={`${r.raw_text} übernehmen`} /> <code className="raw">{r.raw_text}</code></label>
                {r.include && statusBadge}
              </div>
              {r.already_booked && <p className="small warn-text">Bereits kürzlich über Liste, Scanner oder manuell gebucht ({r.already_booked}) – deshalb abgewählt.</p>}
              {r.include && (
                <div className="receipt-grid">
                  <Field label="Produkt" className="span2">
                    <select className="input" value={r.product_id || '__new'} onChange={(e) => {
                      const v = e.target.value;
                      if (v === '__new') upd(i, { product_id: null, status: 'new' });
                      else { const np = derived.productsById.get(v); upd(i, { product_id: v, status: 'matched', location_id: r.location_id || np?.default_location_id || null }); }
                    }}>
                      <option value="__new">➕ Neues Produkt anlegen</option>
                      {r.candidates?.length > 0 && <optgroup label="Vorschläge">{r.candidates.map((id) => derived.productsById.get(id) && <option key={`c${id}`} value={id}>{derived.productsById.get(id).name}</option>)}</optgroup>}
                      <optgroup label="Alle Produkte">{sortedProducts.map((x) => <option key={x.id} value={x.id}>{x.name}{x.brand ? ` (${x.brand})` : ''}</option>)}</optgroup>
                    </select>
                  </Field>
                  {!r.product_id && (
                    <>
                      <Field label="Name des neuen Produkts" className="span2"><input className="input" value={r.new_product.name} onChange={(e) => upd(i, { new_product: { ...r.new_product, name: e.target.value } })} /></Field>
                      <Field label="Kategorie"><CategorySelect value={r.new_product.category_id} onChange={(v) => upd(i, { new_product: { ...r.new_product, category_id: v } })} /></Field>
                      <Field label="Einheit"><UnitSelect value={r.new_product.unit} onChange={(v) => upd(i, { new_product: { ...r.new_product, unit: v } })} /></Field>
                    </>
                  )}
                  <Field label={`Menge${p ? ` (${unitLabel(p.unit, 2)})` : ''}`}><NumInput value={r.quantity} onChange={(v) => upd(i, { quantity: v })} /></Field>
                  <Field label="Preis gesamt €"><NumInput value={r.total_price} onChange={(v) => upd(i, { total_price: v, unit_price: v && r.quantity ? Math.round((v / r.quantity) * 100) / 100 : null })} /></Field>
                  <Field label="Lagerort *" className="span2"><LocationSelect value={r.location_id} onChange={(v) => upd(i, { location_id: v })} /></Field>
                  <Field label="MHD (optional)"><input className="input" type="date" value={r.best_before || ''} onChange={(e) => upd(i, { best_before: e.target.value || null })} /></Field>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {problems.length > 0 && <p className="warn-text small">Bei {problems.length} Position(en) fehlt noch der Lagerort oder Produktname.</p>}
      <div className="sticky-actions">
        <button className="btn ghost" onClick={discard}><Trash2 size={18} /> Verwerfen</button>
        <button className="btn primary" disabled={busy || problems.length > 0 || !included.length} onClick={() => confirm(false)}><Check size={18} /> {included.length} Positionen buchen</button>
      </div>
    </div>
  );
}

/* ===================== Barcode ===================== */
/** Ergebnis zu einem unbekannten Barcode: Produktdatenbank-Vorschlag oder manuelle Anlage */
export function BarcodeResult({ code, onDone }) {
  const [res, setRes] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  React.useEffect(() => {
    let live = true;
    api.get(`/api/barcode/${encodeURIComponent(code)}`).then((r) => {
      if (!live) return;
      setRes(r);
      if (r.product) { onDone(r.product); return; }
      const x = r.external;
      setForm(emptyProduct(x ? { name: x.name, brand: x.brand || '', barcode: code, image_url: x.image_url, package_size: x.package_size, package_unit: x.package_unit, unit: x.unit || 'Stk', category_id: x.category_id || null } : { barcode: code }));
    }).catch((e) => { showError(e); setRes({}); setForm(emptyProduct({ barcode: code })); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);
  if (!res || !form) return <Spinner label="Produkt wird gesucht …" />;
  async function create(e) {
    e.preventDefault(); setBusy(true);
    try { const p = await api.post('/api/products', productPayload(form)); await refresh(); toast(`${p.name} angelegt.`); onDone(p); } catch (x) { showError(x); } finally { setBusy(false); }
  }
  async function attach() {
    try { const p = await api.patch(`/api/products/${res.similar.id}`, { barcode: code }); await refresh(); onDone(p); } catch (x) { showError(x); }
  }
  return (
    <form onSubmit={create} className="stack">
      <p className="small">Barcode <code>{code}</code>: {res.external ? <>gefunden in <b>{res.external.source}</b>{res.external.quantity_text ? ` (${res.external.quantity_text})` : ''}. Bitte prüfen und speichern.</> : 'nicht bekannt. Bitte das Produkt einmalig anlegen – danach wird es sofort erkannt.'}</p>
      {res.similar && <button type="button" className="btn block" onClick={attach}>Barcode dem vorhandenen Produkt „{res.similar.name}“ zuordnen</button>}
      <ProductForm value={form} onChange={setForm} />
      <div className="row end gap"><button type="button" className="btn ghost" onClick={() => onDone(null)}>Abbrechen</button><button className="btn primary" disabled={busy}>Produkt speichern</button></div>
    </form>
  );
}

const SCAN_MODES = { purchase: 'Einkauf einbuchen', consume: 'Verbrauch ausbuchen', info: 'Nur nachschlagen' };

function BarcodeCapture() {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const [mode, setMode] = useState('purchase');
  const [scan, setScan] = useState(false);
  const [unknown, setUnknown] = useState(null);
  const [basket, setBasket] = useState([]);
  const [consume, setConsume] = useState(null);
  const [info, setInfo] = useState(null);
  const [storeName, setStoreName] = useState('');
  const [busy, setBusy] = useState(false);

  function addToBasket(p) {
    setBasket((b) => {
      const i = b.findIndex((x) => x.product_id === p.id);
      if (i >= 0) return b.map((x, j) => (j === i ? { ...x, quantity: x.quantity + 1 } : x));
      return [...b, { product_id: p.id, quantity: 1, location_id: p.default_location_id || null, unit_price: null, best_before: null }];
    });
  }

  async function onCode(code) {
    const p = state.products.find((x) => x.barcode === code && !x.archived);
    if (!p) { setScan(false); setUnknown(code); return { keep: false }; }
    if (mode === 'purchase') { addToBasket(p); return { keep: true, msg: `+1 ${p.name} im Korb. Nächstes Produkt …` }; }
    if (mode === 'consume') {
      const s = derived.summaries.get(p.id);
      if (!s?.total) return { keep: true, msg: `${p.name}: kein Bestand vorhanden.` };
      if (s.byLocation.length === 1) {
        const r = await send('POST', '/api/stock/remove', { product_id: p.id, location_id: s.byLocation[0].location_id, quantity: 1, type: 'consume' });
        refresh();
        return { keep: true, msg: r?.queued ? `−1 ${p.name} (offline gespeichert)` : `−1 ${p.name} ausgebucht. Rest: ${fmtQty(r.total, p.unit)}` };
      }
      setScan(false); setConsume(p); return { keep: false };
    }
    setScan(false); setInfo(p); return { keep: false };
  }

  async function book() {
    setBusy(true);
    try {
      await api.post('/api/purchases', { source: 'barcode', store_name: storeName || null, items: basket });
      await refresh();
      toast(`${basket.length} Produkte ins Inventar gebucht.`);
      setBasket([]);
    } catch (e) { showError(e); } finally { setBusy(false); }
  }
  const missingLoc = basket.some((b) => !b.location_id);

  return (
    <div className="page">
      <Back title="Barcode scannen" />
      <div className="seg">{Object.entries(SCAN_MODES).map(([k, v]) => <button key={k} className={cx(mode === k && 'on')} onClick={() => setMode(k)}>{v}</button>)}</div>
      <button className="btn primary big block" onClick={() => setScan(true)}><ScanBarcode size={22} /> Scanner starten</button>
      <p className="muted small center">Unterstützt EAN-13, EAN-8, UPC-A/E, Code 128, Code 39, ITF und QR. Unbekannte Codes werden in Open Food Facts nachgeschlagen.</p>
      {mode === 'purchase' && basket.length > 0 && (
        <div className="card">
          <h3>Korb ({basket.length})</h3>
          <ul className="checkout">
            {basket.map((b, i) => {
              const p = derived.productsById.get(b.product_id);
              const upd = (patch) => setBasket(basket.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <li key={b.product_id}>
                  <div className="row gap"><ProductThumb product={p} size={36} /><b className="grow">{p?.name}</b><button className="icon-btn" aria-label="Entfernen" onClick={() => setBasket(basket.filter((_, j) => j !== i))}><Trash2 size={18} /></button></div>
                  <div className="checkout-grid">
                    <Field label="Menge" group><Stepper value={b.quantity} onChange={(v) => upd({ quantity: v || 1 })} min={1} unit={p?.unit} /></Field>
                    <Field label="Lagerort"><LocationSelect value={b.location_id} onChange={(v) => upd({ location_id: v })} /></Field>
                    <Field label="Preis/Einheit €"><NumInput value={b.unit_price} onChange={(v) => upd({ unit_price: v })} placeholder="optional" /></Field>
                    <Field label="MHD"><input className="input" type="date" value={b.best_before || ''} onChange={(e) => upd({ best_before: e.target.value || null })} /></Field>
                  </div>
                </li>
              );
            })}
          </ul>
          <Field label="Geschäft (optional)"><input className="input" value={storeName} onChange={(e) => setStoreName(e.target.value)} /></Field>
          <button className="btn primary block" disabled={busy || missingLoc} onClick={book}>Einkauf buchen</button>
          {missingLoc && <p className="warn-text small">Bitte für jedes Produkt einen Lagerort wählen.</p>}
        </div>
      )}
      {scan && <Scanner title={SCAN_MODES[mode]} onCode={onCode} onClose={() => setScan(false)} />}
      {unknown && (
        <Sheet title="Neues Produkt" onClose={() => setUnknown(null)}>
          <BarcodeResult code={unknown} onDone={(p) => { setUnknown(null); if (p) { if (mode === 'purchase') addToBasket(p); else setInfo(p); } }} />
        </Sheet>
      )}
      {consume && <ConsumeSheet product={consume} onClose={() => setConsume(null)} />}
      {info && (
        <Sheet title={info.name} onClose={() => setInfo(null)} footer={<button className="btn primary" onClick={() => go(`product/${info.id}`)}>Details</button>}>
          <StockLines product={info} />
        </Sheet>
      )}
    </div>
  );
}

export function StockLines({ product }) {
  const derived = useApp((s) => s.derived);
  const s = derived.summaries.get(product.id);
  if (!s?.total) return <p className="muted">Kein Bestand vorhanden.</p>;
  return (
    <ul className="plain">
      <li><b>Gesamt: {fmtQty(s.total, product.unit)}</b></li>
      {s.byLocation.map((l) => <li key={l.location_id}>📍 {derived.paths[l.location_id]}: {fmtQty(l.quantity, product.unit)}</li>)}
    </ul>
  );
}

/** Ausbuchen (Verbrauch, Entnahme, Entsorgung) mit Lagerortwahl und Einheitenumrechnung */
export function ConsumeSheet({ product, lotId, onClose, defaultType = 'consume' }) {
  const derived = useApp((s) => s.derived);
  const s = derived.summaries.get(product.id);
  const locs = s?.byLocation || [];
  const [loc, setLoc] = useState(locs.length === 1 ? locs[0].location_id : null);
  const [qty, setQty] = useState(1);
  const [inputUnit, setInputUnit] = useState(product.unit);
  const [type, setType] = useState(defaultType);
  const [busy, setBusy] = useState(false);
  const canConvert = product.package_size > 0 && product.package_unit && product.package_unit !== product.unit;
  const avail = lotId ? null : loc ? locs.find((l) => l.location_id === loc)?.quantity : s?.total;
  async function submit() {
    setBusy(true);
    try {
      const r = await send('POST', '/api/stock/remove', { product_id: product.id, location_id: lotId ? undefined : loc, lot_id: lotId, quantity: qty, type, input_unit: inputUnit !== product.unit ? inputUnit : undefined });
      await refresh();
      toast(r?.queued ? 'Offline gespeichert.' : `Ausgebucht. Neuer Bestand: ${fmtQty(r.total, product.unit)}`);
      onClose();
    } catch (e) { showError(e); } finally { setBusy(false); }
  }
  return (
    <Sheet title={`${product.name} ausbuchen`} onClose={onClose} footer={<button className="btn primary" disabled={busy || (!lotId && locs.length > 1 && !loc)} onClick={submit}>Ausbuchen</button>}>
      <div className="seg">{[['consume', 'Verbraucht'], ['remove', 'Entnommen'], ['discard', 'Entsorgt']].map(([k, v]) => <button key={k} className={cx(type === k && 'on')} onClick={() => setType(k)}>{v}</button>)}</div>
      {!lotId && locs.length > 1 && (
        <Field label="Von welchem Lagerort?" group>
          <div className="loc-choices">
            {locs.map((l) => <button key={l.location_id} className={cx('choice', loc === l.location_id && 'on')} onClick={() => setLoc(l.location_id)}>{derived.paths[l.location_id]} <small>{fmtQty(l.quantity, product.unit)}</small></button>)}
          </div>
        </Field>
      )}
      <Field label="Menge" group><div className="row gap-s"><Stepper value={qty} onChange={(v) => setQty(v || 0)} step={inputUnit === product.unit ? 1 : 50} />
        {canConvert && <select className="input narrow" value={inputUnit} onChange={(e) => { setInputUnit(e.target.value); setQty(e.target.value === product.unit ? 1 : Math.min(product.package_size, 100)); }} aria-label="Einheit">
          <option value={product.unit}>{unitLabel(product.unit, 2)}</option><option value={product.package_unit}>{product.package_unit}</option></select>}
        {!canConvert && <span>{unitLabel(product.unit, qty)}</span>}
      </div></Field>
      {avail !== null && avail !== undefined && <p className="muted small">Verfügbar: {fmtQty(avail, product.unit)}{canConvert ? ` (1 ${unitLabel(product.unit, 1)} = ${product.package_size} ${product.package_unit})` : ''}</p>}
    </Sheet>
  );
}

/* ===================== Manuell ===================== */
function ManualCapture() {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const [form, setForm] = useState(emptyProduct());
  const [stock, setStock] = useState({ quantity: 1, location_id: null, best_before: null, unit_price: null });
  const [existing, setExisting] = useState(null);
  const [busy, setBusy] = useState(false);
  const suggestions = useMemo(() => {
    const q = norm(form.name);
    if (q.length < 2 || existing) return [];
    return state.products.filter((p) => !p.archived && (norm(p.name).includes(q) || similarity(q, p.name) > 0.7)).slice(0, 5);
  }, [form.name, state.products, existing]);

  async function submit(e) {
    e.preventDefault(); setBusy(true);
    try {
      if (existing) {
        await api.post('/api/purchases', { source: 'manual', items: [{ product_id: existing.id, quantity: stock.quantity, location_id: stock.location_id || existing.default_location_id, best_before: stock.best_before, unit_price: stock.unit_price }] });
        toast(`${fmtQty(stock.quantity, existing.unit)} ${existing.name} eingebucht.`);
      } else {
        const loc = stock.location_id || form.default_location_id;
        const body = { ...productPayload(form), ...(stock.quantity > 0 ? { quantity: stock.quantity, location_id: loc, best_before: stock.best_before, unit_price: stock.unit_price } : {}) };
        const p = await api.post('/api/products', body);
        toast(`${p.name} angelegt.`);
      }
      await refresh();
      setForm(emptyProduct()); setExisting(null); setStock({ quantity: 1, location_id: null, best_before: null, unit_price: null });
    } catch (x) { showError(x); } finally { setBusy(false); }
  }

  return (
    <div className="page">
      <Back title="Manuell erfassen" />
      <form className="card" onSubmit={submit}>
        {existing ? (
          <>
            <div className="row gap"><ProductThumb product={existing} /><div className="grow"><b>{existing.name}</b><div className="small muted">Vorhandenes Produkt – Bestand wird erhöht.</div></div><button type="button" className="btn small" onClick={() => setExisting(null)}>Anderes</button></div>
            <StockLines product={existing} />
            <div className="form-grid">
              <Field label="Menge" group><Stepper value={stock.quantity} onChange={(v) => setStock({ ...stock, quantity: v || 1 })} min={0} unit={existing.unit} /></Field>
              <Field label="Lagerort"><LocationSelect value={stock.location_id ?? existing.default_location_id} onChange={(v) => setStock({ ...stock, location_id: v })} /></Field>
              <Field label="Mindesthaltbarkeit"><input className="input" type="date" value={stock.best_before || ''} onChange={(e) => setStock({ ...stock, best_before: e.target.value || null })} /></Field>
              <Field label="Preis je Einheit (€)"><NumInput value={stock.unit_price} onChange={(v) => setStock({ ...stock, unit_price: v })} placeholder="optional" /></Field>
            </div>
          </>
        ) : (
          <>
            <ProductForm value={form} onChange={setForm} withStock stock={stock} onStock={setStock} />
            {suggestions.length > 0 && (
              <div className="alert info small">Schon vorhanden? {suggestions.map((p) => <button type="button" key={p.id} className="chip" onClick={() => setExisting(p)}>{p.name}</button>)}</div>
            )}
          </>
        )}
        <button className="btn primary block" disabled={busy || (!existing && !form.name) || (stock.quantity > 0 && !(stock.location_id || (existing ? existing.default_location_id : form.default_location_id)))}>
          {existing ? 'Bestand einbuchen' : 'Produkt speichern'}
        </button>
      </form>
    </div>
  );
}
