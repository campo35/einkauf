// End-to-End-Tests für den Handy-Modus (ohne Server): dieselben Abläufe wie im Server-Betrieb plus
// handy-spezifische Tests (Speicherung auf dem Gerät, Offline-Start, Sicherung, Übernahme der alten App).
// Die App wird wie auf GitHub Pages unter einem Unterordner ausgeliefert.
import base from './playwright.config.js';

process.env.E2E_HANDY = '1';
const PORT = Number(process.env.E2E_HANDY_PORT || 4174);

export default {
  ...base,
  outputDir: 'test-results/e2e-handy-output',
  use: { ...base.use, baseURL: `http://localhost:${PORT}/einkauf/` },
  webServer: {
    command: `npx vite build --mode handy --logLevel warn && node scripts/serve-handy.mjs ${PORT} /einkauf/`,
    url: `http://localhost:${PORT}/einkauf/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
};
