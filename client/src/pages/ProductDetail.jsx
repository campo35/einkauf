// Produktdetails: Bestand je Lagerort und Charge, Buchungen, Bearbeiten, Preise, Historie
import React, { useEffect, useState } from 'react';
import { ChevronLeft, Minus, Plus, ArrowRightLeft, Trash2, ShoppingCart, Pencil, ClipboardCheck } from 'lucide-react';
import { useApp, refresh, showError, toast } from '../store.js';
import { api, send } from '../api.js';
import { Sheet, Field, NumInput, Stepper, LocationSelect, ProductThumb, Badge, Empty, confirmDialog, euro, fmtDate, fmtDateTime, cx } from '../ui.jsx';
import { ProductForm, productPayload } from '../components/ProductForm.jsx';
import { ConsumeSheet } from './Capture.jsx';
import { fmtQty, fmtNum, MOVEMENT_TYPES, expiryState, unitLabel } from '../../../shared/logic.js';
import { go } from '../App.jsx';

export default function ProductDetail({ id }) {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const p = derived.productsById.get(id);
  const [tab, setTab] = useState('stock');
  const [sheet, setSheet] = useState(null);
  const [hist, setHist] = useState(null);
  useEffect(() => { if (p) api.get(`/api/products/${id}/history`).then(setHist).catch(() => {}); }, [id, state.version]);
  if (!p) return <Empty icon="🔍" title="Produkt nicht gefunden"><a href="#/inventory">Zum Inventar</a></Empty>;
  const s = derived.summaries.get(p.id);
  const lots = state.lots.filter((l) => l.product_id === p.id).sort((a, b) => (derived.paths[a.location_id] || '').localeCompare(derived.paths[b.location_id] || '') || (a.best_before || '9').localeCompare(b.best_before || '9'));
  const cat = derived.categoriesById.get(p.category_id);
  const onList = derived.openItemsByProduct.get(p.id);
  const low = p.min_stock > 0 && (s?.total || 0) < p.min_stock;

  async function addToList() {
    try { await api.post(`/api/recommendations/${p.id}/add`); await refresh(); toast('Auf die Einkaufsliste gesetzt.'); } catch (e) { showError(e); }
  }
  async function del() {
    if (!(await confirmDialog({ title: `${p.name} löschen?`, text: 'Bestand wird ausgebucht. Produkte mit Einkaufshistorie werden archiviert, damit Auswertungen erhalten bleiben.', ok: 'Löschen', danger: true }))) return;
    try { await api.del(`/api/products/${p.id}`); await refresh(); go('inventory'); } catch (e) { showError(e); }
  }

  return (
    <div className="page">
      <div className="page-head"><a className="icon-btn" href="#/inventory" aria-label="Zurück"><ChevronLeft size={24} /></a><h1 className="page-title">{p.name}</h1>
        <button className="icon-btn" onClick={() => setSheet({ t: 'edit' })} aria-label="Bearbeiten"><Pencil size={20} /></button></div>
      <div className="card product-head">
        <ProductThumb product={p} size={72} />
        <div className="grow">
          <div className="big-qty" data-testid="total">{fmtQty(s?.total || 0, p.unit)}</div>
          <div className="muted small">{cat ? `${cat.icon} ${cat.name}` : 'Ohne Kategorie'}{p.brand ? ` · ${p.brand}` : ''}{p.package_size ? ` · ${fmtNum(p.package_size)} ${p.package_unit || ''}` : ''}</div>
          <div className="row gap-s wrap">
            {p.min_stock > 0 && <Badge kind={low ? 'warn' : 'neutral'}>Mindestbestand {fmtNum(p.min_stock)}</Badge>}
            {p.barcode && <Badge>EAN {p.barcode}</Badge>}
            {onList && <Badge kind="info">auf der Liste</Badge>}
          </div>
        </div>
      </div>
      <div className="row gap-s wrap">
        <button className="btn primary" onClick={() => setSheet({ t: 'add' })}><Plus size={18} /> Zugang</button>
        <button className="btn" disabled={!s?.total} onClick={() => setSheet({ t: 'consume' })}><Minus size={18} /> Verbrauch</button>
        {!onList && <button className="btn" onClick={addToList}><ShoppingCart size={18} /> Auf die Liste</button>}
      </div>

      <div className="seg">
        {[['stock', 'Lagerorte'], ['prices', 'Preise'], ['history', 'Verlauf']].map(([k, v]) => <button key={k} className={cx(tab === k && 'on')} onClick={() => setTab(k)}>{v}</button>)}
      </div>

      {tab === 'stock' && (
        <div className="card">
          {!lots.length ? <p className="muted">Kein Bestand. Standard-Lagerort: {derived.paths[p.default_location_id] || '–'}</p> : (
            <ul className="lots">
              {lots.map((l) => {
                const ex = expiryState(l.best_before, derived.today, state.household.settings.expiry_days ?? 3);
                return (
                  <li key={l.id} className="lot" data-testid="lot">
                    <div className="grow">
                      <b>📍 {derived.paths[l.location_id]}</b>
                      <div className="small">{fmtQty(l.quantity, p.unit)}{l.best_before && <> · <span className={cx(ex === 'expired' && 'danger-text', ex === 'soon' && 'warn-text')}>MHD {fmtDate(l.best_before)}</span></>}</div>
                    </div>
                    <button className="icon-btn" aria-label="Ausbuchen" onClick={() => setSheet({ t: 'consume', lot: l })}><Minus size={18} /></button>
                    <button className="icon-btn" aria-label="Umlagern" onClick={() => setSheet({ t: 'move', lot: l })}><ArrowRightLeft size={18} /></button>
                    <button className="icon-btn" aria-label="Bestand korrigieren" onClick={() => setSheet({ t: 'set', lot: l })}><ClipboardCheck size={18} /></button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {tab === 'prices' && (
        <div className="card">
          <div className="kv"><span>Letzter Einkauf</span><b>{p.last_purchase ? fmtDate(p.last_purchase) : '–'}</b></div>
          <div className="kv"><span>Letzter Preis</span><b>{euro(p.last_price)}</b></div>
          <div className="kv"><span>Durchschnittspreis</span><b>{euro(p.avg_price)}</b></div>
          <div className="kv"><span>Anzahl Einkäufe</span><b>{p.purchase_count}</b></div>
          {hist?.by_store?.length > 0 && (<><h3>Preis nach Händler</h3><ul className="plain">{hist.by_store.map((b) => <li key={b.store_name} className="row between"><span>{b.store_name}</span><span>Ø {euro(b.avg_price)} <small className="muted">(min {euro(b.min_price)}, {b.n}×)</small></span></li>)}</ul></>)}
          <h3>Einkaufshistorie</h3>
          {!hist?.purchases?.length ? <p className="muted">Noch keine Einkäufe.</p> : (
            <ul className="plain">{hist.purchases.map((x, i) => <li key={i} className="row between"><span>{fmtDate(x.purchased_at)} · {x.store_name || '–'}</span><span>{fmtNum(x.quantity)} × {euro(x.unit_price)}</span></li>)}</ul>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="card">
          {!hist?.movements?.length ? <p className="muted">Keine Buchungen.</p> : (
            <ul className="plain history">
              {hist.movements.map((m) => (
                <li key={m.id}>
                  <span className={cx('mv', m.type)}>{MOVEMENT_TYPES[m.type]}</span>
                  <span className="grow">{m.type === 'move' ? `${fmtNum(m.quantity)} ${derived.paths[m.location_id] || 'gelöscht'} → ${derived.paths[m.to_location_id] || 'gelöscht'}` : `${m.quantity > 0 ? '+' : ''}${fmtNum(m.quantity)} ${unitLabel(p.unit, Math.abs(m.quantity))} · ${derived.paths[m.location_id] || 'gelöschter Ort'}`}
                    {m.note && <small className="muted"> · {m.note}</small>}</span>
                  <small className="muted">{fmtDateTime(m.created_at)}{m.user_name ? ` · ${m.user_name}` : ''}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <button className="btn ghost danger-text block" onClick={del}><Trash2 size={18} /> Produkt löschen</button>

      {sheet?.t === 'edit' && <EditSheet product={p} onClose={() => setSheet(null)} />}
      {sheet?.t === 'add' && <StockAddSheet product={p} onClose={() => setSheet(null)} />}
      {sheet?.t === 'consume' && <ConsumeSheet product={p} lotId={sheet.lot?.id} onClose={() => setSheet(null)} />}
      {sheet?.t === 'move' && <MoveSheet product={p} lot={sheet.lot} onClose={() => setSheet(null)} />}
      {sheet?.t === 'set' && <SetSheet product={p} lot={sheet.lot} onClose={() => setSheet(null)} />}
    </div>
  );
}

function EditSheet({ product, onClose }) {
  const [f, setF] = useState({ ...product });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api.patch(`/api/products/${product.id}`, productPayload(f)); await refresh(); toast('Gespeichert.'); onClose(); } catch (e) { showError(e); } finally { setBusy(false); }
  }
  return <Sheet title="Produkt bearbeiten" onClose={onClose} footer={<button className="btn primary" disabled={busy || !f.name} onClick={save}>Speichern</button>}><ProductForm value={f} onChange={setF} /></Sheet>;
}

export function StockAddSheet({ product, onClose }) {
  const [f, setF] = useState({ quantity: 1, location_id: product.default_location_id, best_before: null, unit_price: null, type: 'purchase' });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      if (f.type === 'purchase') await api.post('/api/purchases', { source: 'manual', items: [{ product_id: product.id, quantity: f.quantity, location_id: f.location_id, best_before: f.best_before, unit_price: f.unit_price }] });
      else await send('POST', '/api/stock/add', { product_id: product.id, quantity: f.quantity, location_id: f.location_id, best_before: f.best_before, type: 'correction', note: 'Nachträgliche Korrektur' });
      await refresh(); toast('Bestand erhöht.'); onClose();
    } catch (e) { showError(e); } finally { setBusy(false); }
  }
  return (
    <Sheet title={`${product.name} hinzufügen`} onClose={onClose} footer={<button className="btn primary" disabled={busy || !f.location_id || !f.quantity} onClick={save}>Buchen</button>}>
      <div className="seg">{[['purchase', 'Einkauf'], ['correction', 'Korrektur/Fund']].map(([k, v]) => <button key={k} className={cx(f.type === k && 'on')} onClick={() => setF({ ...f, type: k })}>{v}</button>)}</div>
      <Field label="Menge" group><Stepper value={f.quantity} onChange={(v) => setF({ ...f, quantity: v || 1 })} min={0} unit={product.unit} /></Field>
      <Field label="Lagerort"><LocationSelect value={f.location_id} onChange={(v) => setF({ ...f, location_id: v })} /></Field>
      <Field label="Mindesthaltbarkeit"><input className="input" type="date" value={f.best_before || ''} onChange={(e) => setF({ ...f, best_before: e.target.value || null })} /></Field>
      {f.type === 'purchase' && <Field label="Preis je Einheit (€)"><NumInput value={f.unit_price} onChange={(v) => setF({ ...f, unit_price: v })} placeholder="optional" /></Field>}
    </Sheet>
  );
}

function MoveSheet({ product, lot, onClose }) {
  const [to, setTo] = useState(null);
  const [qty, setQty] = useState(lot.quantity);
  const derived = useApp((s) => s.derived);
  async function save() {
    try { await send('POST', '/api/stock/move', { lot_id: lot.id, to_location_id: to, quantity: qty }); await refresh(); toast('Umgelagert.'); onClose(); } catch (e) { showError(e); }
  }
  return (
    <Sheet title="Umlagern" onClose={onClose} footer={<button className="btn primary" disabled={!to || !qty} onClick={save}>Verschieben</button>}>
      <p>Von <b>{derived.paths[lot.location_id]}</b> ({fmtQty(lot.quantity, product.unit)}{lot.best_before ? `, MHD ${fmtDate(lot.best_before)}` : ''})</p>
      <Field label="Menge" group><Stepper value={qty} onChange={(v) => setQty(Math.min(lot.quantity, v || 0))} unit={product.unit} /></Field>
      <Field label="Nach"><LocationSelect value={to} onChange={setTo} exclude={new Set([lot.location_id])} /></Field>
    </Sheet>
  );
}

function SetSheet({ product, lot, onClose }) {
  const derived = useApp((s) => s.derived);
  const atLoc = derived.summaries.get(product.id)?.byLocation.find((l) => l.location_id === lot.location_id)?.quantity || 0;
  const [qty, setQty] = useState(atLoc);
  async function save() {
    try { await send('POST', '/api/stock/set', { product_id: product.id, location_id: lot.location_id, quantity: qty ?? 0, note: 'Inventur/Korrektur' }); await refresh(); toast('Bestand korrigiert.'); onClose(); } catch (e) { showError(e); }
  }
  return (
    <Sheet title="Bestand korrigieren" onClose={onClose} footer={<button className="btn primary" onClick={save}>Übernehmen</button>}>
      <p>Tatsächliche Menge in <b>{derived.paths[lot.location_id]}</b> (bisher {fmtQty(atLoc, product.unit)}). Die Differenz wird als Korrektur protokolliert.</p>
      <Field label="Neue Menge" group><Stepper value={qty} onChange={(v) => setQty(v ?? 0)} unit={product.unit} /></Field>
    </Sheet>
  );
}
