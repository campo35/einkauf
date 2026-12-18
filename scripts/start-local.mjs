// Lokaler Testbetrieb per Doppelklick (aufgerufen von start-windows.bat, start-mac.command, start-linux.sh).
// Installiert beim ersten Mal die Abhängigkeiten, baut die Oberfläche bei Bedarf neu, startet den Server
// und öffnet den Browser. Optionale Einstellungen werden aus der Datei ".env" gelesen.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const isWin = process.platform === 'win32';
const say = (msg = '') => console.log(msg);
const fail = (msg) => { console.error(`\n✖ ${msg}\n`); process.exit(1); };

say('\n=== Vorratsheld – lokaler Testbetrieb ===\n');

// 1. Node.js-Version
const major = Number(process.versions.node.split('.')[0]);
if (major < 20) fail(`Node.js ${process.versions.node} ist zu alt. Bitte Node.js 22 (LTS) von https://nodejs.org installieren.`);

// 2. Einstellungen aus .env (optional), z. B. APP_URL=https://mein-pc.tailnet.ts.net
if (fs.existsSync('.env')) {
  if (process.loadEnvFile) process.loadEnvFile('.env');
  else for (const line of fs.readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  say('• Einstellungen aus .env geladen');
}
process.env.PORT ||= '3000';
const port = Number(process.env.PORT);

// 3. Läuft schon eine Instanz?
async function healthy() {
  try { return (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
}
if (await healthy()) {
  say(`• Vorratsheld läuft bereits auf Port ${port} – Browser wird geöffnet.`);
  openBrowser(`http://localhost:${port}`);
  process.exit(0);
}

// 4. Abhängigkeiten installieren, wenn sie fehlen oder package-lock.json neuer ist (z. B. nach "git pull")
function npm(args, what) {
  say(`• ${what} …`);
  const r = spawnSync(isWin ? 'npm.cmd' : 'npm', args, { stdio: 'inherit', shell: isWin });
  if (r.status !== 0) fail(`${what} ist fehlgeschlagen. Internetverbindung prüfen und erneut starten.`);
}
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
if (!fs.existsSync('node_modules') || mtime('package-lock.json') > mtime('node_modules/.package-lock.json')) {
  npm(['ci', '--no-audit', '--no-fund'], 'Abhängigkeiten werden installiert (beim ersten Mal 1–3 Minuten)');
}

// 5. Oberfläche bauen, wenn noch nicht vorhanden oder Quelltext neuer ist
function newest(dir) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newest(p) : mtime(p));
  }
  return t;
}
const built = mtime(path.join('dist', 'index.html'));
if (!built || Math.max(newest('client'), newest('shared'), mtime('vite.config.js'), mtime('package-lock.json')) > built) {
  npm(['run', 'build', '--', '--logLevel', 'warn'], 'Oberfläche wird gebaut');
}

// 6. Server starten
const server = spawn(process.execPath, ['server/index.js'], { stdio: 'inherit', env: process.env });
server.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));

for (let i = 0; i < 60 && !(await healthy()); i++) await new Promise((r) => setTimeout(r, 500));
if (!(await healthy())) {
  server.kill();
  fail(`Der Server antwortet nicht. Ist Port ${port} von einem anderen Programm belegt? Dann in .env z. B. PORT=3001 eintragen.`);
}

const local = `http://localhost:${port}`;
say('\n──────────────────────────────────────────────────────────────');
say(`  Vorratsheld läuft:   ${local}`);
say(`  Daten:               ${path.join(root, 'data')}`);
say('──────────────────────────────────────────────────────────────');
say('  Am Handy testen (Kamera, App-Installation und Push brauchen HTTPS):');
const ts = tailscaleUrl();
if (ts) {
  say(`  • Tailscale gefunden. Einmalig ausführen:  tailscale serve --bg ${port}`);
  say(`    dann auf dem Handy öffnen:              ${ts}`);
  if (process.env.APP_URL !== ts) say(`    und in .env eintragen:                  APP_URL=${ts}`);
} else {
  say('  • Empfohlen: Tailscale (kostenlos) – siehe ANLEITUNG.md, „Lokaler Testbetrieb“.');
}
for (const ip of lanAddresses()) say(`  • Im WLAN ohne Kamera/Scanner:            http://${ip}:${port}`);
say('──────────────────────────────────────────────────────────────');
say('  Beenden: dieses Fenster schließen oder Strg+C drücken.\n');
openBrowser(local);

function openBrowser(url) {
  if (process.env.NO_BROWSER) return;
  const cmd = isWin ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* kein Browser – Adresse steht oben */ }
}

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('100.') && !a.address.startsWith('169.254.'))
    .map((a) => a.address);
}

function tailscaleUrl() {
  const bins = isWin ? ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe'] : ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
  for (const bin of bins) {
    try {
      const r = spawnSync(bin, ['status', '--json'], { encoding: 'utf8', timeout: 4000 });
      if (r.status !== 0) continue;
      const name = JSON.parse(r.stdout)?.Self?.DNSName?.replace(/\.$/, '');
      if (name) return `https://${name}`;
    } catch { /* nicht installiert */ }
  }
  return null;
}
