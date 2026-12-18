// Lagerortverwaltung: Räume, Schränke, Regale, Fächer, Schubladen beliebig verschachtelt
import React, { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronLeft, ChevronRight, ChevronDown, Plus, Pencil, Trash2, FolderPlus } from 'lucide-react';
import { useApp, refresh, showError, toast } from '../store.js';
import { api } from '../api.js';
import { Sheet, Field, LocationSelect, ProductThumb, Empty, Qty, cx, confirmDialog } from '../ui.jsx';
import { LOCATION_KINDS, locationSubtree, fmtQty } from '../../../shared/logic.js';
import { go } from '../App.jsx';

export default function Locations({ id }) {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const [open, setOpen] = useState(() => new Set(state.locations.filter((l) => !l.parent_id).map((l) => l.id)));
  const [sheet, setSheet] = useState(null);

  const kids = useMemo(() => {
    const m = new Map();
    for (const l of state.locations) { const k = l.parent_id || ''; if (!m.has(k)) m.set(k, []); m.get(k).push(l); }
    for (const a of m.values()) a.sort((x, y) => x.sort_order - y.sort_order || x.name.localeCompare(y.name, 'de'));
    return m;
  }, [state.locations]);
  const counts = useMemo(() => {
    const c = new Map();
    for (const l of state.locations) {
      const sub = locationSubtree(state.locations, l.id);
      c.set(l.id, new Set(state.lots.filter((x) => sub.has(x.location_id)).map((x) => x.product_id)).size);
    }
    return c;
  }, [state.locations, state.lots]);

  if (id) return <LocationContents id={id} kids={kids} counts={counts} setSheet={setSheet} sheet={sheet} />;

  const toggle = (lid) => { const n = new Set(open); n.has(lid) ? n.delete(lid) : n.add(lid); setOpen(n); };
  const Node = ({ l, depth }) => {
    const ch = kids.get(l.id) || [];
    const isOpen = open.has(l.id);
    return (
      <li>
        <div className="tree-row" style={{ paddingLeft: 8 + depth * 18 }} data-testid="tree-row">
          <button className="icon-btn tiny" onClick={() => toggle(l.id)} aria-label={isOpen ? 'Zuklappen' : 'Aufklappen'} disabled={!ch.length}>
            {ch.length ? (isOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />) : <span style={{ width: 18 }} />}
          </button>
          <button className="tree-main" onClick={() => go(`locations/${l.id}`)}>
            <span className="tree-icon">{LOCATION_KINDS[l.kind]?.icon || '📍'}</span>
            <span className="grow">{l.name}</span>
            {counts.get(l.id) > 0 && <span className="count">{counts.get(l.id)}</span>}
          </button>
          <button className="icon-btn tiny" onClick={() => { setOpen((o) => new Set(o).add(l.id)); setSheet({ t: 'new', parent: l.id }); }} aria-label={`Unterort in ${l.name} anlegen`}><Plus size={18} /></button>
        </div>
        {isOpen && ch.length > 0 && <ul className="tree">{ch.map((c) => <Node key={c.id} l={c} depth={depth + 1} />)}</ul>}
      </li>
    );
  };

  return (
    <div className="page">
      <div className="page-head"><h1 className="page-title">Lagerorte</h1><button className="btn primary small" onClick={() => setSheet({ t: 'new', parent: null })}><FolderPlus size={18} /> Raum</button></div>
      <p className="muted small">Räume, Kühlschränke, Schränke, Regale, Fächer und Schubladen beliebig verschachteln. Antippen zeigt den Inhalt.</p>
      {!state.locations.length ? <Empty icon="🏠" title="Noch keine Lagerorte">Lege zuerst einen Raum an, z. B. „Küche“.</Empty> : (
        <ul className="tree card">{(kids.get('') || []).map((l) => <Node key={l.id} l={l} depth={0} />)}</ul>
      )}
      <LocationSheets sheet={sheet} setSheet={setSheet} />
    </div>
  );
}

function LocationContents({ id, kids, counts, sheet, setSheet }) {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const l = derived.locationsById.get(id);
  if (!l) return <Empty icon="📍" title="Lagerort nicht gefunden"><a href="#/locations">Zur Übersicht</a></Empty>;
  const sub = locationSubtree(state.locations, id);
  const byProduct = new Map();
  for (const lot of state.lots) {
    if (!sub.has(lot.location_id)) continue;
    const e = byProduct.get(lot.product_id) || { qty: 0, where: new Map() };
    e.qty += lot.quantity;
    e.where.set(lot.location_id, (e.where.get(lot.location_id) || 0) + lot.quantity);
    byProduct.set(lot.product_id, e);
  }
  const rows = [...byProduct.entries()].map(([pid, e]) => ({ p: derived.productsById.get(pid), ...e })).filter((x) => x.p).sort((a, b) => a.p.name.localeCompare(b.p.name, 'de'));
  const ch = kids.get(id) || [];
  return (
    <div className="page">
      <div className="page-head">
        <a className="icon-btn" href={l.parent_id ? `#/locations/${l.parent_id}` : '#/locations'} aria-label="Zurück"><ChevronLeft size={24} /></a>
        <h1 className="page-title">{LOCATION_KINDS[l.kind]?.icon} {l.name}</h1>
        <button className="icon-btn" onClick={() => setSheet({ t: 'edit', loc: l })} aria-label="Lagerort bearbeiten"><Pencil size={20} /></button>
      </div>
      <p className="muted small">{derived.paths[id]}</p>
      <div className="row gap-s wrap">
        {ch.map((c) => <a key={c.id} className="chip" href={`#/locations/${c.id}`}>{LOCATION_KINDS[c.kind]?.icon} {c.name} {counts.get(c.id) > 0 && <span className="chip-count">{counts.get(c.id)}</span>}</a>)}
        <button className="chip add" onClick={() => setSheet({ t: 'new', parent: id })}><Plus size={14} /> Unterort</button>
      </div>
      {!rows.length ? <Empty icon="📭" title="Hier liegt nichts">Produkte werden beim Einbuchen einem Lagerort zugeordnet.</Empty> : (
        <ul className="inv-list">
          {rows.map(({ p, qty, where }) => (
            <li key={p.id} className="inv-row">
              <a className="inv-main" href={`#/product/${p.id}`}>
                <ProductThumb product={p} />
                <span className="inv-text"><span className="inv-name">{p.name}</span>
                  {where.size > 1 || !where.has(id) ? <span className="inv-locs">{[...where].map(([lid, q]) => <span key={lid} className="loc-chip">{state.locations.find((x) => x.id === lid)?.name}: {fmtQty(q, p.unit)}</span>)}</span> : null}
                </span>
                <Qty q={qty} unit={p.unit} />
              </a>
            </li>
          ))}
        </ul>
      )}
      <LocationSheets sheet={sheet} setSheet={setSheet} />
    </div>
  );
}

function LocationSheets({ sheet, setSheet }) {
  if (!sheet) return null;
  if (sheet.t === 'new') return <LocationForm parent={sheet.parent} onClose={() => setSheet(null)} />;
  if (sheet.t === 'edit') return <LocationForm loc={sheet.loc} onClose={() => setSheet(null)} />;
  return null;
}

function LocationForm({ loc, parent, onClose }) {
  const state = useApp((s) => s.state);
  const [f, setF] = useState({ name: loc?.name || '', kind: loc?.kind || (parent ? 'shelf' : 'room'), parent_id: loc ? loc.parent_id : parent });
  const exclude = loc ? locationSubtree(state.locations, loc.id) : undefined;
  async function save() {
    try {
      if (loc) await api.patch(`/api/locations/${loc.id}`, f);
      else await api.post('/api/locations', f);
      await refresh(); toast('Gespeichert.'); onClose();
    } catch (e) { showError(e); }
  }
  async function del() {
    let moveTo;
    const hasStock = state.lots.some((x) => locationSubtree(state.locations, loc.id).has(x.location_id));
    if (hasStock) {
      moveTo = await pickTarget(state, loc);
      if (!moveTo) return;
    } else if (!(await confirmDialog({ title: `„${loc.name}“ löschen?`, text: 'Alle Unterorte werden ebenfalls gelöscht.', ok: 'Löschen', danger: true }))) return;
    try {
      await api.del(`/api/locations/${loc.id}`, { move_to: moveTo });
      await refresh(); onClose(); go(loc.parent_id ? `locations/${loc.parent_id}` : 'locations');
    } catch (e) { showError(e); }
  }
  return (
    <Sheet title={loc ? 'Lagerort bearbeiten' : 'Neuer Lagerort'} onClose={onClose}
      footer={<>{loc && <button className="btn ghost danger-text" onClick={del}><Trash2 size={18} /> Löschen</button>}<button className="btn primary" disabled={!f.name.trim()} onClick={save}>Speichern</button></>}>
      <Field label="Name"><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="z. B. Regal links, Schublade B" /></Field>
      <Field label="Art" group>
        <div className="kind-grid">
          {Object.entries(LOCATION_KINDS).map(([k, v]) => <button type="button" key={k} className={cx('choice', f.kind === k && 'on')} onClick={() => setF({ ...f, kind: k })}>{v.icon} {v.label}</button>)}
        </div>
      </Field>
      <Field label="Liegt in"><LocationSelect value={f.parent_id} onChange={(v) => setF({ ...f, parent_id: v })} allowEmpty="— oberste Ebene (Raum) —" exclude={exclude} /></Field>
    </Sheet>
  );
}

/** Auswahl des Ziel-Lagerorts beim Löschen eines gefüllten Lagerorts */
function pickTarget(state, loc) {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    {
      const root = createRoot(host);
      const done = (v) => { root.unmount(); host.remove(); resolve(v); };
      function Picker() {
        const [t, setT] = useState(null);
        return (
          <Sheet title="Bestand umlagern" onClose={() => done(null)} footer={<button className="btn danger" disabled={!t} onClick={() => done(t)}>Umlagern &amp; löschen</button>}>
            <p>„{loc.name}“ enthält noch Produkte. Wohin soll der Bestand verschoben werden?</p>
            <LocationSelect value={t} onChange={setT} exclude={locationSubtree(state.locations, loc.id)} />
          </Sheet>
        );
      }
      root.render(<Picker />);
    }
  });
}
