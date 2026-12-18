// Bildvorverarbeitung (sharp) und lokale Texterkennung (Tesseract, Sprache Deutsch) – läuft komplett
// auf dem eigenen Server, ohne externe Dienste.
import sharp from 'sharp';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createWorker } from 'tesseract.js';

const require = createRequire(import.meta.url);
const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/deu/package.json')), '4.0.0_best_int');

/** Dreht nach EXIF, verkleinert und erzeugt ein JPEG für die KI. */
export async function prepareForAi(buf) {
  return sharp(buf, { failOn: 'none' }).rotate().resize({ width: 1600, height: 2400, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 }).toBuffer();
}

/** Graustufen, Kontrast, Schärfe – verbessert die OCR-Qualität bei Handyfotos deutlich. */
export async function prepareForOcr(buf) {
  const img = sharp(buf, { failOn: 'none' }).rotate();
  const meta = await img.metadata();
  const w = meta.autoOrient?.width || meta.width || 1200;
  const target = Math.max(1000, Math.min(2000, w < 1000 ? w * 2 : w));
  return img.resize({ width: Math.round(target) }).grayscale().normalize().sharpen().png().toBuffer();
}

export async function checkImage(buf) {
  try {
    const m = await sharp(buf, { failOn: 'none' }).metadata();
    return !!(m.width && m.height && m.width >= 100 && m.height >= 100);
  } catch {
    return false;
  }
}

let workerPromise = null;
let queue = Promise.resolve();

async function worker() {
  if (!workerPromise) {
    workerPromise = createWorker('deu', 1, { langPath, gzip: true, cacheMethod: 'none' }).then(async (w) => {
      await w.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' });
      return w;
    }).catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
}

/** Erkennt den Text; Aufträge laufen nacheinander, damit ein kleiner Server nicht überlastet wird. */
export function ocrText(buf) {
  const job = queue.then(async () => {
    const w = await worker();
    const png = await prepareForOcr(buf);
    const { data } = await w.recognize(png);
    return { text: data.text, confidence: data.confidence };
  });
  queue = job.catch(() => {});
  return job;
}

export async function shutdownOcr() {
  if (workerPromise) { const w = await workerPromise.catch(() => null); await w?.terminate(); workerPromise = null; }
}
