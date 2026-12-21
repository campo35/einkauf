// Einstellungen: Haushalt & Mitglieder, Konto, Benachrichtigungen, Automatik, Kategorien, Supermärkte, Mindestbestände, Daten
import React, { useEffect, useState } from 'react';
import { Copy, Share2, Bell, Download, Upload, ArrowUp, ArrowDown, Trash2, LogOut, KeyRound, ShieldCheck, Plus } from 'lucide-react';
import { useApp, refresh, showError, toast, resetSession } from '../store.js';
import { api } from '../api.js';
import { Field, NumInput, Sheet, confirmDialog, cx, fmtDateTime, Badge } from '../ui.jsx';
import { fmtNum, unitLabel } from '../../../shared/logic.js';
import { HANDY } from '../mode.js';
import { downloadExport, shareExport, canShareFiles, lastBackup } from '../local/files.js';

/** Schalter, der sofort umschaltet und die Änderung im Hintergrund speichert */
function Toggle({ checked, onChange, disabled, children }) {
  const [on, setOn] = useState(!!checked);
  useEffect(() => setOn(!!checked), [checked]);
  return (
    <label className="toggle-row">
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => { setOn(e.target.checked); onChange(e.target.checked); }} />
      <span>{children}</span>
    </label>
  );
}

const SECTIONS = HANDY ? [
  ['household', 'Haushalt'], ['automation', 'Automatik'], ['categories', 'Kategorien'], ['stores', 'Supermärkte'], ['minstock', 'Mindestbestände'],
  ['locations', 'Lagerorte'], ['data', 'Daten & Sicherung'], ['privacy', 'Datenschutz'],
] : [
  ['household', 'Haushalt & Mitglieder'], ['account', 'Mein Konto'], ['notifications', 'Benachrichtigungen'], ['automation', 'Automatik & KI'],
  ['categories', 'Kategorien'], ['stores', 'Supermärkte'], ['minstock', 'Mindestbestände'], ['locations', 'Lagerorte'], ['data', 'Daten & Sicherung'], ['privacy', 'Datenschutz'],
];

export default function Settings({ section }) {
  if (section === 'locations') { location.hash = '#/locations'; return null; }
  if (HANDY && !SECTIONS.some((x) => x[0] === section)) section = undefined;
  const S = section && { household: HANDY ? HandyHousehold : Household, account: Account, notifications: Notifications, automation: Automation, categories: Categories, stores: Stores, minstock: MinStock, data: Data, privacy: Privacy }[section];
  if (S) return <div className="page"><div className="page-head"><a className="icon-btn" href="#/settings" aria-label="Zurück">‹</a><h1 className="page-title">{SECTIONS.find((s) => s[0] === section)[1]}</h1></div><S /></div>;
  return (
    <div className="page">
      <h1 className="page-title">Einstellungen</h1>
      <ul className="card menu">{SECTIONS.map(([k, v]) => <li key={k}><a href={`#/settings/${k}`}>{v}<span>›</span></a></li>)}</ul>
      <p className="muted small center">Vorratsheld 1.0{HANDY ? ' · Handy-Modus: alle Daten nur auf diesem Gerät' : ''}</p>
    </div>
  );
}

function HandyHousehold() {
  const { state } = useApp((s) => ({ state: s.state }));
  const [name, setName] = useState(state.household.name);
  async function save() { try { await api.patch('/api/household', { name }); await refresh(); toast('Gespeichert.'); } catch (e) { showError(e); } }
  return (
    <div className="stack">
      <div className="card">
        <Field label="Name des Haushalts"><div className="row gap-s"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn" onClick={save}>Speichern</button></div></Field>
      </div>
      <div className="card prose small">
        <p>Diese Version läuft <b>ohne Server</b>: Alle Daten liegen nur auf diesem Handy. Gemeinsame Nutzung mit der Familie und Abgleich zwischen mehreren Geräten gibt es im Server-Betrieb (siehe Anleitung).</p>
        <p>Ein späterer Umzug ist jederzeit möglich: Sicherung (JSON) unter „Daten &amp; Sicherung“ erstellen und auf dem Server wiederherstellen.</p>
      </div>
    </div>
  );
}

function Household() {
  const { state } = useApp((s) => ({ state: s.state }));
  const owner = state.role === 'owner';
  const [name, setName] = useState(state.household.name);
  const [resetUrl, setResetUrl] = useState(null);
  const link = `${location.origin}/#/join/${state.household.invite_code}`;
  async function save() { try { await api.patch('/api/household', { name }); await refresh(); toast('Gespeichert.'); } catch (e) { showError(e); } }
  async function share() {
    const text = `Komm in unseren Haushalt „${state.household.name}“ bei Vorratsheld: ${link} (Code ${state.household.invite_code})`;
    if (navigator.share) navigator.share({ title: 'Vorratsheld', text }).catch(() => {});
    else { await navigator.clipboard?.writeText(text); toast('Einladung kopiert.'); }
  }
  async function newCode() {
    if (!(await confirmDialog({ title: 'Neuen Einladungscode erzeugen?', text: 'Der alte Code funktioniert danach nicht mehr.', ok: 'Erzeugen' }))) return;
    await api.post('/api/household/invite'); await refresh();
  }
  async function remove(m) {
    if (!(await confirmDialog({ title: `${m.name} entfernen?`, ok: 'Entfernen', danger: true }))) return;
    try { await api.del(`/api/household/members/${m.id}`); await refresh(); } catch (e) { showError(e); }
  }
  async function reset(m) { try { const r = await api.post(`/api/household/members/${m.id}/reset-link`); setResetUrl({ name: m.name, url: r.url }); } catch (e) { showError(e); } }
  async function leave() {
    if (!(await confirmDialog({ title: 'Haushalt verlassen?', text: state.members.length === 1 ? 'Du bist das letzte Mitglied – der Haushalt und alle Daten werden gelöscht.' : 'Du verlierst den Zugriff auf Liste und Inventar.', ok: 'Verlassen', danger: true }))) return;
    await api.post('/api/household/leave'); resetSession(); refresh();
  }
  return (
    <div className="stack">
      <div className="card">
        <Field label="Name des Haushalts"><div className="row gap-s"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn" onClick={save}>Speichern</button></div></Field>
      </div>
      <div className="card">
        <h3>Familienmitglieder einladen</h3>
        <p className="small">Einladungscode: <b className="code" data-testid="invite-code">{state.household.invite_code}</b></p>
        <div className="row gap-s wrap">
          <button className="btn primary" onClick={share}><Share2 size={18} /> Einladung teilen</button>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(link); toast('Link kopiert.'); }}><Copy size={18} /> Link kopieren</button>
          {owner && <button className="btn ghost" onClick={newCode}>Neuer Code</button>}
        </div>
      </div>
      <div className="card">
        <h3>Mitglieder</h3>
        <ul className="plain">
          {state.members.map((m) => (
            <li key={m.id} className="row between wrap">
              <span><b>{m.name}</b> <span className="muted small">{m.email}</span> {m.role === 'owner' && <Badge kind="info">Verwalter</Badge>}</span>
              {owner && m.id !== state.me.id && <span className="row gap-s"><button className="btn small" onClick={() => reset(m)}><KeyRound size={14} /> Passwort-Link</button><button className="btn small ghost danger-text" onClick={() => remove(m)}>Entfernen</button></span>}
            </li>
          ))}
        </ul>
      </div>
      <button className="btn ghost danger-text" onClick={leave}>Haushalt verlassen</button>
      {resetUrl && (
        <Sheet title="Link zum Zurücksetzen" onClose={() => setResetUrl(null)}>
          <p>Schicke {resetUrl.name} diesen Link (24 Stunden gültig):</p>
          <input className="input" readOnly value={resetUrl.url} onFocus={(e) => e.target.select()} />
          <button className="btn primary block" onClick={() => { navigator.clipboard?.writeText(resetUrl.url); toast('Kopiert.'); }}>Kopieren</button>
        </Sheet>
      )}
    </div>
  );
}

function Account() {
  const me = useApp((s) => s.state.me);
  const [name, setName] = useState(me.name);
  const [pw, setPw] = useState({ current: '', password: '' });
  async function saveName() { try { await api.patch('/api/me', { name }); await refresh(); toast('Gespeichert.'); } catch (e) { showError(e); } }
  async function changePw(e) { e.preventDefault(); try { await api.post('/api/auth/password', pw); setPw({ current: '', password: '' }); toast('Passwort geändert.'); } catch (x) { showError(x); } }
  async function logout() { await api.post('/api/auth/logout'); resetSession(); refresh(); }
  async function del() {
    const p = await confirmDialog({ title: 'Konto endgültig löschen?', text: 'Dein Konto wird gelöscht. Bist du das letzte Mitglied, werden auch alle Haushaltsdaten gelöscht. Bitte Passwort eingeben:', ok: 'Konto löschen', danger: true, input: { placeholder: 'Passwort' } });
    if (!p) return;
    try { await api.del('/api/auth/account', { password: p }); resetSession(); refresh(); } catch (e) { showError(e); }
  }
  return (
    <div className="stack">
      <div className="card">
        <p className="muted small">Angemeldet als {me.email}</p>
        <Field label="Name"><div className="row gap-s"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn" onClick={saveName}>Speichern</button></div></Field>
      </div>
      <form className="card" onSubmit={changePw}>
        <h3>Passwort ändern</h3>
        <Field label="Aktuelles Passwort"><input className="input" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></Field>
        <Field label="Neues Passwort" hint="Mindestens 8 Zeichen"><input className="input" type="password" minLength={8} value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} autoComplete="new-password" /></Field>
        <button className="btn">Ändern</button>
      </form>
      <button className="btn" onClick={logout}><LogOut size={18} /> Abmelden</button>
      <button className="btn ghost danger-text" onClick={del}>Konto löschen</button>
    </div>
  );
}

function urlB64ToUint8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function Notifications() {
  const { me, config } = useApp((s) => ({ me: s.state.me, config: s.config }));
  const [sub, setSub] = useState(null);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  useEffect(() => { if (supported) navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then(setSub).catch(() => {}); }, [supported]);
  const s = me.settings || {};
  async function setS(patch) { try { await api.patch('/api/me', { settings: { ...s, ...patch } }); await refresh(); } catch (e) { showError(e); } }
  async function enable() {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('Benachrichtigungen wurden nicht erlaubt.'); return; }
      const reg = await navigator.serviceWorker.ready;
      const ns = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(config.vapid_public_key) });
      await api.post('/api/push/subscribe', { subscription: ns.toJSON() });
      setSub(ns); toast('Benachrichtigungen aktiviert.');
    } catch (e) { showError(e); }
  }
  async function disable() { if (sub) { await api.post('/api/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); setSub(null); } }
  return (
    <div className="stack">
      <div className="card">
        {!supported ? <p>Dieses Gerät unterstützt keine Web-Push-Benachrichtigungen. Auf dem iPhone funktioniert es ab iOS 16.4, wenn die App über „Zum Home-Bildschirm“ installiert wurde.</p>
          : sub ? <div className="row between"><span><Bell size={18} /> Auf diesem Gerät aktiv</span><span className="row gap-s"><button className="btn small" onClick={async () => { const r = await api.post('/api/push/test'); toast(r.sent ? 'Testnachricht gesendet.' : 'Kein Gerät erreicht.'); }}>Test</button><button className="btn small ghost" onClick={disable}>Aus</button></span></div>
            : <button className="btn primary block" onClick={enable}><Bell size={18} /> Benachrichtigungen auf diesem Gerät aktivieren</button>}
      </div>
      <div className="card">
        <Toggle checked={s.push_low_stock !== false} onChange={(v) => setS({ push_low_stock: v })}>Sofort melden, wenn ein Produkt unter den Mindestbestand fällt</Toggle>
        <Toggle checked={!!s.daily_reminder} onChange={(v) => setS({ daily_reminder: v })}>Tägliche Erinnerung (niedrige Bestände, ablaufende Produkte)</Toggle>
        {s.daily_reminder && <Field label="Uhrzeit"><select className="input" value={s.reminder_hour ?? 18} onChange={(e) => setS({ reminder_hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00 Uhr</option>)}</select></Field>}
      </div>
    </div>
  );
}

function Automation() {
  const { state } = useApp((s) => ({ state: s.state }));
  const hs = state.household.settings;
  async function setH(patch) { try { await api.patch('/api/household', { settings: patch }); await refresh(); } catch (e) { showError(e); } }
  return (
    <div className="stack">
      <div className="card">
        <Toggle checked={!!hs.auto_add_low_stock} onChange={(v) => setH({ auto_add_low_stock: v })}><b>Automatisch nachbestellen</b><br /><small className="muted">Fällt ein Produkt unter den Mindestbestand, wird es ohne Rückfrage auf die erste Einkaufsliste gesetzt. Sonst erscheint eine Empfehlung.</small></Toggle>
        <Field label="Warnung vor Ablauf (Tage vorher)"><NumInput value={hs.expiry_days ?? 3} onChange={(v) => setH({ expiry_days: v ?? 3 })} /></Field>
      </div>
      {!HANDY && <div className="card">
        <h3>KI-Kassenbonerkennung</h3>
        <p className="small">Server-Status: {state.ai_receipts ? <Badge kind="ok">verfügbar</Badge> : <Badge>nicht eingerichtet – lokale OCR wird genutzt</Badge>}</p>
        <Toggle checked={hs.ai_receipts !== false} disabled={!state.ai_receipts} onChange={(v) => setH({ ai_receipts: v })}>KI für Kassenbons verwenden (Fotos werden zur Auswertung an Anthropic übertragen)</Toggle>
      </div>}
    </div>
  );
}

function Categories() {
  const cats = useApp((s) => s.state.categories);
  const [name, setName] = useState('');
  async function move(i, d) {
    const ids = cats.map((c) => c.id);
    const j = i + d; if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await api.post('/api/categories/order', { ids }); refresh();
  }
  async function rename(c) {
    const n = await confirmDialog({ title: 'Kategorie umbenennen', ok: 'Speichern', input: { value: c.name } });
    if (n) { await api.patch(`/api/categories/${c.id}`, { name: n }); refresh(); }
  }
  async function icon(c) {
    const n = await confirmDialog({ title: 'Symbol (Emoji)', ok: 'Speichern', input: { value: c.icon } });
    if (n) { await api.patch(`/api/categories/${c.id}`, { icon: n }); refresh(); }
  }
  async function del(c) { if (await confirmDialog({ title: `„${c.name}“ löschen?`, text: 'Produkte behalten ihre Daten, nur ohne Kategorie.', ok: 'Löschen', danger: true })) { await api.del(`/api/categories/${c.id}`); refresh(); } }
  return (
    <div className="stack">
      <form className="card row gap-s" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return; await api.post('/api/categories', { name }); setName(''); refresh(); }}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Neue Kategorie" /><button className="btn primary"><Plus size={18} /></button>
      </form>
      <ul className="card plain">
        {cats.map((c, i) => (
          <li key={c.id} className="row gap-s">
            <button className="icon-btn tiny" onClick={() => icon(c)} aria-label="Symbol">{c.icon}</button>
            <button className="grow link" onClick={() => rename(c)}>{c.name}</button>
            <button className="icon-btn tiny" onClick={() => move(i, -1)} aria-label="Nach oben"><ArrowUp size={16} /></button>
            <button className="icon-btn tiny" onClick={() => move(i, 1)} aria-label="Nach unten"><ArrowDown size={16} /></button>
            <button className="icon-btn tiny" onClick={() => del(c)} aria-label="Löschen"><Trash2 size={16} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stores() {
  const { stores, categories } = useApp((s) => ({ stores: s.state.stores, categories: s.state.categories }));
  const [name, setName] = useState('');
  const [edit, setEdit] = useState(null);
  return (
    <div className="stack">
      <p className="muted small">Lege deine Supermärkte an und sortiere die Kategorien in der Reihenfolge deines Laufwegs. Eine Einkaufsliste mit diesem Supermarkt wird dann genau so sortiert.</p>
      <form className="card row gap-s" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return; await api.post('/api/stores', { name }); setName(''); refresh(); }}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. REWE Hauptstraße" /><button className="btn primary"><Plus size={18} /></button>
      </form>
      <ul className="card plain">
        {stores.map((s) => (
          <li key={s.id} className="row between"><b>{s.name}</b><span className="row gap-s"><button className="btn small" onClick={() => setEdit(s)}>Laufweg</button><button className="icon-btn tiny" aria-label="Löschen" onClick={async () => { if (await confirmDialog({ title: `${s.name} löschen?`, ok: 'Löschen', danger: true })) { await api.del(`/api/stores/${s.id}`); refresh(); } }}><Trash2 size={16} /></button></span></li>
        ))}
        {!stores.length && <li className="muted">Noch keine Supermärkte.</li>}
      </ul>
      {edit && <StoreOrder store={edit} categories={categories} onClose={() => setEdit(null)} />}
    </div>
  );
}

function StoreOrder({ store, categories, onClose }) {
  const [order, setOrder] = useState(() => [...store.category_order.filter((id) => categories.some((c) => c.id === id)), ...categories.filter((c) => !store.category_order.includes(c.id)).map((c) => c.id)]);
  const mv = (i, d) => { const o = [...order]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; setOrder(o); };
  return (
    <Sheet title={`Laufweg ${store.name}`} onClose={onClose} footer={<button className="btn primary" onClick={async () => { await api.patch(`/api/stores/${store.id}`, { category_order: order }); refresh(); onClose(); }}>Speichern</button>}>
      <ol className="plain order">
        {order.map((id, i) => { const c = categories.find((x) => x.id === id); return <li key={id} className="row gap-s"><span className="grow">{i + 1}. {c.icon} {c.name}</span><button className="icon-btn tiny" onClick={() => mv(i, -1)} aria-label="Nach oben"><ArrowUp size={16} /></button><button className="icon-btn tiny" onClick={() => mv(i, 1)} aria-label="Nach unten"><ArrowDown size={16} /></button></li>; })}
      </ol>
    </Sheet>
  );
}

function MinStock() {
  const { state, derived } = useApp((s) => ({ state: s.state, derived: s.derived }));
  const [vals, setVals] = useState({});
  const products = state.products.filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  async function save() {
    const changed = Object.entries(vals);
    for (const [id, v] of changed) await api.patch(`/api/products/${id}`, { min_stock: v ?? 0 });
    setVals({}); await refresh(); toast(`${changed.length} Mindestbestände gespeichert.`);
  }
  return (
    <div className="stack">
      <p className="muted small">Fällt der Bestand unter den Mindestbestand, schlägt die App den Nachkauf vor.</p>
      <table className="card table">
        <thead><tr><th>Produkt</th><th>Bestand</th><th>Mindestbestand</th></tr></thead>
        <tbody>{products.map((p) => (
          <tr key={p.id}><td>{p.name}</td><td>{fmtNum(derived.summaries.get(p.id)?.total || 0)} {unitLabel(p.unit, 2)}</td>
            <td><NumInput value={vals[p.id] !== undefined ? vals[p.id] : p.min_stock} onChange={(v) => setVals({ ...vals, [p.id]: v })} aria-label={`Mindestbestand ${p.name}`} /></td></tr>
        ))}</tbody>
      </table>
      <button className="btn primary" disabled={!Object.keys(vals).length} onClick={save}>Speichern</button>
    </div>
  );
}

function Data() {
  const { state } = useApp((s) => ({ state: s.state }));
  const [admin, setAdmin] = useState(null);
  useEffect(() => { if (state.me.is_admin) api.get('/api/admin/status').then(setAdmin).catch(() => {}); }, [state.me.is_admin]);
  async function importCsv(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const r = await api.raw('POST', '/api/import/csv', await f.text(), { headers: { 'Content-Type': 'text/csv' }, key: crypto.randomUUID?.() });
      await refresh();
      toast(`${r.created} neu, ${r.updated} aktualisiert, ${r.stock_rows} Bestände gesetzt.${r.errors.length ? ` ${r.errors.length} Fehler.` : ''}`, r.errors.length ? 'error' : 'info', 6000);
    } catch (x) { showError(x); }
  }
  async function importJson(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { toast('Die Datei ist kein gültiges JSON.', 'error'); return; }
    const ok = await confirmDialog({ title: 'Alle Haushaltsdaten ersetzen?', text: 'Inventar, Lagerorte, Listen und Historie werden durch den Inhalt der Sicherung ersetzt. Zur Bestätigung ERSETZEN eingeben:', ok: 'Ersetzen', danger: true, input: { placeholder: 'ERSETZEN' } });
    if (ok !== 'ERSETZEN') return;
    try { await api.post('/api/import/json', { confirm: 'ERSETZEN', data }); await refresh(); toast('Daten wiederhergestellt.'); } catch (x) { showError(x); }
  }
  return (
    <div className="stack">
      {HANDY ? <HandyExport /> : <div className="card stack">
        <h3>Export</h3>
        <a className="btn" href="/api/export/json" download><Download size={18} /> Vollständige Sicherung (JSON)</a>
        <a className="btn" href="/api/export/csv" download><Download size={18} /> Inventarliste (CSV für Excel)</a>
      </div>}
      <div className="card stack">
        <h3>Import</h3>
        <label className="btn"><Upload size={18} /> Inventar aus CSV importieren<input type="file" accept=".csv,text/csv" hidden onChange={importCsv} /></label>
        <p className="muted small">Spalten: Produkt; Kategorie; Marke; Barcode; Menge; Einheit; Lagerort (z. B. „Keller › Regal links“); MHD; Mindestbestand; Verpackungsgröße; Verpackungseinheit</p>
        {state.role === 'owner' && <label className="btn ghost danger-text"><Upload size={18} /> Sicherung (JSON) wiederherstellen<input type="file" accept=".json,application/json" hidden onChange={importJson} /></label>}
      </div>
      {admin && (
        <div className="card">
          <h3><ShieldCheck size={18} /> Server-Datensicherung</h3>
          <p className="small">Automatisch täglich, die letzten Stände werden aufbewahrt. {admin.users} Konten, {admin.households} Haushalte.</p>
          <ul className="plain small">{admin.backups.slice(0, 5).map((b) => <li key={b.name}>{fmtDateTime(b.created_at)} · {(b.size / 1024).toFixed(0)} KB</li>)}{!admin.backups.length && <li className="muted">Noch keine Sicherung.</li>}</ul>
          <button className="btn" onClick={async () => { try { await api.post('/api/admin/backup'); setAdmin(await api.get('/api/admin/status')); toast('Sicherung erstellt.'); } catch (e) { showError(e); } }}>Jetzt sichern</button>
        </div>
      )}
    </div>
  );
}

function HandyExport() {
  const [info, setInfo] = useState(null);
  const [lb, setLb] = useState(() => lastBackup());
  useEffect(() => { import('../local/persist.js').then((m) => m.storageInfo()).then(setInfo).catch(() => {}); }, []);
  const share = canShareFiles();
  async function run(fn, kind) { try { const r = await fn(kind); if (r !== false) { setLb(lastBackup()); toast(kind === 'json' ? 'Sicherung erstellt.' : 'Inventarliste erstellt.'); } } catch (e) { showError(e); } }
  return (
    <div className="card stack">
      <h3>Sicherung</h3>
      <p className="small">Die Daten liegen nur auf diesem Handy. Geht es verloren oder wird der Browser-Speicher gelöscht, sind sie weg – deshalb regelmäßig sichern. {lb ? <>Letzte Sicherung: <b>{new Date(lb).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</b>.</> : <b>Noch keine Sicherung.</b>}</p>
      {share && <button className="btn primary" onClick={() => run(shareExport, 'json')}><Share2 size={18} /> Sicherung teilen (Drive, iCloud, E-Mail …)</button>}
      <button className={cx('btn', !share && 'primary')} onClick={() => run(downloadExport, 'json')}><Download size={18} /> Sicherung herunterladen (JSON)</button>
      <button className="btn" onClick={() => run(downloadExport, 'csv')}><Download size={18} /> Inventarliste (CSV für Excel)</button>
      {info && <p className="muted small">Gerätespeicher: {info.usage != null ? `${(info.usage / 1024 / 1024).toFixed(1)} MB belegt` : 'unbekannt'} · {info.persisted ? 'vor automatischem Löschen geschützt' : 'nicht dauerhaft geschützt (der Browser darf bei Speichermangel löschen – App installieren hilft)'}</p>}
    </div>
  );
}

function Privacy() {
  const ai = useApp((s) => s.state.ai_receipts);
  if (HANDY) {
    return (
      <div className="card prose">
        <p>Im Handy-Modus gibt es <b>keinen Server und kein Konto</b>. Alle Daten (Inventar, Listen, Einkäufe) werden ausschließlich im Speicher dieses Browsers auf deinem Gerät abgelegt. Es gibt keine Werbung, kein Tracking und keine Analyse-Dienste.</p>
        <p><b>Externe Dienste:</b></p>
        <ul>
          <li><b>GitHub Pages</b> liefert nur die App-Dateien aus (wie jede Webseite: IP-Adresse und Zeitpunkt des Abrufs).</li>
          <li><b>Open Food Facts</b>: Beim Scannen eines unbekannten Barcodes wird nur die Barcode-Nummer abgefragt; Produktbilder werden direkt von dort geladen.</li>
        </ul>
        <p>Kassenbons werden direkt auf dem Handy gelesen, die Fotos werden nicht gespeichert. Unter „Daten &amp; Sicherung“ kannst du alles exportieren. Löschen: Website-Daten der App im Browser bzw. die installierte App entfernen.</p>
      </div>
    );
  }
  return (
    <div className="card prose">
      <p>Alle Daten liegen in der Datenbank <b>eures eigenen Servers</b>. Die Verbindung ist per HTTPS verschlüsselt, Passwörter werden nur als sicherer Hash (scrypt) gespeichert. Es gibt keine Werbung, kein Tracking und keine Analyse-Dienste.</p>
      <p><b>Externe Dienste:</b></p>
      <ul>
        <li><b>Open Food Facts</b> (offene Produktdatenbank): Beim Scannen eines unbekannten Barcodes wird nur die Barcode-Nummer abgefragt. Produktbilder werden direkt von dort geladen.</li>
        <li><b>Claude-API von Anthropic</b>{ai ? '' : ' (derzeit nicht eingerichtet)'}: Nur wenn die KI-Bonerkennung aktiv ist, wird das Bonfoto samt Produktnamen eures Inventars zur Auswertung übertragen. Anthropic verwendet API-Daten nicht zum Training. Ohne KI erfolgt die Texterkennung lokal auf dem Server.</li>
        <li><b>Push-Dienst des Browsers</b> (Google, Apple, Mozilla): verschlüsselte Benachrichtigungen, nur wenn aktiviert.</li>
      </ul>
      <p>Kassenbon-Fotos werden nicht gespeichert, nur eine Prüfsumme zur Erkennung von Doppelerfassungen. Unter „Daten & Sicherung“ könnt ihr alles exportieren; unter „Mein Konto“ lässt sich das Konto löschen.</p>
    </div>
  );
}
