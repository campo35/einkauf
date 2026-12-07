// Familien-Einkauf – eigenständige Web-App
// Speicher & Anmeldung: Firebase (oder Demo-Modus ohne config)
// Scanner: BarcodeDetector (Android/Chrome) oder ZXing als Ersatz (iPhone, Firefox)
import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut, connectAuthEmulator
} from 'firebase/auth';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, setDoc, getDoc, deleteDoc, updateDoc, onSnapshot, increment, connectFirestoreEmulator
} from 'firebase/firestore';
import { MultiFormatReader, BinaryBitmap, HybridBinarizer, HTMLCanvasElementLuminanceSource, DecodeHintType, BarcodeFormat } from '@zxing/library';

/* =================== Helfer =================== */
const UNITS = ['Stk', 'kg', 'g', 'l', 'ml', 'Pck', 'Dose', 'Fl', 'Bund', 'Glas', 'Rolle', 'Tube'];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Number(n || 0).toLocaleString('de-DE', { maximumFractionDigits: 2 });
const r2 = n => Math.round(n * 100) / 100;
const keyOf = s => String(s).trim().toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'x';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const cleanCode = c => String(c || '').trim().replace(/\s+/g, '').replace(/[^0-9A-Za-z_.~:@+-]/g, '').slice(0, 64);
const normJoin = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fmtJoin = c => c.slice(0, 4) + '-' + c.slice(4);
const strip = o => { const { id, key, ...r } = o; return r; };
let toastT;
function toast(t, ms = 2600) { $('toast').textContent = t; clearTimeout(toastT); toastT = setTimeout(() => $('toast').textContent = '', ms); }
function screen(id) { for (const s of ['s-load', 's-login', 's-home', 's-app']) $(s).hidden = s !== id; }

/* =================== Gerät =================== */
// iPhone/iPad (auch iPadOS, das sich als Mac ausgibt) und installierte App (Home-Bildschirm)
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const REDIRECT_FLAG = 'fe-auth-redirect';
const ss = { get: k => { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) { } } };

/* =================== Backend: Firebase =================== */
function firebaseBackend(cfg) {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  if (cfg.emulator) { connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); connectFirestoreEmulator(db, '127.0.0.1', 8085); } // nur für Tests
  let hid = null;
  const H = p => doc(db, 'households', hid, ...p.split('/'));
  return {
    demo: false,
    onUser: cb => onAuthStateChanged(auth, u => cb(u && { id: u.uid, name: u.displayName || (u.email || '').split('@')[0] || 'Jemand' })),
    // Google: Auf iPhones und in der installierten App per Weiterleitung (Pop-ups finden dort oft nicht zurück).
    // Die Weiterleitung klappt in Safari nur, wenn authDomain = Adresse der App ist (Firebase Hosting oder Proxy).
    googleMode: () => (IS_IOS || STANDALONE) && (cfg.emulator || cfg.authDomain === location.hostname) ? 'redirect'
      : IS_IOS && STANDALONE ? 'blocked' : 'popup',
    loginGoogle() {
      const p = new GoogleAuthProvider(); p.setCustomParameters({ prompt: 'select_account' });
      if (this.googleMode() === 'redirect') { ss.set(REDIRECT_FLAG, '1'); return signInWithRedirect(auth, p); }
      return signInWithPopup(auth, p);
    },
    redirectResult: () => getRedirectResult(auth),
    loginMail: (e, p) => signInWithEmailAndPassword(auth, e, p),
    signupMail: (e, p) => createUserWithEmailAndPassword(auth, e, p),
    reset: e => sendPasswordResetEmail(auth, e),
    logout: () => signOut(auth),
    async myHousehold(u) {
      const s = await getDoc(doc(db, 'users', u.id));
      const h = s.exists() ? s.data().hid : null;
      if (!h) return null;
      const m = await getDoc(doc(db, 'households', h, 'members', u.id)).catch(() => null);
      return m && m.exists() ? h : null;
    },
    async create(u, name) {
      const ref = doc(collection(db, 'households'));
      const code = makeJoinCode();
      await setDoc(ref, { name, owner: u.id, joinCode: code, at: Date.now() });
      await setDoc(doc(db, 'households', ref.id, 'members', u.id), { name: u.name, at: Date.now() });
      await setDoc(doc(db, 'joinCodes', code), { hid: ref.id });
      await setDoc(doc(db, 'users', u.id), { hid: ref.id });
      return ref.id;
    },
    async join(u, code) {
      const s = await getDoc(doc(db, 'joinCodes', code));
      if (!s.exists()) throw new Error('code');
      const h = s.data().hid;
      await setDoc(doc(db, 'households', h, 'members', u.id), { name: u.name, code, at: Date.now() });
      await setDoc(doc(db, 'users', u.id), { hid: h });
      return h;
    },
    async leave(u) {
      await deleteDoc(doc(db, 'households', hid, 'members', u.id));
      await setDoc(doc(db, 'users', u.id), { hid: null });
    },
    use(h) { hid = h; },
    watchHousehold: (cb, err) => onSnapshot(doc(db, 'households', hid), s => cb(s.exists() ? s.data() : null), err),
    watch: (coll, cb, err) => onSnapshot(collection(db, 'households', hid, coll),
      s => cb(s.docs.map(d => ({ ...d.data(), id: d.id })), s.metadata.fromCache), err),
    put: (coll, id, data) => setDoc(H(coll + '/' + id), data),
    del: (coll, id) => deleteDoc(H(coll + '/' + id)),
    addQty: (id, d) => updateDoc(H('stock/' + id), { qty: increment(d) }),
  };
}
function makeJoinCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map(x => A[x % A.length]).join('');
}

/* =================== Backend: Demo (nur dieses Gerät) =================== */
function demoBackend() {
  const K = 'fe-demo-v1';
  let st; try { st = JSON.parse(localStorage.getItem(K)) || null; } catch (e) { st = null; }
  st = st || { list: {}, stock: {}, codes: {}, members: { demo: { name: 'Du (Demo)' } } };
  const subs = { list: [], stock: [], codes: [], members: [] };
  const save = () => { try { localStorage.setItem(K, JSON.stringify(st)); } catch (e) { } };
  const emit = c => { const a = Object.entries(st[c]).map(([id, v]) => ({ ...v, id })); subs[c].forEach(f => f(a, false)); };
  return {
    demo: true,
    onUser: cb => setTimeout(() => cb({ id: 'demo', name: 'Du (Demo)' })),
    myHousehold: async () => 'demo', use() { },
    watchHousehold: cb => { setTimeout(() => cb({ name: 'Demo-Familie', owner: 'demo', joinCode: 'DEMO0000' })); return () => { }; },
    watch: (c, cb) => { subs[c].push(cb); setTimeout(() => emit(c)); return () => { }; },
    put: async (c, id, d) => { st[c][id] = JSON.parse(JSON.stringify(d)); save(); emit(c); },
    del: async (c, id) => { delete st[c][id]; save(); emit(c); },
    addQty: async (id, d) => { if (!st.stock[id]) throw new Error('missing'); st.stock[id].qty = r2((st.stock[id].qty || 0) + d); save(); emit('stock'); },
    logout: async () => { toast('Im Demo-Modus gibt es keine Anmeldung.'); },
    leave: async () => { if (window.confirm('Alle Demo-Daten auf diesem Gerät löschen?')) { localStorage.removeItem(K); location.reload(); } },
  };
}

const B = window.FIREBASE_CONFIG ? firebaseBackend(window.FIREBASE_CONFIG) : demoBackend();

/* =================== Zustand =================== */
let me = null, house = null, list = [], stock = {}, codes = {}, members = {}, view = 'list';
const unsubs = [];
for (const s of document.querySelectorAll('select[name=unit]')) s.innerHTML = UNITS.map(u => `<option>${u}</option>`).join('');
try { const b = localStorage.getItem('fe-book'); if (b !== null) $('book').checked = b === '1'; } catch (e) { }
$('book').onchange = () => { try { localStorage.setItem('fe-book', $('book').checked ? '1' : '0'); } catch (e) { } };

/* =================== Anmeldung & Familie =================== */
const authErr = e => {
  const c = e?.code || '';
  return c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') ? 'E-Mail oder Passwort stimmt nicht.'
    : c.includes('email-already-in-use') ? 'Für diese E-Mail gibt es schon ein Konto. Bitte anmelden.'
    : c.includes('weak-password') ? 'Das Passwort braucht mindestens 6 Zeichen.'
    : c.includes('popup-closed') || c.includes('cancelled-popup') ? 'Anmeldung abgebrochen.'
    : c.includes('popup-blocked') ? 'Das Anmeldefenster wurde blockiert. Bitte Pop-ups erlauben.'
    : c.includes('network') ? 'Keine Internetverbindung.'
    : 'Das hat nicht geklappt. Bitte nochmal versuchen.';
};
$('g-login').onclick = () => {
  $('login-err').textContent = '';
  if (B.googleMode() === 'blocked') { $('login-err').textContent = 'Google-Anmeldung ist in der installierten App auf dem iPhone hier nicht eingerichtet. Bitte mit E-Mail anmelden (siehe Anleitung, Schritt 3b).'; return; }
  B.loginGoogle().catch(e => { ss.set(REDIRECT_FLAG, null); $('login-err').textContent = authErr(e); });
};
if (!B.demo && B.googleMode() === 'blocked') $('g-login').insertAdjacentHTML('afterend', '<div class="hint" style="margin:0">Auf dem iPhone in der installierten App bitte mit E-Mail anmelden.</div>');
// Rückkehr von der Google-Weiterleitung: Fehler anzeigen, Ladebildschirm bis zum Ergebnis halten
let redirectPending = !B.demo && ss.get(REDIRECT_FLAG) === '1';
if (!B.demo) B.redirectResult().catch(e => { $('login-err').textContent = authErr(e); }).finally(() => {
  ss.set(REDIRECT_FLAG, null);
  if (redirectPending) { redirectPending = false; if (!me) screen('s-login'); }
});
$('f-mail').onsubmit = e => { e.preventDefault(); const f = e.target; B.loginMail(f.email.value.trim(), f.pw.value).catch(x => $('login-err').textContent = authErr(x)); };
$('m-signup').onclick = () => { const f = $('f-mail'); if (!f.reportValidity()) return; B.signupMail(f.email.value.trim(), f.pw.value).catch(x => $('login-err').textContent = authErr(x)); };
$('m-reset').onclick = () => { const e = $('f-mail').email.value.trim(); if (!e) { $('login-err').textContent = 'Bitte zuerst die E-Mail eintragen.'; return; }
  B.reset(e).then(() => $('login-err').textContent = 'Wir haben dir eine E-Mail zum Zurücksetzen geschickt.').catch(x => $('login-err').textContent = authErr(x)); };
$('home-out').onclick = () => B.logout();
$('f-create').onsubmit = async e => { e.preventDefault(); const n = e.target.name.value.trim(); if (!n) return;
  $('home-err').textContent = 'Wird angelegt …';
  try { start(await B.create(me, n)); setTimeout(openSettings, 600); } catch (x) { $('home-err').textContent = 'Anlegen hat nicht geklappt. Bist du online?'; } };
$('f-join').onsubmit = async e => { e.preventDefault(); const c = normJoin(e.target.code.value); if (c.length !== 8) { $('home-err').textContent = 'Der Code hat 8 Zeichen, z. B. K7P2-XM4Q.'; return; }
  $('home-err').textContent = 'Trete bei …';
  try { start(await B.join(me, c)); } catch (x) { $('home-err').textContent = x?.message === 'code' ? 'Diesen Code gibt es nicht. Bitte prüfen.' : 'Beitreten hat nicht geklappt. Bist du online?'; } };

B.onUser(async u => {
  unsubs.splice(0).forEach(f => f());
  me = u;
  if (!u) { screen(redirectPending ? 's-load' : 's-login'); return; }
  screen('s-load');
  let h = null;
  try { h = await B.myHousehold(u); } catch (e) { }
  if (h) start(h); else { screen('s-home'); $('home-err').textContent = ''; }
});

function start(h) {
  B.use(h);
  screen('s-app');
  $('who').textContent = B.demo ? 'Demo-Modus' : me.name;
  if (B.demo) $('note').textContent = 'Demo-Modus: Daten bleiben nur auf diesem Gerät. Für die gemeinsame Familienliste config.js ausfüllen (siehe Anleitung).';
  const err = e => { if (e?.code === 'permission-denied') { unsubs.splice(0).forEach(f => f()); screen('s-home'); $('home-err').textContent = 'Du bist nicht mehr Mitglied dieser Familie.'; } };
  unsubs.push(B.watchHousehold(d => { house = d; $('hname').textContent = d?.name || 'Familien-Einkauf'; document.title = d?.name ? d.name + ' · Einkauf' : 'Familien-Einkauf'; fillSettings(); }, err));
  unsubs.push(B.watch('members', a => { members = {}; for (const m of a) members[m.id] = String(m.name || 'Jemand'); fillSettings(); render(); }, err));
  unsubs.push(B.watch('list', a => { list = a.filter(i => typeof i.name === 'string').map(i => ({ ...i, qty: +i.qty || 0 })); render(); }, err));
  unsubs.push(B.watch('stock', a => { const o = {}; for (const v of a) if (typeof v.name === 'string') o[v.id] = { ...v, key: v.id, qty: +v.qty || 0, min: +v.min || 0 };
    for (const k in pend) if (stock[k]) o[k] = stock[k]; stock = o; render(); }, err));
  unsubs.push(B.watch('codes', a => { codes = {}; for (const v of a) if (typeof v.key === 'string') codes[v.id] = { key: v.key, name: String(v.name || '') }; render(); }, err));
  show(location.hash === '#vorrat' ? 'stock' : 'list');
}

/* Einstellungen */
function fillSettings() {
  if (!house) return;
  $('d-hname').textContent = house.name || 'Familie';
  $('d-code').textContent = house.joinCode ? fmtJoin(house.joinCode) : '…';
  $('d-members').innerHTML = Object.entries(members).map(([id, n]) => `<li>${esc(n)}${id === house.owner ? ' (hat die Familie angelegt)' : ''}${id === me?.id ? ' – du' : ''}</li>`).join('');
}
function openSettings() { fillSettings(); $('d-settings').showModal(); }
$('b-settings').onclick = openSettings;
$('d-close').onclick = () => $('d-settings').close();
$('d-out').onclick = () => { $('d-settings').close(); B.logout(); };
$('d-leave').onclick = async () => { if (!B.demo && !window.confirm('Familie wirklich verlassen? Du kannst später mit dem Code wieder beitreten.')) return;
  try { await B.leave(me); $('d-settings').close(); unsubs.splice(0).forEach(f => f()); screen('s-home'); } catch (e) { toast('Verlassen hat nicht geklappt.'); } };
$('d-copy').onclick = async () => {
  const t = `Komm in unsere Einkaufsliste „${house?.name || 'Familie'}“: ${location.origin + location.pathname}\nAnmelden und diesen Familien-Code eingeben: ${fmtJoin(house?.joinCode || '')}`;
  try { if (navigator.share) { await navigator.share({ text: t }); return; } await navigator.clipboard.writeText(t); toast('Einladung kopiert.'); }
  catch (e) { if (e?.name !== 'AbortError') toast('Kopieren ging nicht. Code bitte abschreiben.'); }
};

/* =================== Tabs =================== */
function show(v) {
  view = v; $('v-list').hidden = v !== 'list'; $('v-stock').hidden = v !== 'stock';
  $('t-list').setAttribute('aria-selected', v === 'list'); $('t-stock').setAttribute('aria-selected', v === 'stock');
  const h = '#' + (v === 'list' ? 'wagen' : 'vorrat'); if (location.hash !== h) history.replaceState(null, '', h);
}
$('t-list').onclick = () => show('list'); $('t-stock').onclick = () => show('stock');
addEventListener('hashchange', () => show(location.hash === '#vorrat' ? 'stock' : 'list'));

/* =================== Darstellung =================== */
function status(name, need) {
  const s = stock[keyOf(name)];
  if (!s || !(s.qty > 0)) return { c: 's-no', t: 'Nicht im Vorrat' };
  const have = `${num(s.qty)} ${esc(s.unit)}`;
  if (need != null && s.qty >= need) return { c: 's-ok', t: `Vorhanden: ${have}` };
  return { c: 's-lo', t: `Nur ${have} da` };
}
function tile(it, done) {
  const st = status(it.name, it.qty), who = members[done ? (it.doneBy || it.by) : it.by];
  return `<div class="tile ${done ? '' : st.c}" data-tile="${esc(it.id)}">
    <button class="go" data-t="${esc(it.id)}" aria-label="${esc(it.name)} ${done ? 'zurück auf die Liste' : 'als gekauft markieren'}">
      <span class="ini">${esc(it.name.trim().slice(0, 1).toUpperCase())}</span>
      <span class="nm">${esc(it.name)}</span>
      <span class="q">${num(it.qty)} ${esc(it.unit)}</span>
      ${who ? `<span class="by">${done ? 'gekauft von' : 'von'} ${esc(who)}</span>` : ''}
    </button>
    ${done ? '' : `<div class="stamp">${st.t}</div>`}
    <button class="x" data-del="${esc(it.id)}" aria-label="${esc(it.name)} löschen">×</button>
  </div>`;
}
function render() {
  const open = list.filter(i => !i.done).sort((a, b) => (b.at || 0) - (a.at || 0));
  const done = list.filter(i => i.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  $('board').innerHTML = open.length ? open.map(i => tile(i, false)).join('') : '<div class="empty" style="grid-column:1/-1">Der Wagen ist leer. Leg oben etwas hinein.</div>';
  $('doneboard').innerHTML = done.map(i => tile(i, true)).join('');
  $('donewrap').hidden = !done.length;
  const cls = open.map(i => status(i.name, i.qty).c), have = cls.filter(c => c === 's-ok').length, part = cls.filter(c => c === 's-lo').length;
  $('sum').innerHTML = `<span><b>${open.length}</b>offen</span><span><b>${have}</b>schon genug im Vorrat</span><span><b>${part}</b>teilweise da</span><span><b>${open.length - have - part}</b>wirklich kaufen</span>`;
  $('n-list').textContent = open.length;
  const sk = Object.values(stock).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  $('n-stock').textContent = sk.length;
  $('dl').innerHTML = sk.map(s => `<option value="${esc(s.name)}">`).join('');
  const q = $('search').value.trim().toLowerCase();
  const onList = new Set(open.map(i => keyOf(i.name)));
  const coded = new Set(Object.values(codes).map(c => c.key));
  $('stockempty').hidden = sk.length > 0;
  $('stockrows').innerHTML = sk.filter(s => !q || s.name.toLowerCase().includes(q)).map(s => {
    const low = s.qty <= (s.min || 0);
    return `<tr class="${low ? 'low' : ''}">
    <td><b>${esc(s.name)}</b> ${coded.has(s.key) ? '<span class="tag code">Strichcode</span> ' : ''}${s.qty <= 0 ? '<span class="tag no">leer</span>' : low ? '<span class="tag no">knapp</span>' : ''}</td>
    <td class="num"><span class="step"><button data-step="${esc(s.key)}" data-d="-1" aria-label="weniger">−</button><span>${num(s.qty)} ${esc(s.unit)}</span><button data-step="${esc(s.key)}" data-d="1" aria-label="mehr">+</button></span></td>
    <td class="mn">min. <input class="minin" type="number" min="0" step="any" value="${esc(s.min || 0)}" data-min="${esc(s.key)}" aria-label="Mindestmenge ${esc(s.name)}"> ${esc(s.unit)}</td>
    <td><div class="rowbtns">${onList.has(s.key) ? '<span class="tag ok">steht auf der Liste</span>' : `<button class="ghost small" data-tolist="${esc(s.key)}">Auf die Liste</button>`}<button class="ghost small" data-sdel="${esc(s.key)}" aria-label="${esc(s.name)} aus dem Vorrat löschen">Löschen</button></div></td>
  </tr>`;
  }).join('');
  hint();
}
function hint() {
  const f = $('f-list'), n = f.name.value.trim();
  if (!n) { $('hint').textContent = 'Beim Tippen siehst du sofort, was im Vorrat ist.'; return; }
  const s = stock[keyOf(n)], need = +f.qty.value || 1, o = list.find(i => !i.done && keyOf(i.name) === keyOf(n));
  let t = !s || !(s.qty > 0) ? `<b style="color:var(--no)">${esc(n)}</b> ist nicht im Vorrat.`
    : s.qty >= need ? `<b style="color:var(--ok)">Vorhanden:</b> ${num(s.qty)} ${esc(s.unit)} im Vorrat. Wirklich kaufen?`
      : `<b style="color:var(--lo)">Nur ${num(s.qty)} ${esc(s.unit)}</b> im Vorrat.`;
  if (o) t += ` Steht schon im Wagen (${num(o.qty)} ${esc(o.unit)}), die Menge wird addiert.`;
  $('hint').innerHTML = t;
  if (s && UNITS.includes(s.unit) && !f.unit.dataset.touched) f.unit.value = s.unit;
}

/* =================== Schreiben =================== */
function fail(e) { console.error(e); toast(e?.code === 'permission-denied' ? 'Keine Berechtigung. Bist du noch Mitglied der Familie?' : 'Speichern hat nicht geklappt.'); }
const putList = (id, d) => B.put('list', id, d);
const putStock = (k, d) => B.put('stock', k, d);
async function bookIn(k, name, q, unit, min = 0) {
  const s = stock[k];
  if (s) { stock[k] = { ...s, qty: r2(s.qty + q) }; await B.addQty(k, q); }
  else await putStock(k, { name, qty: r2(q), unit, min, at: Date.now() });
}
async function bookOut(k, q) {
  const s = stock[k]; if (!s) return 0;
  const nq = Math.max(0, r2(s.qty - q));
  if (s.qty - q >= 0) await B.addQty(k, -q); else await putStock(k, { ...strip(s), qty: 0 });
  return nq;
}

$('f-list').unit.onchange = e => e.target.dataset.touched = '1';
$('f-list').name.oninput = hint; $('f-list').qty.oninput = hint;
$('f-list').onsubmit = async e => {
  e.preventDefault(); const f = e.target, name = f.name.value.trim(); if (!name) return;
  const qty = Math.max(+f.qty.value || 1, 0.1), unit = f.unit.value;
  const ex = list.find(i => !i.done && keyOf(i.name) === keyOf(name));
  f.name.value = ''; f.qty.value = 1; delete f.unit.dataset.touched; f.name.focus(); hint();
  try {
    if (ex) await putList(ex.id, { ...strip(ex), qty: r2(ex.qty + qty) });
    else await putList(uid(), { name, qty, unit, by: me.id, at: Date.now(), done: false });
  } catch (err) { fail(err); }
};
async function toggle(id) {
  const it = list.find(i => i.id === id); if (!it) return;
  const k = keyOf(it.name);
  try {
    if (!it.done) {
      let booked = 0;
      if ($('book').checked) { booked = it.qty; await bookIn(k, it.name, it.qty, it.unit); }
      await putList(id, { ...strip(it), done: true, doneAt: Date.now(), doneBy: me.id, booked });
    } else {
      if (it.booked && stock[k]) await bookOut(k, it.booked);
      await putList(id, { ...strip(it), done: false, booked: 0, doneAt: null, doneBy: null });
    }
  } catch (err) { fail(err); }
}
$('board').onclick = $('doneboard').onclick = e => {
  const d = e.target.closest('[data-del]'), t = e.target.closest('[data-t]');
  if (d) B.del('list', d.dataset.del).catch(fail); else if (t) toggle(t.dataset.t);
};
$('clear').onclick = async () => { for (const i of list.filter(i => i.done)) { try { await B.del('list', i.id); } catch (err) { fail(err); break; } } };

$('f-stock').onsubmit = async e => {
  e.preventDefault(); const f = e.target, name = f.name.value.trim(); if (!name) return;
  const k = keyOf(name), s = stock[k];
  try {
    await putStock(k, { name: s?.name || name, qty: Math.max(0, +f.qty.value || 0), unit: f.unit.value, min: Math.max(0, +f.min.value || 0), at: Date.now() });
    f.name.value = ''; f.qty.value = 1; f.name.focus();
  } catch (err) { fail(err); }
};
$('search').oninput = render;

const pend = {};
function bump(k, d) {
  const s = stock[k]; if (!s) return;
  const step = ['g', 'ml'].includes(s.unit) ? 100 : ['kg', 'l'].includes(s.unit) ? 0.5 : 1;
  const nq = Math.max(0, r2(s.qty + d * step));
  stock[k] = { ...s, qty: nq }; render();
  clearTimeout(pend[k]); pend[k] = setTimeout(() => { delete pend[k]; putStock(k, strip(stock[k])).catch(fail); }, 600);
}
$('stockrows').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.step) bump(b.dataset.step, +b.dataset.d);
  else if (b.dataset.sdel) B.del('stock', b.dataset.sdel).catch(fail);
  else if (b.dataset.tolist) {
    const s = stock[b.dataset.tolist]; if (!s) return;
    const need = Math.max((s.min || 0) - (s.qty || 0), 0) || 1;
    try { await putList(uid(), { name: s.name, qty: r2(need), unit: s.unit, by: me.id, at: Date.now(), done: false }); toast(`${s.name} steht jetzt auf der Liste.`); } catch (err) { fail(err); }
  }
};
$('stockrows').onchange = e => {
  const k = e.target.dataset.min; if (!k || !stock[k]) return;
  const v = Math.max(0, +e.target.value || 0); if (v === stock[k].min) return;
  putStock(k, { ...strip(stock[k]), min: v }).catch(fail);
};

/* =================== Live-Produktsuche =================== */
const SRC = [['Open Food Facts', 'world.openfoodfacts.org'], ['Open Beauty Facts', 'world.openbeautyfacts.org'], ['Open Products Facts', 'world.openproductsfacts.org']];
const lookCache = new Map();
async function liveFind(code) {
  if (!/^\d{6,14}$/.test(code)) return null;
  if (lookCache.has(code)) return lookCache.get(code);
  const one = async ([label, host]) => {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 7000);
    try {
      const r = await fetch(`https://${host}/api/v2/product/${code}?fields=product_name,product_name_de,brands,quantity`, { signal: ac.signal });
      if (!r.ok) return null;
      const j = await r.json(), p = j?.product;
      const n = String(p?.product_name_de || p?.product_name || '').trim();
      return j?.status === 1 && n ? { n: n.slice(0, 80), b: String(p.brands || '').split(',')[0].trim().slice(0, 40), q: String(p.quantity || '').slice(0, 20), s: label } : null;
    } catch (e) { return undefined; } finally { clearTimeout(t); }
  };
  const res = await Promise.all(SRC.map(one));
  const hit = res.find(Boolean) || null;
  if (hit || res.every(x => x === null)) lookCache.set(code, hit);
  if (!hit && res.some(x => x === undefined)) return { offline: true };
  return hit;
}
const offLink = c => 'Nachschauen bei ' + SRC.map(([l, h]) => `<a href="https://${h}/product/${encodeURIComponent(c)}" target="_blank" rel="noopener">${l.replace('Open ', '')}</a>`).join(', ');
const offInfo = (o, c) => o?.offline ? `Produktsuche gerade nicht erreichbar. ${offLink(c)}`
  : o ? `<span class="livebadge">live</span> Laut ${esc(o.s)}: <b>${esc(o.n)}</b>${o.b ? ` · ${esc(o.b)}` : ''}${o.q ? ` · ${esc(o.q)}` : ''}`
    : `In keiner Produktdatenbank gefunden. ${offLink(c)}`;

/* =================== Live-Scanner =================== */
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
const Scan = { on: false, stream: null, timer: 0, onCode: null, cont: false, last: '', lastAt: 0, busy: false, track: null, torch: false };
async function scanOpen(title, onCode, cont) {
  Object.assign(Scan, { on: true, onCode, cont, last: '', lastAt: 0, busy: false, torch: false });
  $('stitle').textContent = title; $('smsg').textContent = 'Kamera wird gestartet …'; $('scanner').hidden = false; $('storch').hidden = true;
  const video = $('svideo');
  try {
    let det = null;
    if ('BarcodeDetector' in window) {
      try { const sup = await BarcodeDetector.getSupportedFormats(); const f = FORMATS.filter(x => sup.includes(x)); if (f.includes('ean_13')) det = new BarcodeDetector({ formats: f }); } catch (e) { }
    }
    const cons = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
    Scan.stream = await navigator.mediaDevices.getUserMedia(cons);
    video.srcObject = Scan.stream; await video.play().catch(() => { });
    let read;
    if (det) read = async () => { const r = await det.detect(video); return r[0]?.rawValue; };
    else {
      // ZXing: Bildausschnitt um den Rahmen auf eine Leinwand kopieren und auslesen
      const zx = new MultiFormatReader();
      zx.setHints(new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF]], [DecodeHintType.TRY_HARDER, true]]));
      const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
      let flip = false;
      read = async () => {
        const w = video.videoWidth, h = video.videoHeight; if (!w) return null;
        flip = !flip; // abwechselnd Ausschnitt und ganzes Bild
        const cw = flip ? w : Math.round(w * 0.9), ch = flip ? h : Math.round(h * 0.5);
        const k = Math.min(1, 960 / cw); cv.width = Math.round(cw * k); cv.height = Math.round(ch * k);
        cx.drawImage(video, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cv.width, cv.height);
        try { return zx.decodeWithState(new BinaryBitmap(new HybridBinarizer(new HTMLCanvasElementLuminanceSource(cv)))).getText(); } catch (e) { return null; }
      };
    }
    const loop = async () => {
      if (!Scan.on) return;
      if (!Scan.busy && video.readyState >= 2) { try { const v = await read(); if (v) found(v); } catch (e) { } }
      Scan.timer = setTimeout(loop, det ? 120 : 180);
    };
    loop();
    Scan.track = Scan.stream?.getVideoTracks?.()[0] || null;
    const caps = Scan.track?.getCapabilities?.() || {};
    $('storch').hidden = !caps.torch;
    if (Scan.on) $('smsg').textContent = cont ? 'Strichcode in den Rahmen halten. Bekannte Produkte werden sofort abgehakt.' : 'Strichcode in den Rahmen halten';
  } catch (e) {
    console.error(e);
    $('smsg').textContent = e?.name === 'NotAllowedError' ? 'Kein Kamerazugriff. Bitte in den Browser-Einstellungen erlauben oder den Code eintippen.'
      : location.protocol !== 'https:' && location.hostname !== 'localhost' ? 'Die Kamera geht nur über https.' : 'Kamera konnte nicht gestartet werden. Bitte den Code eintippen.';
  }
}
function scanClose() {
  Scan.on = false; clearTimeout(Scan.timer);
  Scan.stream?.getTracks?.().forEach(t => t.stop()); Scan.stream = null; Scan.track = null;
  $('svideo').srcObject = null; $('scanner').hidden = true;
}
async function found(raw) {
  const c = cleanCode(raw); if (!c || !Scan.on) return;
  if (c === Scan.last && Date.now() - Scan.lastAt < 3500) return;
  Scan.last = c; Scan.lastAt = Date.now(); Scan.busy = true;
  navigator.vibrate?.(60);
  let r = null;
  try { r = await Scan.onCode(c, true); } catch (e) { console.error(e); }
  if (r?.keep && Scan.cont && Scan.on) { $('smsg').textContent = r.msg || ''; setTimeout(() => { Scan.busy = false; }, 900); }
  else scanClose();
}
$('sclose').onclick = scanClose;
$('storch').onclick = async () => { Scan.torch = !Scan.torch; try { await Scan.track.applyConstraints({ advanced: [{ torch: Scan.torch }] }); } catch (e) { } };
addEventListener('keydown', e => { if (e.key === 'Escape' && Scan.on) scanClose(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && Scan.on) scanClose(); });

/* ---- Einkaufswagen: abhaken ---- */
$('lscanbtn').onclick = () => scanOpen('Scannen und abhaken', tick, true);
$('f-lcode').onsubmit = e => { e.preventDefault(); tick($('lcode').value, false); };
let lcur = null;
function lmsg(t) { $('lscanres').hidden = true; $('lscanres').innerHTML = ''; lcur = null; $('lcode').value = ''; $('lscanmsg').textContent = t; }
function flash(id) { setTimeout(() => { const el = document.querySelector(`#doneboard [data-tile="${CSS.escape(id)}"]`); el?.classList.add('flash'); }, 80); }
async function tick(raw, fromScanner) {
  const c = cleanCode(raw); if (c.length < 3) { $('lscanmsg').textContent = 'Bitte einen gültigen Code eingeben.'; return; }
  lcur = c; const m = codes[c], open = list.filter(i => !i.done), r = $('lscanres');
  if (m) {
    const it = open.find(i => keyOf(i.name) === m.key);
    if (it) {
      await toggle(it.id);
      const t = `Abgehakt: ${it.name} (${num(it.qty)} ${it.unit})${$('book').checked ? ', im Vorrat gebucht' : ''}.`;
      lmsg(t); flash(it.id); if (!fromScanner) $('lcode').focus();
      return { keep: true, msg: '✓ ' + t + ' Weiter scannen …' };
    }
    const s = stock[m.key]; r.hidden = false; $('lscanmsg').textContent = `${m.name || s?.name || 'Dieses Produkt'} steht nicht im Wagen.`;
    r.innerHTML = `<div class="res new"><div class="t">${esc(m.name || s?.name || 'Unbekannt')}</div><div class="m">Nicht auf der Liste${s ? ` · im Vorrat: <b>${num(s.qty)} ${esc(s.unit)}</b>` : ''}</div>
      <div class="acts"><button class="btn" data-l="extra">Trotzdem gekauft: 1 ${esc(s?.unit || 'Stk')} in den Vorrat</button><button class="ghost" data-l="cancel">Abbrechen</button></div></div>`;
    r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return { keep: false };
  }
  r.hidden = false; r.innerHTML = '';
  $('lscanmsg').textContent = 'Code unbekannt, suche live in den Produktdatenbanken …';
  if (fromScanner) scanClose();
  const o = await liveFind(c); if (lcur !== c) return;
  const ok = o && o.n ? keyOf(o.n + ' ' + o.b) : '';
  const hit = i => ok && keyOf(i.name).length > 2 && ok.includes(keyOf(i.name));
  const sorted = [...open].sort((a, b) => hit(b) - hit(a));
  $('lscanmsg').textContent = o?.n ? `Gefunden: ${o.n}${o.b ? ' (' + o.b + ')' : ''}` : 'Diesen Code kennt die App noch nicht.';
  r.innerHTML = `<div class="res new"><div class="t">${o?.n ? esc(o.n) : 'Was ist das?'}</div><div class="m">${offInfo(o, c)}<br>Code ${esc(c)}. Tippe auf das passende Produkt im Wagen: Es wird abgehakt und der Code gespeichert.</div>
    ${open.length ? `<div class="pick">${sorted.map(i => `<button class="${hit(i) ? 'btn' : 'ghost'}" data-pick="${esc(i.id)}">${esc(i.name)}</button>`).join('')}</div>` : '<div class="m">Der Wagen ist leer.</div>'}
    <div class="acts" style="margin-top:10px">${o?.n ? `<button class="ghost" data-l="addnew">Nicht auf der Liste: „${esc(o.n.slice(0, 30))}“ in den Vorrat</button>` : ''}<button class="ghost" data-l="cancel">Abbrechen</button></div></div>`;
  r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  r.dataset.offname = o?.n || '';
  return { keep: false };
}
$('lscanres').onclick = async e => {
  const b = e.target.closest('button'); if (!b || !lcur) return; const c = lcur;
  if (b.dataset.l === 'cancel') return lmsg('Kamera auf den Strichcode halten: Produkte im Wagen werden automatisch abgehakt.');
  try {
    if (b.dataset.l === 'extra') {
      const m = codes[c], s = stock[m.key];
      await bookIn(m.key, m.name || s?.name, 1, s?.unit || 'Stk');
      return lmsg(`${m.name || s?.name}: 1 ${s?.unit || 'Stk'} in den Vorrat gebucht.`);
    }
    if (b.dataset.l === 'addnew') {
      const n = $('lscanres').dataset.offname; if (!n) return; const k = keyOf(n);
      await bookIn(k, n, 1, 'Stk'); await B.put('codes', c, { key: k, name: n, at: Date.now(), by: me.id });
      return lmsg(`${n}: 1 Stk in den Vorrat gebucht. Der Code wird ab jetzt erkannt.`);
    }
    if (b.dataset.pick) {
      const it = list.find(i => i.id === b.dataset.pick && !i.done); if (!it) return;
      await B.put('codes', c, { key: keyOf(it.name), name: it.name, at: Date.now(), by: me.id });
      await toggle(it.id); lmsg(`Abgehakt: ${it.name}. Der Code wird ab jetzt erkannt.`); flash(it.id);
    }
  } catch (err) { fail(err); }
};

/* ---- Vorrat: ein- und ausbuchen ---- */
$('scanbtn').onclick = () => scanOpen('Vorrat scannen', c => { lookup(c); return { keep: false }; }, false);
$('f-code').onsubmit = e => { e.preventDefault(); lookup($('code').value); };
let cur = null;
function done(t) { $('scanres').hidden = true; $('scanres').innerHTML = ''; cur = null; $('code').value = ''; $('scanmsg').textContent = t; toast(t); }
function lookup(raw) {
  const c = cleanCode(raw); if (c.length < 3) { $('scanmsg').textContent = 'Bitte einen gültigen Code eingeben.'; return; }
  cur = c; $('code').value = c; const m = codes[c], s = m && stock[m.key], r = $('scanres'); r.hidden = false;
  if (s) {
    $('scanmsg').textContent = 'Erkannt.';
    r.innerHTML = `<div class="res"><div class="t">${esc(s.name)}</div>
      <div class="m">Code ${esc(c)} · im Vorrat: <b>${num(s.qty)} ${esc(s.unit)}</b>${s.qty <= (s.min || 0) ? ' · knapp' : ''}</div>
      <div class="acts"><input id="rq" type="number" min="0.1" step="any" value="1" aria-label="Menge"><span>${esc(s.unit)}</span>
      <button class="btn" data-act="in">Einbuchen</button><button class="ghost" data-act="out">Entnehmen</button><button class="ghost" data-act="again" title="Gleich noch einen scannen">Einbuchen + nächster</button></div></div>`;
    $('rq').focus(); $('rq').select();
  } else {
    $('scanmsg').textContent = 'Neuer Code: Einmal benennen, danach wird er sofort erkannt.';
    r.innerHTML = `<div class="res new"><div class="t">Neuer Strichcode</div><div class="m">Code ${esc(c)}. Steht das Produkt schon im Vorrat, wähle seinen Namen aus der Liste.<br><span id="offinfo">Suche live in den Produktdatenbanken …</span></div>
      <form class="add stock" id="f-new" autocomplete="off">
      <input name="name" list="dl" placeholder="Produktname, z. B. Vollmilch" aria-label="Produktname" required maxlength="60" value="${esc(m?.name || '')}">
      <input name="qty" type="number" min="0" step="any" value="1" aria-label="Menge">
      <select name="unit" aria-label="Einheit">${UNITS.map(u => `<option>${u}</option>`).join('')}</select>
      <input name="min" type="number" min="0" step="any" value="1" aria-label="Mindestmenge" title="Mindestmenge">
      <button class="btn">Anlegen und einbuchen</button></form></div>`;
    const nf = $('f-new');
    nf.name.oninput = () => { const s = stock[keyOf(nf.name.value)]; if (s) { if (UNITS.includes(s.unit)) nf.unit.value = s.unit; nf.min.value = s.min || 0; } };
    liveFind(c).then(o => {
      if (cur !== c || !$('offinfo')) return; $('offinfo').innerHTML = offInfo(o, c);
      if (o?.n && !nf.name.value) { nf.name.value = o.n.slice(0, 60); nf.name.select(); $('scanmsg').textContent = 'Live gefunden. Name prüfen, ggf. kürzen (z. B. „Milch“), dann einbuchen.'; }
    });
    nf.name.focus();
    nf.onsubmit = async e => {
      e.preventDefault(); const name = nf.name.value.trim(); if (!name) return;
      const k = keyOf(name), s = stock[k], q = Math.max(0, +nf.qty.value || 0);
      try {
        await bookIn(k, name, q, nf.unit.value, Math.max(0, +nf.min.value || 0));
        await B.put('codes', c, { key: k, name: s?.name || name, at: Date.now(), by: me.id });
        done(`${s?.name || name}: ${num(q)} ${s?.unit || nf.unit.value} eingebucht, der Code ist gespeichert.`);
      } catch (err) { fail(err); }
    };
  }
  r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
$('scanres').onclick = async e => {
  const b = e.target.closest('[data-act]'); if (!b || !cur) return;
  const m = codes[cur], s = m && stock[m.key]; if (!s) return;
  const q = Math.max(0, +$('rq').value || 0); if (!q) return;
  try {
    let nq;
    if (b.dataset.act === 'out') nq = await bookOut(s.key, q);
    else { nq = r2(s.qty + q); await bookIn(s.key, s.name, q, s.unit); }
    done(`${s.name}: ${b.dataset.act === 'out' ? 'entnommen' : 'eingebucht'}, jetzt ${num(nq)} ${s.unit}.`);
    if (b.dataset.act === 'again') $('scanbtn').click(); else $('code').focus();
  } catch (err) { fail(err); }
};
$('scanres').onkeydown = e => { if (e.key === 'Enter' && e.target.id === 'rq') { e.preventDefault(); $('scanres').querySelector('[data-act=in]').click(); } };

/* =================== Offline-Fähigkeit =================== */
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
addEventListener('offline', () => toast('Offline: Änderungen werden gespeichert und später übertragen.', 4000));
addEventListener('online', () => toast('Wieder online.'));
