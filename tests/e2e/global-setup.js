// Erzeugt ein EAN-13-Barcodebild und daraus ein Video, das Chromium als Kamera verwendet.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import bwipjs from 'bwip-js';
import { TEST_EAN } from './helpers.js';

export default async function globalSetup() {
  const dir = path.resolve('test-results/e2e-assets');
  fs.mkdirSync(dir, { recursive: true });
  const png = await bwipjs.toBuffer({ bcid: 'ean13', text: TEST_EAN, scale: 4, height: 22, includetext: true, backgroundcolor: 'FFFFFF', paddingwidth: 12, paddingheight: 8 });
  fs.writeFileSync(path.join(dir, 'barcode.png'), png);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', path.join(dir, 'barcode.png'),
    '-vf', 'scale=600:-2,pad=640:480:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p', '-t', '2', '-r', '10', path.join(dir, 'barcode.y4m')]);
}
