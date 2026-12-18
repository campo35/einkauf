// Inventar: alle Produkte mit Gesamtbestand, Lagerorten, Suche und Filtern
import React, { useMemo, useState } from 'react';
import { Search, Minus, Plus, PackageOpen } from 'lucide-react';
import { useApp } from '../store.js';
import { ProductThumb, LocationSelect, Empty, Badge, cx, Qty, fmtDate } from '../ui.jsx';
import { norm, locationSubtree, expiryState } from '../../../shared/logic.js';
import { ConsumeSheet } from './Capture.jsx';
import { StockAddSheet } from './ProductDetail.jsx';
import { go } from '../App.jsx';

export default function Inventory() {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [loc, setLoc] = useState('');
  const [filter, setFilter] = useState(location.hash.includes('low') ? 'low' : 'all');
  const [consume, setConsume] = useState(null);
  const [addTo, setAddTo] = useState(null);

  const list = useMemo(() => {
    const sub = loc ? locationSubtree(state.locations, loc) : null;
    const lowIds = new Set(derived.low.map((l) => l.product_id));
    const nq = norm(q);
    return state.products.filter((p) => {
      if (p.archived) return false;
      const s = derived.summaries.get(p.id);
      if (nq && !(norm(p.name).includes(nq) || norm(p.brand || '').includes(nq) || (p.barcode || '').includes(q.trim()))) return false;
      if (cat && p.category_id !== cat) return false;
      if (sub && !s?.byLocation.some((l) => sub.has(l.location_id))) return false;
      if (filter === 'stock' && !s?.total) return false;
      if (filter === 'empty' && s?.total) return false;
      if (filter === 'low' && !lowIds.has(p.id)) return false;
      if (filter === 'expiry' && !['soon', 'expired'].includes(expiryState(s?.nextExpiry, derived.today, state.household.settings.expiry_days ?? 3))) return false;
      return true;
    }).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [state, derived, q, cat, loc, filter]);

  return (
    <div className="page">
      <div className="search">
        <Search size={18} />
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Produkt, Marke oder Barcode suchen" aria-label="Inventar durchsuchen" />
      </div>
      <div className="filters">
        {[['all', 'Alle'], ['stock', 'Vorrätig'], ['low', 'Niedrig'], ['expiry', 'Läuft ab'], ['empty', 'Leer']].map(([k, v]) => (
          <button key={k} className={cx('chip', filter === k && 'on')} onClick={() => setFilter(k)}>{v}</button>
        ))}
      </div>
      <div className="row gap-s">
        <select className="input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Kategorie"><option value="">Alle Kategorien</option>{state.categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}</select>
        <LocationSelect value={loc} onChange={(v) => setLoc(v || '')} allowEmpty="Alle Lagerorte" aria-label="Lagerort" />
      </div>
      <p className="muted small">{list.length} Produkte</p>
      {!list.length && <Empty icon={<PackageOpen size={44} />} title="Keine Produkte">Über „Erfassen“ Einkäufe per Bon, Barcode oder manuell hinzufügen.</Empty>}
      <ul className="inv-list">
        {list.map((p) => {
          const s = derived.summaries.get(p.id);
          const low = p.min_stock > 0 && (s?.total || 0) < p.min_stock;
          const ex = expiryState(s?.nextExpiry, derived.today, state.household.settings.expiry_days ?? 3);
          return (
            <li key={p.id} className="inv-row" data-testid="inv-row">
              <button className="inv-main" onClick={() => go(`product/${p.id}`)}>
                <ProductThumb product={p} />
                <span className="inv-text">
                  <span className="inv-name">{p.name}{p.brand && <small className="muted"> · {p.brand}</small>}</span>
                  <span className="inv-locs">
                    {s?.byLocation.length ? s.byLocation.map((l) => <span key={l.location_id} className="loc-chip">{derived.paths[l.location_id]?.split(' › ').slice(-2).join(' › ')}: {Number(l.quantity.toFixed(3)).toLocaleString('de-DE')}</span>) : <span className="muted small">kein Bestand</span>}
                  </span>
                  <span className="row gap-s">
                    {low && <Badge kind="warn">niedrig</Badge>}
                    {ex === 'expired' && <Badge kind="danger">abgelaufen</Badge>}
                    {ex === 'soon' && <Badge kind="warn">MHD {fmtDate(s.nextExpiry)}</Badge>}
                    {derived.openItemsByProduct.has(p.id) && <Badge kind="info">auf Liste</Badge>}
                  </span>
                </span>
                <Qty q={s?.total || 0} unit={p.unit} />
              </button>
              <div className="inv-actions">
                <button className="icon-btn" aria-label={`${p.name} ausbuchen`} disabled={!s?.total} onClick={() => setConsume(p)}><Minus size={18} /></button>
                <button className="icon-btn" aria-label={`${p.name} hinzufügen`} onClick={() => setAddTo(p)}><Plus size={18} /></button>
              </div>
            </li>
          );
        })}
      </ul>
      {consume && <ConsumeSheet product={consume} onClose={() => setConsume(null)} />}
      {addTo && <StockAddSheet product={addTo} onClose={() => setAddTo(null)} />}
    </div>
  );
}
