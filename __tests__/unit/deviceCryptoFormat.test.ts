/**
 * Backup-urile și pachetele făcute înainte de `modules/device-crypto` (AES din `@noble/ciphers`,
 * până la 3.20.1) trebuie să se deschidă în continuare. Valorile din fixture sunt scrise de codul
 * vechi; nu se regenerează.
 */
import { readFileSync } from 'fs';
import path from 'path';
import {
  base64ToBytes,
  bytesToBase64,
  decryptString,
  deriveKey,
  unlockWithParams,
} from '@/services/cloudCrypto';
import { open } from '@/modules/device-crypto/src';
import { bytesToUtf8, utf8ToBytes } from '@/services/utf8';

interface OldEntry {
  password: string;
  iterations: number;
  key: string;
  verify: string;
  text: string;
  empty: string;
  withAad: string;
}

const old = JSON.parse(
  readFileSync(path.join(__dirname, '../fixtures/crypto-noble-v1.json'), 'utf8')
) as { salt: string; passwords: OldEntry[] };

describe.each(old.passwords)('date criptate de versiunile vechi, parola „$password"', entry => {
  it('derivă aceeași cheie', async () => {
    const key = await deriveKey(entry.password, base64ToBytes(old.salt), entry.iterations);
    expect(bytesToBase64(key)).toBe(entry.key);
  });

  it('se deblochează cu parola și cu parametrii din backup', async () => {
    const params = { salt: old.salt, verify: entry.verify };
    const key = await unlockWithParams(entry.password, params, entry.iterations);
    expect(await decryptString(entry.text, key)).toBe('Înmatriculare: CJ-10-ABC');
    await expect(unlockWithParams('alta-parola', params, entry.iterations)).rejects.toThrow(
      'Parolă incorectă'
    );
  });

  it('deschide un text gol și un câmp legat de dosarul lui', () => {
    const key = base64ToBytes(entry.key);
    expect(open(base64ToBytes(entry.empty), key)).toHaveLength(0);
    const sealed = base64ToBytes(entry.withAad);
    expect(bytesToUtf8(open(sealed, key, utf8ToBytes('record-1')))).toBe('dosar');
    expect(() => open(sealed, key, utf8ToBytes('record-2'))).toThrow();
  });
});

it('o parolă goală e o parolă greșită, nu o eroare tehnică', async () => {
  const params = { salt: old.salt, verify: old.passwords[0].verify };
  await expect(unlockWithParams('', params)).rejects.toThrow('Parolă incorectă');
});
