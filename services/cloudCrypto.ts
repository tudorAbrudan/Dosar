/**
 * Criptare opțională end-to-end pentru backup-ul iCloud.
 *
 * - **Algoritm:** AES-256-GCM (autentificare via tag inclus în cipher).
 * - **Derivare cheie:** PBKDF2-HMAC-SHA256, 100.000 iterații, salt 16B random.
 * - **Verificare parolă:** un ciphertext fix (`VERIFY_PAYLOAD`) salvat în SecureStore;
 *   parola corectă re-decriptează acel payload, parola greșită aruncă.
 * - **Persistă** doar `salt` și `verify_ciphertext` în SecureStore. Parola nu e
 *   stocată niciodată — doar cheia derivată trăiește în memorie pe durata sesiunii.
 * - **Telefon nou:** aceiași doi parametri merg și în `manifest.meta.json`
 *   (`CloudManifestMeta.encryption`), altfel backup-ul nu se poate debloca fără
 *   SecureStore-ul telefonului vechi. Nu sunt secrete: salt-ul e public prin
 *   definiție, iar verificatorul nu permite nimic în plus față de manifestul
 *   criptat (oricine are manifestul poate deja încerca parole pe tag-ul GCM).
 *
 * IV-ul (12B) e prefixat în fiecare ciphertext: layout `iv || cipher_with_tag`,
 * apoi base64. Decriptarea reextrage IV-ul. Aceeași schemă pentru toate API-urile
 * (string și base64).
 */

import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToUtf8, utf8ToBytes } from './utf8';
import type { CloudEncryptionParams } from '@/types';

const PBKDF2_ITERATIONS = 100_000;
const KEY_LEN = 32; // AES-256
const SALT_LEN = 16;
const IV_LEN = 12; // GCM standard

const SALT_KEY = 'cloud_encryption_salt';
const VERIFY_KEY = 'cloud_encryption_verify';
/**
 * Plaintext folosit pentru a confirma că o parolă unlock-uiește correct cheia
 * salvată. Stabil între versiuni — schimbarea invalidează verificările existente.
 */
const VERIFY_PAYLOAD = 'CLOUD_VERIFY_OK_v1';

/** Aruncă pentru a semnala că o operație de cloud necesită deblocarea cu parolă. */
export class PasswordRequiredError extends Error {
  constructor(message = 'Parolă necesară pentru a continua') {
    super(message);
    this.name = 'PasswordRequiredError';
  }
}

// ── Session key (in-memory, niciodată persistat) ──────────────────────────────

let _sessionKey: Uint8Array | null = null;

/** Setează cheia derivată curentă. Apelat după setup/unlock; null la lock. */
export function setSessionKey(key: Uint8Array | null): void {
  _sessionKey = key;
}

/** Returnează cheia activă sau null dacă sesiunea nu e deblocată. */
export function getSessionKey(): Uint8Array | null {
  return _sessionKey;
}

/** True dacă există o cheie în memorie (sesiunea e deblocată). */
export function isSessionUnlocked(): boolean {
  return _sessionKey !== null;
}

// ── Helpers binare/base64 ─────────────────────────────────────────────────────

/**
 * Generează un salt random de `SALT_LEN` octeți folosind expo-crypto.
 *
 * @throws când expo-crypto nu poate produce randomness (extrem de rar pe device).
 */
export function generateSalt(): Uint8Array {
  return Crypto.getRandomBytes(SALT_LEN);
}

function generateIV(): Uint8Array {
  return Crypto.getRandomBytes(IV_LEN);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return globalThis.btoa(bin);
  }
  // Fallback pentru RN unde btoa lipsește.
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      B64_CHARS[(n >> 18) & 63] +
      B64_CHARS[(n >> 12) & 63] +
      B64_CHARS[(n >> 6) & 63] +
      B64_CHARS[n & 63];
  }
  if (i < bytes.length) {
    const rem = bytes.length - i;
    const n = rem === 2 ? (bytes[i] << 16) | (bytes[i + 1] << 8) : bytes[i] << 16;
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63];
    out += rem === 2 ? B64_CHARS[(n >> 6) & 63] + '=' : '==';
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLen = (len * 3) / 4 - padding;
  const out = new Uint8Array(byteLen);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const c1 = B64_CHARS.indexOf(clean[i]);
    const c2 = B64_CHARS.indexOf(clean[i + 1]);
    const c3 = clean[i + 2] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 2]);
    const c4 = clean[i + 3] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 3]);
    const n = (c1 << 18) | (c2 << 12) | (c3 << 6) | c4;
    if (p < byteLen) out[p++] = (n >> 16) & 0xff;
    if (p < byteLen) out[p++] = (n >> 8) & 0xff;
    if (p < byteLen) out[p++] = n & 0xff;
  }
  return out;
}

// ── KDF + AES-GCM ─────────────────────────────────────────────────────────────

/**
 * Derivă o cheie AES-256 din parolă + salt cu PBKDF2-HMAC-SHA256. `iterations` se schimbă doar
 * pentru coduri generate, care nu pot fi ghicite; o parolă aleasă de om le vrea pe toate.
 * Operația e CPU-intensivă (>100ms pe device); apelează doar la setup/unlock.
 *
 * @throws când `@noble/hashes` aruncă (ar fi un bug, nu o eroare așteptată).
 */
export async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS
): Promise<Uint8Array> {
  return await pbkdf2Async(sha256, utf8ToBytes(password), salt, {
    c: iterations,
    dkLen: KEY_LEN,
  });
}

/** Encriptează octeți: rezultatul e `iv || cipher_with_tag`. */
export function encryptBytes(plain: Uint8Array, key: Uint8Array): Uint8Array {
  const iv = generateIV();
  const cipher = gcm(key, iv).encrypt(plain);
  const out = new Uint8Array(iv.length + cipher.length);
  out.set(iv, 0);
  out.set(cipher, iv.length);
  return out;
}

/**
 * Inversul `encryptBytes`.
 *
 * @throws când datele sunt prea scurte sau tag-ul GCM nu se verifică (cheie greșită).
 */
export function decryptBytes(data: Uint8Array, key: Uint8Array): Uint8Array {
  if (data.length <= IV_LEN) {
    throw new Error('Date criptate invalide');
  }
  return gcm(key, data.subarray(0, IV_LEN)).decrypt(data.subarray(IV_LEN));
}

/**
 * Encriptează un string UTF-8 cu cheia dată. Ciphertext-ul include IV-ul
 * (layout `iv || cipher_with_tag`) și e returnat ca base64.
 *
 * @throws dacă `@noble/ciphers` eșuează (key length greșit etc.).
 */
export async function encryptString(plaintext: string, key: Uint8Array): Promise<string> {
  return bytesToBase64(encryptBytes(utf8ToBytes(plaintext), key));
}

/**
 * Decriptează un blob produs de `encryptString`. La tag mismatch (parolă greșită
 * sau date corupte) `@noble/ciphers` aruncă — apelantul ar trebui să prindă și să
 * convertească la `PasswordRequiredError` dacă contextul indică unlock.
 *
 * @throws când IV-ul lipsește, ciphertext-ul e prea scurt sau tag-ul GCM nu se verifică.
 */
export async function decryptString(b64Cipher: string, key: Uint8Array): Promise<string> {
  return bytesToUtf8(decryptBytes(base64ToBytes(b64Cipher), key));
}

/**
 * Encriptează un payload base64 (ex. conținutul unui fișier binar). Plaintext-ul
 * de intrare e base64 → decodificat la bytes → encriptat → re-encodat ca base64.
 *
 * @throws când base64-ul e invalid sau encriptarea eșuează.
 */
export async function encryptBase64(b64Plain: string, key: Uint8Array): Promise<string> {
  return bytesToBase64(encryptBytes(base64ToBytes(b64Plain), key));
}

/**
 * Inversul `encryptBase64`. Returnează plaintext-ul original ca base64
 * (gata de scris pe disc cu `expo-file-system` encoding `base64`).
 *
 * @throws când datele sunt prea scurte, base64-ul invalid sau tag-ul nu se verifică.
 */
export async function decryptToBase64(b64Cipher: string, key: Uint8Array): Promise<string> {
  return bytesToBase64(decryptBytes(base64ToBytes(b64Cipher), key));
}

// ── Setup / Unlock / Clear ────────────────────────────────────────────────────

/**
 * Configurează o parolă nouă. Generează salt random, derivă cheia, encriptează
 * `VERIFY_PAYLOAD` și persistă (salt + verify ciphertext) în SecureStore.
 * Returnează cheia derivată ca apelantul s-o seteze imediat ca session key.
 *
 * Apelarea repetată **suprascrie** setup-ul anterior — orice backup criptat cu
 * parola veche devine indecriptabil. Apelantul (UI) trebuie să avertizeze.
 *
 * @throws când scrierea în SecureStore eșuează sau derivarea/encriptarea aruncă.
 */
export async function setupPassword(password: string): Promise<Uint8Array> {
  if (!password || password.length < 6) {
    throw new Error('Parola trebuie să aibă cel puțin 6 caractere');
  }
  const { key, params } = await createEncryption(password);
  await adoptEncryptionParams(params);
  return key;
}

/** Cheie și parametri noi pentru o parolă, fără să persiste nimic pe telefon. */
export async function createEncryption(
  password: string,
  iterations?: number
): Promise<{ key: Uint8Array; params: CloudEncryptionParams }> {
  const salt = generateSalt();
  const key = await deriveKey(password, salt, iterations);
  const verify = await encryptString(VERIFY_PAYLOAD, key);
  return { key, params: { salt: bytesToBase64(salt), verify } };
}

/** Parametrii de criptare persistați pe acest telefon, sau null dacă nu există setup. */
export async function getEncryptionParams(): Promise<CloudEncryptionParams | null> {
  const salt = await SecureStore.getItemAsync(SALT_KEY);
  const verify = await SecureStore.getItemAsync(VERIFY_KEY);
  return salt && verify ? { salt, verify } : null;
}

/**
 * Persistă parametrii unui backup (ex. după restaurarea pe un telefon nou) ca
 * parola lui să deblocheze și backup-urile următoare de pe acest telefon.
 *
 * @throws când scrierea în SecureStore eșuează.
 */
export async function adoptEncryptionParams(params: CloudEncryptionParams): Promise<void> {
  await SecureStore.setItemAsync(SALT_KEY, params.salt);
  await SecureStore.setItemAsync(VERIFY_KEY, params.verify);
}

/**
 * Verifică o parolă contra unor parametri dați (locali sau din meta-ul backup-ului).
 * Re-derivă cheia și decriptează verificatorul. Nu persistă nimic și nu setează
 * cheia de sesiune — apelantul decide ce face cu ea.
 *
 * @throws „Parolă incorectă" la tag mismatch sau verificator diferit.
 */
export async function unlockWithParams(
  password: string,
  params: CloudEncryptionParams,
  iterations?: number
): Promise<Uint8Array> {
  const key = await deriveKey(password, base64ToBytes(params.salt), iterations);
  let plain: string;
  try {
    plain = await decryptString(params.verify, key);
  } catch {
    throw new Error('Parolă incorectă');
  }
  if (plain !== VERIFY_PAYLOAD) {
    throw new Error('Parolă incorectă');
  }
  return key;
}

/**
 * Verifică o parolă contra setup-ului persistat pe acest telefon. Match → returnează
 * cheia (apelantul o setează ca session key). Mismatch / tag invalid → aruncă.
 *
 * @throws cu „Parolă incorectă" la tag mismatch, „Criptarea nu este configurată"
 *   dacă `setupPassword` n-a fost apelat, sau citire SecureStore eșuează.
 */
export async function unlockWithPassword(password: string): Promise<Uint8Array> {
  const params = await getEncryptionParams();
  if (!params) {
    throw new Error('Criptarea nu este configurată');
  }
  return unlockWithParams(password, params);
}

/**
 * Șterge tot setup-ul de criptare (salt + verify) și clear-uiește session key-ul.
 * Apelat la dezactivarea criptării din Setări.
 *
 * Ordine: clear in-memory PRIMUL (operație care nu poate eșua), apoi delete din
 * SecureStore. Dacă SecureStore aruncă, măcar nu rămâne cheia activă în memorie
 * (altfel s-ar putea continua encriptarea după ce userul a cerut dezactivare).
 *
 * @throws când SecureStore.deleteItemAsync eșuează (rar).
 */
export async function clearPassword(): Promise<void> {
  setSessionKey(null);
  await SecureStore.deleteItemAsync(SALT_KEY);
  await SecureStore.deleteItemAsync(VERIFY_KEY);
}

/**
 * True dacă există un setup persistat în SecureStore (indiferent dacă sesiunea
 * curentă e deblocată sau nu).
 */
export async function isConfigured(): Promise<boolean> {
  return (await getEncryptionParams()) !== null;
}
