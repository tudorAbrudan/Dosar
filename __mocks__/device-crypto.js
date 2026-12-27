/**
 * `modules/device-crypto` în Jest: aceiași algoritmi și același format, din Node (OpenSSL). Ce face
 * telefonul se verifică în simulator, pe `__tests__/fixtures/crypto-noble-v1.json`.
 */
const crypto = require('crypto');

const IV = 12;
const TAG = 16;
const bytes = buffer => new Uint8Array(buffer);

module.exports = {
  seal(plain, key) {
    const iv = crypto.randomBytes(IV);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    return bytes(Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
  },
  open(sealed, key, authenticated = new Uint8Array(0)) {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV));
    decipher.setAAD(authenticated);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG));
    const plain = decipher.update(sealed.subarray(IV, sealed.length - TAG));
    return bytes(Buffer.concat([plain, decipher.final()]));
  },
  async deriveKey(password, salt, iterations) {
    if (password.length === 0 || salt.length === 0) throw new Error('Parametri invalizi');
    return bytes(crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256'));
  },
};
