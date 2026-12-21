import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = path.dirname(new URL(import.meta.url).pathname);

/**
 * Handy-Modus (vite build --mode handy): Die Fachlogik des Servers läuft im Browser. Node-spezifische Module
 * werden durch Browser-Fassungen ersetzt, die Texterkennung (Tesseract) wird mitgeliefert, und der Service
 * Worker bekommt eine Liste aller App-Dateien, damit die App nach dem ersten Laden komplett offline läuft.
 */
function handyMode() {
  const shims = {
    [path.join(here, 'server/db.js')]: path.join(here, 'client/src/local/shims/db.js'),
    [path.join(here, 'server/services/ocr.js')]: path.join(here, 'client/src/local/shims/ocr.js'),
    [path.join(here, 'server/services/receiptAi.js')]: path.join(here, 'client/src/local/shims/receiptAi.js'),
  };
  let outDir;
  return {
    name: 'vorratsheld-handy',
    enforce: 'pre',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null;
      const abs = path.resolve(path.dirname(importer), source);
      return shims[abs] || null;
    },
    generateBundle() {
      const core = path.dirname(require.resolve('tesseract.js-core/package.json'));
      const files = [
        ['worker.min.js', require.resolve('tesseract.js/dist/worker.min.js')],
        ['deu.traineddata.gz', path.join(path.dirname(require.resolve('@tesseract.js-data/deu/package.json')), '4.0.0_best_int/deu.traineddata.gz')],
        ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'].map((f) => [f, path.join(core, f)]),
      ];
      for (const [name, file] of files) this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: fs.readFileSync(file) });
    },
    closeBundle() {
      // Liste der Dateien für den Offline-Speicher (ohne Texterkennung – die wird bei Bedarf geladen und dann gespeichert)
      const list = [];
      const walk = (dir, rel = '') => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) { if (r !== 'ocr') walk(path.join(dir, e.name), r); } else if (!['sw.js', 'precache.json', '.nojekyll'].includes(r) && !r.endsWith('.map')) list.push(r);
        }
      };
      walk(outDir);
      fs.writeFileSync(path.join(outDir, 'precache.json'), JSON.stringify(list.map((f) => (f === 'index.html' ? './' : f))));
      fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
    },
  };
}

/** Server-Betrieb: Das Browser-Backend des Handy-Modus wird nicht mitgebaut. */
function withoutHandyBackend() {
  const target = path.join(here, 'client/src/local/backend.js');
  return {
    name: 'vorratsheld-ohne-handy-backend',
    enforce: 'pre',
    resolveId(source, importer) {
      if (importer && source.startsWith('.') && path.resolve(path.dirname(importer), source) === target) return '\0handy-backend-stub';
      return null;
    },
    load(id) {
      if (id === '\0handy-backend-stub') return 'export function localFetch() { throw new Error("Handy-Modus nicht gebaut"); }\nexport function onChange() { return () => {}; }\n';
      return null;
    },
  };
}

/** Versionskennung im Service Worker, damit Handys neue Versionen zuverlässig übernehmen */
function swVersion() {
  let outDir;
  return {
    name: 'vorratsheld-sw-version',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const f = path.join(outDir, 'sw.js');
      if (fs.existsSync(f)) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('__BUILD__', Date.now().toString(36)));
    },
  };
}

export default defineConfig(({ mode }) => {
  const handy = mode === 'handy';
  return {
    root: 'client',
    base: handy ? './' : '/',
    plugins: [react(), handy ? handyMode() : withoutHandyBackend(), swVersion()].filter(Boolean),
    build: { outDir: handy ? '../dist-handy' : '../dist', emptyOutDir: true, target: ['es2020', 'safari15'], chunkSizeWarningLimit: 900 },
    server: { port: 5173, proxy: handy ? undefined : { '/api': { target: 'http://localhost:3000', changeOrigin: false } } },
  };
});
