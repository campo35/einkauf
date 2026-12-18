// Barcode-Scanner mit der Handykamera.
// Android/Chrome: eingebauter BarcodeDetector (schnell, hardwarebeschleunigt).
// iPhone/Firefox/sonstige: ZXing (JavaScript) als Ersatz. Zusätzlich: Foto auswählen und Code eintippen.
import React, { useEffect, useRef, useState } from 'react';
import { X, Flashlight, Keyboard, ImageUp } from 'lucide-react';
import { validGtin } from '../../shared/logic.js';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

export const cleanCode = (c) => String(c || '').trim().replace(/\s+/g, '').replace(/[^0-9A-Za-z_.~:@+\-/]/g, '').slice(0, 64);

async function makeDetector() {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const sup = await window.BarcodeDetector.getSupportedFormats();
    const f = FORMATS.filter((x) => sup.includes(x));
    return f.includes('ean_13') ? new window.BarcodeDetector({ formats: f }) : null;
  } catch { return null; }
}

// ZXing wird nur geladen, wenn der Browser keinen eingebauten Barcode-Leser hat (spart ~400 KB beim Start).
let ZX = null;
async function zxingReader() {
  ZX ||= await import('@zxing/library');
  const { MultiFormatReader, DecodeHintType, BarcodeFormat: F } = ZX;
  const zx = new MultiFormatReader();
  zx.setHints(new Map([[DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.QR_CODE]], [DecodeHintType.TRY_HARDER, true]]));
  return zx;
}

function decodeCanvas(zx, canvas) {
  const { BinaryBitmap, HybridBinarizer, HTMLCanvasElementLuminanceSource } = ZX;
  try { return zx.decodeWithState(new BinaryBitmap(new HybridBinarizer(new HTMLCanvasElementLuminanceSource(canvas)))).getText(); } catch { return null; }
}

/** Liest einen Barcode aus einem Foto (Datei) */
export async function decodeImageFile(file) {
  const bmp = await createImageBitmap(file);
  const det = await makeDetector();
  if (det) {
    try { const r = await det.detect(bmp); if (r[0]?.rawValue) return cleanCode(r[0].rawValue); } catch { /* ZXing versuchen */ }
  }
  const zx = await zxingReader();
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  for (const max of [1400, 900, 2000]) {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    const v = decodeCanvas(zx, cv);
    if (v) return cleanCode(v);
  }
  return null;
}

/**
 * Vollbild-Scanner. onCode(code) kann { keep: true, msg } zurückgeben, um weiter zu scannen (Serienmodus).
 */
export function Scanner({ title = 'Barcode scannen', hint = 'Barcode in den Rahmen halten', onCode, onClose }) {
  const video = useRef(null);
  const [msg, setMsg] = useState('Kamera wird gestartet …');
  const [torch, setTorch] = useState(null); // null = nicht verfügbar
  const [manual, setManual] = useState(false);
  const [code, setCode] = useState('');
  const [flash, setFlash] = useState(false);
  const stateRef = useRef({ busy: false, last: '', lastAt: 0, stream: null, track: null, on: true, candidate: '', candCount: 0 });

  async function handle(raw) {
    const s = stateRef.current;
    const c = cleanCode(raw);
    if (!c || s.busy) return;
    if (/^\d+$/.test(c) && !validGtin(c)) return; // Lesefehler (falsche Prüfziffer) ignorieren
    if (c === s.last && Date.now() - s.lastAt < 2500) return;
    s.busy = true; s.last = c; s.lastAt = Date.now();
    navigator.vibrate?.(60);
    setFlash(true); setTimeout(() => setFlash(false), 250);
    let r;
    try { r = await onCode(c); } catch (e) { r = { keep: true, msg: e.message }; }
    if (r?.keep && s.on) { setMsg(r.msg || hint); setTimeout(() => { s.busy = false; }, 700); } else onClose?.();
  }

  useEffect(() => {
    const s = stateRef.current;
    let timer;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('nocam'), { name: 'NoCamera' });
        const det = await makeDetector();
        s.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        if (!s.on) { s.stream.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current;
        v.srcObject = s.stream;
        await v.play().catch(() => {});
        s.track = s.stream.getVideoTracks()[0];
        if (s.track?.getCapabilities?.().torch) setTorch(false);
        setMsg(hint);
        let read;
        if (det) read = async () => (await det.detect(v))[0]?.rawValue;
        else {
          const zx = await zxingReader();
          const cv = document.createElement('canvas');
          const cx = cv.getContext('2d', { willReadFrequently: true });
          let flip = false;
          read = async () => {
            const w = v.videoWidth, h = v.videoHeight;
            if (!w) return null;
            flip = !flip; // abwechselnd Ausschnitt (Rahmen) und ganzes Bild
            const cw = flip ? w : Math.round(w * 0.9), ch = flip ? h : Math.round(h * 0.5);
            const k = Math.min(1, 960 / cw);
            cv.width = Math.round(cw * k); cv.height = Math.round(ch * k);
            cx.drawImage(v, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, cv.width, cv.height);
            return decodeCanvas(zx, cv);
          };
        }
        const loop = async () => {
          if (!s.on) return;
          if (!s.busy && v.readyState >= 2) { try { const c = await read(); if (c) await handle(c); } catch { /* weiter */ } }
          timer = setTimeout(loop, det ? 120 : 180);
        };
        loop();
      } catch (e) {
        setManual(true);
        setMsg(e?.name === 'NotAllowedError' ? 'Kein Kamerazugriff. Bitte in den Einstellungen erlauben – oder den Code eintippen bzw. ein Foto wählen.'
          : location.protocol !== 'https:' && location.hostname !== 'localhost' ? 'Die Kamera funktioniert nur über https.' : 'Kamera nicht verfügbar. Bitte Code eintippen oder Foto wählen.');
      }
    })();
    const vis = () => { if (document.hidden) onClose?.(); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      s.on = false;
      clearTimeout(timer);
      s.stream?.getTracks().forEach((t) => t.stop());
      document.removeEventListener('visibilitychange', vis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggleTorch() {
    const s = stateRef.current;
    try { await s.track.applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch); } catch { /* nicht unterstützt */ }
  }

  async function fromPhoto(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setMsg('Foto wird ausgelesen …');
    const c = await decodeImageFile(f).catch(() => null);
    if (c) handle(c); else setMsg('Im Foto wurde kein Barcode gefunden. Bitte näher und scharf fotografieren.');
  }

  return (
    <div className="scanner" role="dialog" aria-label={title}>
      <video ref={video} playsInline muted className="scanner-video" />
      <div className={`scanner-frame${flash ? ' hit' : ''}`} />
      <div className="scanner-top">
        <button className="icon-btn light" onClick={onClose} aria-label="Scanner schließen"><X size={26} /></button>
        <strong>{title}</strong>
        {torch !== null ? <button className="icon-btn light" onClick={toggleTorch} aria-label="Taschenlampe"><Flashlight size={24} fill={torch ? '#fff' : 'none'} /></button> : <span style={{ width: 44 }} />}
      </div>
      <div className="scanner-bottom">
        <p className="scanner-msg" data-testid="scanner-msg">{msg}</p>
        {manual ? (
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (code) { handle(code); setCode(''); } }}>
            <input className="input" autoFocus inputMode="numeric" placeholder="Barcode eintippen" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Barcode" />
            <button className="btn primary">OK</button>
          </form>
        ) : null}
        <div className="row center gap">
          <button className="btn ghost light" onClick={() => setManual((m) => !m)}><Keyboard size={18} /> Eintippen</button>
          <label className="btn ghost light"><ImageUp size={18} /> Foto<input type="file" accept="image/*" hidden onChange={fromPhoto} /></label>
        </div>
      </div>
    </div>
  );
}
