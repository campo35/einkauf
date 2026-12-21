// Liefert den Handy-Modus (dist-handy) wie GitHub Pages unter einem Unterordner aus – für Tests und zum Ausprobieren.
// Aufruf: node scripts/serve-handy.mjs [port] [pfad]   (Standard: 4174, /einkauf/)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const port = Number(process.argv[2] || process.env.PORT || 4174);
const prefix = (process.argv[3] || '/einkauf/').replace(/\/?$/, '/');
const root = path.resolve(process.env.HANDY_DIR || 'dist-handy');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.gz': 'application/gzip',
};

http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === prefix.slice(0, -1)) { res.writeHead(301, { Location: prefix }); return res.end(); }
  if (!p.startsWith(prefix)) { res.writeHead(404); return res.end('Not found'); }
  p = p.slice(prefix.length) || 'index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log(`Handy-Modus: http://localhost:${port}${prefix}`));
