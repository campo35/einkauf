// Übersicht: Bestand, Nachkaufempfehlungen, ablaufende Produkte, letzte Einkäufe, offene Listen
import React, { useEffect, useState } from 'react';
import { Package, AlertTriangle, ShoppingCart, Clock, Receipt, ChevronRight, Camera, ScanBarcode } from 'lucide-react';
import { useApp, refresh, showError, toast } from '../store.js';
import { api } from '../api.js';
import { ProductThumb, Badge, euro, fmtDate } from '../ui.jsx';
import { fmtQty } from '../../../shared/logic.js';
import { ConsumeSheet } from './Capture.jsx';
import { HANDY } from '../mode.js';
import HandyHints from '../local/HandyHints.jsx';

const SRC = { receipt: '🧾 Kassenbon', barcode: '📷 Scanner', manual: '✍️ Manuell', list: '🛒 Einkaufsliste' };

export default function Dashboard() {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const [stats, setStats] = useState(null);
  const [consume, setConsume] = useState(null);
  useEffect(() => { api.get('/api/stats').then(setStats).catch(() => {}); }, [state.version]);
  const inStock = state.products.filter((p) => !p.archived && derived.summaries.get(p.id)?.total > 0);
  const units = [...derived.summaries.values()].reduce((s, x) => s + x.total, 0);
  const recs = derived.low;
  const month = new Date().toISOString().slice(0, 7);
  const spent = stats?.months.find((m) => m.month === month)?.spent || 0;

  async function addRec(id) { try { await api.post(`/api/recommendations/${id}/add`); await refresh(); toast('Zur Einkaufsliste hinzugefügt.'); } catch (e) { showError(e); } }

  return (
    <div className="page">
      {HANDY && <HandyHints />}
      <div className="kpis">
        <a className="kpi" href="#/inventory"><Package size={20} /><b>{inStock.length}</b><span>Produkte vorrätig</span><small>{fmtQty(units, 'Stk').replace('Stück', 'Einheiten')}</small></a>
        <a className="kpi warn" href="#/inventory/low"><AlertTriangle size={20} /><b>{recs.length}</b><span>Bestand niedrig</span></a>
        <a className="kpi" href="#/list"><ShoppingCart size={20} /><b>{state.items.filter((i) => !i.checked).length}</b><span>auf Einkaufslisten</span></a>
        <div className="kpi"><Receipt size={20} /><b>{euro(spent)}</b><span>Ausgaben {new Date().toLocaleDateString('de-DE', { month: 'long' })}</span></div>
      </div>

      <div className="quick-actions">
        <a className="btn" href="#/capture/receipt"><Camera size={18} /> Bon erfassen</a>
        <a className="btn" href="#/capture/barcode"><ScanBarcode size={18} /> Scannen</a>
      </div>

      {recs.length > 0 && (
        <section className="card">
          <h2 className="card-title"><AlertTriangle size={18} className="warn-text" /> Nachkaufen empfohlen</h2>
          <ul className="plain">
            {recs.map((r) => {
              const p = derived.productsById.get(r.product_id);
              return (
                <li key={r.product_id} className="rec-row" data-testid="recommendation">
                  <ProductThumb product={p} size={36} />
                  <a className="grow" href={`#/product/${p.id}`}>{r.on_list ? <b>{p.name}</b> : <b>Bestand niedrig – {p.name} zur Einkaufsliste hinzufügen?</b>}<div className="small muted">Noch {fmtQty(r.total, p.unit)}, Mindestbestand {fmtQty(r.min_stock, p.unit)}</div></a>
                  {r.on_list ? <Badge kind="ok">auf der Liste</Badge> : <button className="btn primary small" onClick={() => addRec(p.id)}>Zur Liste</button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {derived.expiring.length > 0 && (
        <section className="card">
          <h2 className="card-title"><Clock size={18} /> Läuft bald ab</h2>
          <ul className="plain">
            {derived.expiring.slice(0, 8).map((l) => {
              const p = derived.productsById.get(l.product_id);
              return (
                <li key={l.id} className="rec-row">
                  <ProductThumb product={p} size={32} />
                  <a className="grow" href={`#/product/${p.id}`}><b>{p.name}</b> <span className="small muted">{fmtQty(l.quantity, p.unit)} · {derived.paths[l.location_id]}</span></a>
                  <Badge kind={l.state === 'expired' ? 'danger' : 'warn'}>{l.state === 'expired' ? 'abgelaufen' : 'MHD'} {fmtDate(l.best_before)}</Badge>
                  <button className="btn small" onClick={() => setConsume({ p, lot: l })}>Ausbuchen</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="card">
        <h2 className="card-title"><ShoppingCart size={18} /> Offene Einkaufslisten</h2>
        <ul className="plain">
          {state.lists.map((l) => {
            const items = state.items.filter((i) => i.list_id === l.id && !i.checked);
            const avail = items.filter((i) => derived.checks.get(i.id)?.status === 'available').length;
            const part = items.filter((i) => derived.checks.get(i.id)?.status === 'partial').length;
            return (
              <li key={l.id}><a className="row between link-row" href={`#/list/${l.id}`}>
                <span><b>{l.name}</b> <span className="muted small">{items.length} offen{avail ? ` · ${avail} schon vorhanden` : ''}{part ? ` · ${part} teilweise` : ''}</span></span><ChevronRight size={18} />
              </a></li>
            );
          })}
        </ul>
      </section>

      <section className="card">
        <h2 className="card-title"><Receipt size={18} /> Letzte Einkäufe</h2>
        {state.recent_purchases.length === 0 ? <p className="muted">Noch keine Einkäufe erfasst.</p> : (
          <ul className="plain">
            {state.recent_purchases.map((p) => (
              <li key={p.id} className="row between">
                <span>{fmtDate(p.purchased_at)} · <b>{p.store_name || 'Einkauf'}</b> <span className="muted small">{SRC[p.source]} · {p.item_count} Pos.</span></span>
                <span>{p.total ? euro(p.total) : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {stats?.consumed?.length > 0 && (
        <section className="card">
          <h2 className="card-title">Meistverbraucht (30 Tage)</h2>
          <ul className="plain">{stats.consumed.slice(0, 5).map((c) => <li key={c.product_id} className="row between"><span>{c.name}</span><span className="muted">{fmtQty(c.quantity, c.unit)}</span></li>)}</ul>
        </section>
      )}
      {consume && <ConsumeSheet product={consume.p} lotId={consume.lot.id} defaultType={consume.lot.state === 'expired' ? 'discard' : 'consume'} onClose={() => setConsume(null)} />}
    </div>
  );
}
