// Grundgerüst: Navigation (Hash-Routen), Anmeldung, Haushaltsauswahl, Statusleiste
import React, { useEffect, useState } from 'react';
import { LayoutDashboard, ShoppingCart, Package, MapPin, Plus, Settings as SettingsIcon, WifiOff, RefreshCw } from 'lucide-react';
import { useApp, refresh, resetSession, toast, showError, loadConfig } from './store.js';
import { HANDY } from './mode.js';
import { api } from './api.js';
import { Toast, DialogHost, Spinner, Field, cx } from './ui.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Shopping from './pages/Shopping.jsx';
import Inventory from './pages/Inventory.jsx';
import ProductDetail from './pages/ProductDetail.jsx';
import Locations from './pages/Locations.jsx';
import Capture from './pages/Capture.jsx';
import Settings from './pages/Settings.jsx';

export function useRoute() {
  const [hash, setHash] = useState(location.hash || '#/dashboard');
  useEffect(() => {
    const f = () => setHash(location.hash || '#/dashboard');
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
}
export const go = (path) => { location.hash = `#/${path}`; };

const NAV = [
  ['dashboard', 'Übersicht', LayoutDashboard],
  ['list', 'Einkaufen', ShoppingCart],
  ['capture', 'Erfassen', Plus],
  ['inventory', 'Inventar', Package],
  ['locations', 'Lagerorte', MapPin],
];

export default function App() {
  const status = useApp((s) => s.status);
  const route = useRoute();
  const [page, ...args] = route;

  if (page === 'reset') return <Shell><ResetPassword token={args[0]} /></Shell>;
  if (status === 'loading') return <Spinner label="Lade …" />;
  if (status === 'offline') return <Shell><OfflineStart /></Shell>;
  if (status === 'error') return <Shell><StartError /></Shell>;
  if (status === 'auth') return <Shell><Auth invite={page === 'join' ? args[0] : ''} /></Shell>;
  if (status === 'nohousehold') return <Shell><NoHousehold invite={page === 'join' ? args[0] : ''} /></Shell>;
  return <Main page={page} args={args} />;
}

function Shell({ children }) {
  return <div className="auth-shell"><div className="brand"><img src="icon.svg" alt="" width="56" height="56" /><h1>Vorratsheld</h1><p>Einkauf, Inventar und Lagerorte – automatisch abgeglichen.</p></div>{children}<Toast /><DialogHost /></div>;
}

function Main({ page, args }) {
  const { online, pending, state } = useApp((s) => ({ online: s.online, pending: s.pending, state: s.state }));
  const low = useApp((s) => s.derived?.low.filter((l) => !l.on_list).length || 0);
  const openCount = state.items.filter((i) => !i.checked).length;
  useEffect(() => { window.scrollTo(0, 0); }, [page]);
  if (page === 'join') { setTimeout(() => go('settings'), 0); }
  let content;
  switch (page) {
    case 'list': content = <Shopping listId={args[0]} />; break;
    case 'inventory': content = <Inventory />; break;
    case 'product': content = <ProductDetail id={args[0]} />; break;
    case 'locations': content = <Locations id={args[0]} />; break;
    case 'capture': content = <Capture mode={args[0]} />; break;
    case 'settings': content = <Settings section={args[0]} />; break;
    default: content = <Dashboard />;
  }
  const active = page === 'product' ? 'inventory' : page === 'settings' ? '' : page || 'dashboard';
  return (
    <div className="app">
      <header className="topbar">
        <a href="#/dashboard" className="topbar-title"><img src="icon.svg" alt="" width="28" height="28" /> <span>{state.household.name}</span></a>
        <div className="topbar-right">
          {!HANDY && (!online || pending > 0) && (
            <span className="sync-pill" title="Änderungen werden übertragen, sobald wieder Netz da ist">
              {!online ? <WifiOff size={15} /> : <RefreshCw size={15} />} {pending > 0 ? `${pending} ausstehend` : 'offline'}
            </span>
          )}
          <a className={cx('icon-btn', page === 'settings' && 'active')} href="#/settings" aria-label="Einstellungen"><SettingsIcon size={22} /></a>
        </div>
      </header>
      <main className="content">{content}</main>
      <nav className="tabbar" aria-label="Hauptnavigation">
        {NAV.map(([id, label, Icon]) => (
          <a key={id} href={`#/${id}`} className={cx('tab', active === id && 'active', id === 'capture' && 'tab-main')} aria-current={active === id ? 'page' : undefined}>
            <span className="tab-icon"><Icon size={id === 'capture' ? 28 : 22} />
              {id === 'list' && openCount > 0 && <span className="dot-count">{openCount}</span>}
              {id === 'dashboard' && low > 0 && <span className="dot-count warn">{low}</span>}
            </span>
            <span className="tab-label">{label}</span>
          </a>
        ))}
      </nav>
      <Toast />
      <DialogHost />
    </div>
  );
}

function StartError() {
  const error = useApp((s) => s.error);
  return (
    <div className="card center stack">
      <p><b>Die App konnte ihre Daten auf diesem Gerät nicht öffnen.</b></p>
      <p className="small muted">{error}</p>
      <p className="small">Bitte prüfen, ob der Browser im privaten Modus läuft oder Website-Daten blockiert. Beim allerersten Start wird kurz eine Internetverbindung gebraucht.</p>
      <button className="btn primary" onClick={() => location.reload()}>Erneut versuchen</button>
    </div>
  );
}

function OfflineStart() {
  return <div className="card center"><p>Keine Verbindung zum Server.</p><button className="btn primary" onClick={() => refresh()}>Erneut versuchen</button></div>;
}

function Auth({ invite }) {
  const cfg = useApp((s) => s.config);
  const [mode, setMode] = useState(invite ? 'register' : 'login');
  const [f, setF] = useState({ name: '', email: '', password: '', invite_code: invite || '', household_name: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (cfg?.registration === 'first') setMode('register'); }, [cfg?.registration]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      if (mode === 'login') await api.post('/api/auth/login', { email: f.email, password: f.password });
      else await api.post('/api/auth/register', f);
      resetSession();
      await refresh();
      loadConfig();
      if (location.hash.startsWith('#/join')) location.hash = '#/dashboard';
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  const first = cfg?.registration === 'first';
  return (
    <form className="card auth-card" onSubmit={submit}>
      <div className="seg">
        <button type="button" className={cx(mode === 'login' && 'on')} onClick={() => setMode('login')}>Anmelden</button>
        <button type="button" className={cx(mode === 'register' && 'on')} onClick={() => setMode('register')}>Konto anlegen</button>
      </div>
      {mode === 'register' && first && <p className="note">Willkommen! Du legst das erste Konto an und wirst Verwalter dieser Installation.</p>}
      {mode === 'register' && <Field label="Dein Name"><input className="input" required value={f.name} onChange={set('name')} autoComplete="name" /></Field>}
      <Field label="E-Mail"><input className="input" type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></Field>
      <Field label="Passwort" hint={mode === 'register' ? 'Mindestens 8 Zeichen' : null}>
        <input className="input" type="password" required minLength={mode === 'register' ? 8 : 1} value={f.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
      </Field>
      {mode === 'register' && !first && (
        <Field label="Einladungscode des Haushalts" hint={cfg?.registration === 'open' ? 'Leer lassen, um einen neuen Haushalt anzulegen.' : 'Den Code bekommst du von einem Haushaltsmitglied (Einstellungen → Haushalt).'}>
          <input className="input" value={f.invite_code} onChange={set('invite_code')} placeholder="z. B. K7P2XM4Q" autoCapitalize="characters" />
        </Field>
      )}
      {mode === 'register' && !f.invite_code && (first || cfg?.registration === 'open') && (
        <Field label="Name des Haushalts"><input className="input" value={f.household_name} onChange={set('household_name')} placeholder="z. B. Familie Müller" /></Field>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn primary block" disabled={busy}>{busy ? '…' : mode === 'login' ? 'Anmelden' : 'Konto anlegen'}</button>
      {mode === 'login' && <p className="muted small">Passwort vergessen? Der Haushaltsverwalter kann dir unter Einstellungen → Haushalt einen Link zum Zurücksetzen erstellen.</p>}
    </form>
  );
}

function NoHousehold({ invite }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState(invite || '');
  async function create(e) { e.preventDefault(); try { await api.post('/api/household', { name }); await refresh(); } catch (x) { showError(x); } }
  async function join(e) { e.preventDefault(); try { await api.post('/api/household/join', { invite_code: code }); await refresh(); toast('Willkommen im Haushalt!'); } catch (x) { showError(x); } }
  async function logout() { await api.post('/api/auth/logout'); resetSession(); refresh(); }
  return (
    <div className="stack">
      <form className="card" onSubmit={join}>
        <h2>Haushalt beitreten</h2>
        <Field label="Einladungscode"><input className="input" value={code} onChange={(e) => setCode(e.target.value)} required /></Field>
        <button className="btn primary block">Beitreten</button>
      </form>
      <form className="card" onSubmit={create}>
        <h2>Neuen Haushalt anlegen</h2>
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Familie Müller" /></Field>
        <button className="btn block">Anlegen</button>
      </form>
      <button className="btn ghost" onClick={logout}>Abmelden</button>
    </div>
  );
}

function ResetPassword({ token }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault();
    try { await api.post('/api/auth/reset', { token, password: pw }); toast('Passwort geändert.'); location.hash = '#/dashboard'; resetSession(); refresh(); } catch (x) { setErr(x.message); }
  }
  return (
    <form className="card auth-card" onSubmit={submit}>
      <h2>Neues Passwort festlegen</h2>
      <Field label="Neues Passwort" hint="Mindestens 8 Zeichen"><input className="input" type="password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field>
      {err && <p className="error">{err}</p>}
      <button className="btn primary block">Speichern</button>
    </form>
  );
}
