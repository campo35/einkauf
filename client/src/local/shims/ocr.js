// Texterkennung für Kassenbons direkt im Browser (Tesseract, Sprache Deutsch). Läuft vollständig auf dem
// Handy; die Erkennungsdateien liegen bei der App (Ordner ocr/) und werden nach dem ersten Laden zwischengespeichert.
import { createWorker } from 'tesseract.js';
import { AppError } from '../../../../server/errors.js';

const base = new URL('ocr/', document.baseURI).href;

async function bitmap(buf) {
  return createImageBitmap(new Blob([buf]), { imageOrientation: 'from-image' });
}

export async function checkImage(buf) {
  try {
    const b = await bitmap(buf);
    const ok = b.width >= 100 && b.height >= 100;
    b.close?.();
    return ok;
  } catch {
    return false;
  }
}

export async function prepareForAi(buf) { return buf; }

/** Graustufen + Kontrastspreizung in passender Größe (entspricht der Vorverarbeitung auf dem Server). */
export async function prepareForOcr(buf) {
  const b = await bitmap(buf);
  const w0 = b.width;
  const target = Math.max(1000, Math.min(2000, w0 < 1000 ? w0 * 2 : w0));
  const scale = target / w0;
  const w = Math.round(w0 * scale), h = Math.round(b.height * scale);
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(b, 0, 0, w, h);
  b.close?.();
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
    d[i] = g; hist[g]++;
  }
  // 1 % dunkelste/hellste Pixel abschneiden, dazwischen auf 0–255 spreizen
  const n = w * h, cut = n * 0.01;
  let lo = 0, hi = 255, acc = 0;
  while (lo < 255 && (acc += hist[lo]) < cut) lo++;
  acc = 0;
  while (hi > 0 && (acc += hist[hi]) < cut) hi--;
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / span));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.convertToBlob ? canvas.convertToBlob({ type: 'image/png' }) : new Promise((r) => canvas.toBlob(r, 'image/png'));
}

let workerPromise = null;
let queue = Promise.resolve();

function worker() {
  if (!workerPromise) {
    workerPromise = createWorker('deu', 1, {
      workerPath: `${base}worker.min.js`, corePath: base, langPath: base, gzip: true, cacheMethod: 'none',
    }).then(async (w) => {
      await w.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '6' });
      return w;
    }).catch((e) => {
      workerPromise = null;
      throw new AppError(503, `Die Texterkennung konnte nicht geladen werden (${e?.message || e}). Beim ersten Mal wird eine Internetverbindung gebraucht.`);
    });
  }
  return workerPromise;
}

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
