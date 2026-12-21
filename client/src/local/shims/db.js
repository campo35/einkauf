// Ersatz für server/db.js im Handy-Modus (ohne Node.js): IDs, Zeitstempel und SHA-256 im Browser.
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export const newId = () => (crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
export const now = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);
export const sha256 = (x) => bytesToHex(nobleSha256(typeof x === 'string' ? utf8ToBytes(x) : x instanceof Uint8Array ? x : new Uint8Array(x)));
export function openDb() { throw new Error('openDb ist im Handy-Modus nicht verfügbar.'); }
