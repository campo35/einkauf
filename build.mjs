import { build } from 'esbuild';
import { cpSync, mkdirSync, existsSync } from 'fs';
mkdirSync('docs', { recursive: true });
await build({ entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', target: ['es2020', 'safari15'], outfile: 'docs/app.js', legalComments: 'none' });
for (const f of ['index.html', 'style.css', 'manifest.webmanifest', 'sw.js', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png']) cpSync('src/' + f, 'docs/' + f);
// config.js nur beim ersten Mal kopieren, damit eingetragene Zugangsdaten nicht überschrieben werden
if (!existsSync('docs/config.js')) cpSync('src/config.js', 'docs/config.js');
console.log('docs/ fertig');
