// Erzeugt ein EAN-13-Barcodebild und daraus ein Y4M-Video, das Chromium als Kamera verwendet
// (ohne externe Programme: Graustufenbild als Y-Ebene, neutrale Farbebenen).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import bwipjs from 'bwip-js';
import { TEST_EAN } from './helpers.js';

const W = 640, H = 480, FRAMES = 10;

export default async function globalSetup() {
  const dir = path.resolve('test-results/e2e-assets');
  fs.mkdirSync(dir, { recursive: true });
  const png = await bwipjs.toBuffer({ bcid: 'ean13', text: TEST_EAN, scale: 4, height: 22, includetext: true, backgroundcolor: 'FFFFFF', paddingwidth: 12, paddingheight: 8 });
  fs.writeFileSync(path.join(dir, 'barcode.png'), png);

  const fitted = await sharp(png).flatten({ background: '#ffffff' }).resize({ width: 600, height: H - 40, fit: 'inside' }).toBuffer({ resolveWithObject: true });
  const { width: bw, height: bh } = fitted.info;
  const left = Math.floor((W - bw) / 2), top = Math.floor((H - bh) / 2);
  const luma = await sharp(fitted.data)
    .extend({ top, bottom: H - bh - top, left, right: W - bw - left, background: '#ffffff' })
    .greyscale().raw().toBuffer({ resolveWithObject: true });
  if (luma.info.width !== W || luma.info.height !== H || luma.info.channels !== 1) throw new Error('Unerwartetes Bildformat für das Kamera-Video');
  const chroma = Buffer.alloc((W / 2) * (H / 2), 128);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma.data, chroma, chroma]);
  const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`);
  fs.writeFileSync(path.join(dir, 'barcode.y4m'), Buffer.concat([header, ...Array(FRAMES).fill(frame)]));
}
