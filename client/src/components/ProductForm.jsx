// Formular für Produkte (manuelle Erfassung, unbekannter Barcode, Bearbeiten)
import React, { useState } from 'react';
import { Field, NumInput, UnitSelect, CategorySelect, LocationSelect, ProductThumb } from '../ui.jsx';
import { CONTENT_UNITS } from '../../../shared/logic.js';
import { useApp } from '../store.js';
import { guessCategoryName } from '../../../shared/categories.js';

export function emptyProduct(extra = {}) {
  return { name: '', category_id: null, brand: '', barcode: '', package_size: null, package_unit: '', unit: 'Stk', min_stock: 0,
    default_location_id: null, image_url: null, notes: '', ...extra };
}

/** withStock: zusätzlich Menge, Lagerort, MHD, Preis (für die Erfassung eines Einkaufs) */
export function ProductForm({ value, onChange, withStock = false, stock, onStock }) {
  const cats = useApp((s) => s.state.categories);
  const set = (k) => (v) => onChange({ ...value, [k]: v });
  const [touchedCat, setTouchedCat] = useState(!!value.category_id);
  function setName(n) {
    const next = { ...value, name: n };
    if (!touchedCat) {
      const g = guessCategoryName(n);
      const c = g && cats.find((x) => x.name === g);
      next.category_id = c?.id || null;
    }
    onChange(next);
  }
  return (
    <div className="form-grid">
      {value.image_url && <div className="span2 row gap"><ProductThumb product={value} size={64} /><span className="muted small">Bild aus der Produktdatenbank</span></div>}
      <Field label="Produktname *" className="span2"><input className="input" required value={value.name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Milch" autoFocus={!value.name} /></Field>
      <Field label="Kategorie"><CategorySelect value={value.category_id} onChange={(v) => { setTouchedCat(true); set('category_id')(v); }} /></Field>
      <Field label="Marke"><input className="input" value={value.brand || ''} onChange={(e) => set('brand')(e.target.value)} /></Field>
      <Field label="Einheit (Zählweise)" hint="In dieser Einheit wird der Bestand geführt."><UnitSelect value={value.unit} onChange={set('unit')} /></Field>
      <Field label="Mindestbestand" hint="Darunter erscheint eine Nachkaufempfehlung."><NumInput value={value.min_stock} onChange={(v) => set('min_stock')(v ?? 0)} /></Field>
      <Field label="Verpackungsgröße">
        <div className="row gap-s">
          <NumInput value={value.package_size} onChange={set('package_size')} placeholder="z. B. 500" />
          <select className="input narrow" value={value.package_unit || ''} onChange={(e) => set('package_unit')(e.target.value || null)} aria-label="Verpackungseinheit">
            <option value="">–</option>{CONTENT_UNITS.map((u) => <option key={u}>{u}</option>)}
          </select>
        </div>
      </Field>
      <Field label="Barcode"><input className="input" inputMode="numeric" value={value.barcode || ''} onChange={(e) => set('barcode')(e.target.value.trim())} /></Field>
      <Field label="Standard-Lagerort" className="span2"><LocationSelect value={value.default_location_id} onChange={set('default_location_id')} allowEmpty="Kein Standard" /></Field>
      {withStock && (
        <>
          <div className="span2 divider">Bestand / Einkauf</div>
          <Field label="Menge"><NumInput value={stock.quantity} onChange={(v) => onStock({ ...stock, quantity: v })} /></Field>
          <Field label="Lagerort *"><LocationSelect value={stock.location_id ?? value.default_location_id} onChange={(v) => onStock({ ...stock, location_id: v })} /></Field>
          <Field label="Mindesthaltbarkeit"><input className="input" type="date" value={stock.best_before || ''} onChange={(e) => onStock({ ...stock, best_before: e.target.value || null })} /></Field>
          <Field label="Preis je Einheit (€)"><NumInput value={stock.unit_price} onChange={(v) => onStock({ ...stock, unit_price: v })} placeholder="optional" /></Field>
        </>
      )}
      <Field label="Notiz" className="span2"><input className="input" value={value.notes || ''} onChange={(e) => set('notes')(e.target.value)} /></Field>
    </div>
  );
}

export function productPayload(p) {
  return {
    name: p.name, category_id: p.category_id || null, brand: p.brand || null, barcode: p.barcode || null,
    package_size: p.package_size || null, package_unit: p.package_unit || null, unit: p.unit || 'Stk', min_stock: p.min_stock || 0,
    default_location_id: p.default_location_id || null, image_url: p.image_url || null, notes: p.notes || null,
  };
}
