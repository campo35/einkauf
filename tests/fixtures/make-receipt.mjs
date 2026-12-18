// Erzeugt ein realistisches Kassenbon-Foto (PNG) aus Text – für automatisierte Tests der Bonerkennung.
import { chromium } from 'playwright';
import fs from 'node:fs';
const [,, input, output] = process.argv;
const text = fs.readFileSync(input, 'utf8');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 520, height: 900 }, deviceScaleFactor: 2 });
await page.setContent(`<body style="margin:0;background:#8a8a8a;padding:30px">
<pre id="r" style="font:17px/1.35 'DejaVu Sans Mono',monospace;background:#fbfaf5;color:#222;padding:24px 18px;margin:0;width:400px;transform:rotate(-1.2deg);box-shadow:0 2px 10px #0006">${esc(text)}</pre></body>`);
await page.locator('body').screenshot({ path: output, type: output.endsWith('.jpg') ? 'jpeg' : 'png', quality: output.endsWith('.jpg') ? 85 : undefined });
await browser.close();
