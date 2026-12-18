// Wiederverwendbare Bausteine der Oberfläche
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { useApp } from './store.js';
import { LOCATION_KINDS, fmtNum, unitLabel, UNIT_KEYS, UNITS } from '../../shared/logic.js';

export const cx = (...a) => a.filter(Boolean).join(' ');

export function Sheet({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose?.(); };
    addEventListener('keydown', k);
    document.body.classList.add('noscroll');
    return () => { removeEventListener('keydown', k); document.body.classList.remove('noscroll'); };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={cx('sheet', wide && 'wide')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <h2>{title}</h2>
          {onClose && <button className="icon-btn" onClick={onClose} aria-label="Schließen"><X size={22} /></button>}
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children, className, group }) {
  // Felder mit mehreren Knöpfen (Auswahlraster, Mengen-Stepper) sind eine Gruppe statt eines <label>,
  // sonst übernimmt der erste Knopf den gesamten Beschriftungstext als zugänglichen Namen.
  const Tag = group ? 'div' : 'label';
  return (
    <Tag className={cx('field', className)} {...(group ? { role: 'group', 'aria-label': label } : {})}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </Tag>
  );
}

/** Zahleneingabe, die Komma und Punkt akzeptiert */
export function NumInput({ value, onChange, placeholder, step = 'any', min = 0, ...rest }) {
  const [text, setText] = useState(value === null || value === undefined || value === '' ? '' : String(value).replace('.', ','));
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) { last.current = value; setText(value === null || value === undefined || value === '' ? '' : String(value).replace('.', ',')); }
  }, [value]);
  return (
    <input inputMode="decimal" className="input" value={text} placeholder={placeholder} {...rest}
      onChange={(e) => {
        const t = e.target.value.replace(/[^0-9.,-]/g, '');
        setText(t);
        const n = t === '' ? null : Number(t.replace(',', '.'));
        last.current = Number.isFinite(n) ? n : null;
        onChange(Number.isFinite(n) ? n : null);
      }} />
  );
}

export function Stepper({ value, onChange, step = 1, min = 0, unit }) {
  const v = Number(value) || 0;
  return (
    <div className="stepper">
      <button type="button" aria-label="weniger" onClick={() => onChange(Math.max(min, Math.round((v - step) * 1000) / 1000))}>−</button>
      <NumInput value={value} onChange={(n) => onChange(n ?? min)} aria-label="Menge" />
      <button type="button" aria-label="mehr" onClick={() => onChange(Math.round((v + step) * 1000) / 1000)}>+</button>
      {unit && <span className="stepper-unit">{unitLabel(unit, v)}</span>}
    </div>
  );
}

export function UnitSelect({ value, onChange, ...rest }) {
  return (
    <select className="input" value={value || 'Stk'} onChange={(e) => onChange(e.target.value)} {...rest}>
      {UNIT_KEYS.map((u) => <option key={u} value={u}>{UNITS[u][1] === UNITS[u][0] ? UNITS[u][0] : `${UNITS[u][0]} / ${UNITS[u][1]}`}</option>)}
    </select>
  );
}

/** Lagerortauswahl als eingerückter Baum */
export function LocationSelect({ value, onChange, allowEmpty = 'Lagerort wählen …', exclude, ...rest }) {
  const st = useApp((s) => s.state);
  const opts = useMemo(() => locationTree(st?.locations || []), [st?.locations]);
  return (
    <select className="input" value={value || ''} onChange={(e) => onChange(e.target.value || null)} {...rest}>
      {allowEmpty !== false && <option value="">{allowEmpty}</option>}
      {opts.filter((o) => !exclude?.has(o.id)).map((o) => (
        <option key={o.id} value={o.id}>{'\u00a0\u00a0'.repeat(o.depth)}{LOCATION_KINDS[o.kind]?.icon || '📍'} {o.name}</option>
      ))}
    </select>
  );
}

export function locationTree(locations) {
  const kids = new Map();
  for (const l of locations) { const k = l.parent_id || ''; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(l); }
  for (const a of kids.values()) a.sort((x, y) => x.sort_order - y.sort_order || x.name.localeCompare(y.name, 'de'));
  const out = [];
  const walk = (pid, depth) => { for (const l of kids.get(pid) || []) { out.push({ ...l, depth }); if (depth < 20) walk(l.id, depth + 1); } };
  walk('', 0);
  return out;
}

export function CategorySelect({ value, onChange, allowEmpty = 'Ohne Kategorie' }) {
  const cats = useApp((s) => s.state?.categories || []);
  return (
    <select className="input" value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{allowEmpty}</option>
      {cats.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
    </select>
  );
}

export function ProductThumb({ product, size = 44 }) {
  const cats = useApp((s) => s.derived?.categoriesById);
  const [broken, setBroken] = useState(false);
  if (product?.image_url && !broken) {
    return <img className="thumb" src={product.image_url} alt="" width={size} height={size} loading="lazy" onError={() => setBroken(true)} referrerPolicy="no-referrer" />;
  }
  const icon = cats?.get(product?.category_id)?.icon || '📦';
  return <span className="thumb emoji" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden>{icon}</span>;
}

export function Qty({ q, unit }) {
  return <span className="qty">{fmtNum(q)} <small>{unitLabel(unit, q)}</small></span>;
}

export function Empty({ icon, title, children }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function Toast() {
  const t = useApp((s) => s.toast);
  if (!t) return null;
  return <div key={t.id} className={cx('toast', t.kind)} role="status">{t.text}</div>;
}

/* ---------- Bestätigungsdialog (Promise-basiert) ---------- */
let dlg = null;
const dlgSubs = new Set();
const setDlg = (d) => { dlg = d; dlgSubs.forEach((f) => f()); };
export function confirmDialog({ title = 'Sicher?', text, ok = 'OK', cancel = 'Abbrechen', danger = false, input = null }) {
  return new Promise((resolve) => setDlg({ title, text, ok, cancel, danger, input, resolve }));
}
export function DialogHost() {
  const d = useSyncExternalStore((f) => { dlgSubs.add(f); return () => dlgSubs.delete(f); }, () => dlg);
  const [val, setVal] = useState('');
  useEffect(() => setVal(d?.input?.value || ''), [d]);
  if (!d) return null;
  const close = (r) => { setDlg(null); d.resolve(r); };
  return (
    <Sheet title={d.title} onClose={() => close(d.input ? null : false)}
      footer={<>
        <button className="btn ghost" onClick={() => close(d.input ? null : false)}>{d.cancel}</button>
        <button className={cx('btn', d.danger ? 'danger' : 'primary')} onClick={() => close(d.input ? val : true)}>{d.ok}</button>
      </>}>
      {d.text && <p className="dialog-text">{d.text}</p>}
      {d.input && <input className="input" autoFocus value={val} placeholder={d.input.placeholder} onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') close(val); }} />}
    </Sheet>
  );
}

export function Spinner({ label }) {
  return <div className="spinner-wrap"><div className="spinner" />{label && <p>{label}</p>}</div>;
}

export function Badge({ kind = 'neutral', children }) {
  return <span className={cx('badge', kind)}>{children}</span>;
}

export const fmtDate = (d) => (d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
export const euro = (n) => (n === null || n === undefined ? '–' : Number(n).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }));
