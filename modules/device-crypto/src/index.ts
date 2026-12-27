/**
 * AES-256-GCM și PBKDF2-HMAC-SHA256 făcute de telefon: CryptoKit și CommonCrypto pe iOS, `javax.crypto`
 * pe Android. Codul nostru nu aduce altă criptare (păzit de `scripts/own-crypto-audit.js`).
 */
import { requireNativeModule } from 'expo-modules-core';

const DeviceCrypto = requireNativeModule<{
  seal(plain: Uint8Array, key: Uint8Array): Uint8Array;
  open(sealed: Uint8Array, key: Uint8Array, authenticated: Uint8Array): Uint8Array;
  deriveKey(password: Uint8Array, salt: Uint8Array, iterations: number): Promise<Uint8Array>;
}>('DeviceCrypto');

/** O bucată dintr-un buffer mai mare (`subarray`) trece în nativ ca o copie exactă, nu cu tot bufferul. */
function exact(bytes: Uint8Array): Uint8Array {
  return bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
}

/** Întoarce `iv (12) || text criptat || tag (16)`, cu un IV nou de fiecare dată. */
export function seal(plain: Uint8Array, key: Uint8Array): Uint8Array {
  return DeviceCrypto.seal(exact(plain), exact(key));
}

/**
 * Inversul lui `seal`.
 *
 * @param authenticated date legate de text la criptare, fără să fie în el (AAD)
 * @throws când cheia e greșită sau datele au fost modificate
 */
export function open(
  sealed: Uint8Array,
  key: Uint8Array,
  authenticated: Uint8Array = new Uint8Array(0)
): Uint8Array {
  return DeviceCrypto.open(exact(sealed), exact(key), exact(authenticated));
}

/** Cheie de 32 de octeți dintr-o parolă, cu PBKDF2-HMAC-SHA256. */
export function deriveKey(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  return DeviceCrypto.deriveKey(exact(password), exact(salt), iterations);
}
