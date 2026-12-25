/**
 * ZIP-ul scris de noi trebuie să se deschidă oriunde (JSZip, `unzip`), iar cititorul să
 * accepte backup-urile vechi, făcute cu JSZip, și să refuze arhivele ostile.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import JSZip from 'jszip';
import {
  DEFAULT_ZIP_LIMITS,
  ZipReader,
  ZipWriter,
  crc32,
  type ByteSource,
} from '@/services/zipStream';
import { utf8ToBytes } from '@/services/utf8';

const source = (bytes: Uint8Array): ByteSource => ({
  size: bytes.length,
  read: (offset, length) => bytes.slice(offset, offset + length),
});

function write(files: Record<string, Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const zip = new ZipWriter({ write: b => chunks.push(b.slice()) });
  for (const [name, data] of Object.entries(files)) zip.add(name, data);
  zip.finish();
  return new Uint8Array(Buffer.concat(chunks));
}

const PHOTO = Uint8Array.from({ length: 5000 }, (_, i) => (i * 31) % 256);
const FILES = {
  'backup.json': utf8ToBytes('{"a":"ăîșț"}'),
  'files/Mașina mea/Poliță RCA/doc.jpg': PHOTO,
  'files/gol.txt': new Uint8Array(0),
};

describe('ZipWriter', () => {
  it('produce o arhivă pe care JSZip o citește identic', async () => {
    const zip = await JSZip.loadAsync(write(FILES), { checkCRC32: true });
    expect(await zip.file('backup.json')!.async('string')).toBe('{"a":"ăîșț"}');
    expect(await zip.file('files/Mașina mea/Poliță RCA/doc.jpg')!.async('uint8array')).toEqual(
      PHOTO
    );
  });

  it('trece verificarea utilitarului de sistem unzip', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zipstream-')), 'a.zip');
    fs.writeFileSync(file, write(FILES));
    expect(execFileSync('unzip', ['-t', file]).toString()).toContain('No errors detected');
  });

  it('refuză un nume duplicat', () => {
    const zip = new ZipWriter({ write: () => undefined });
    zip.add('a', PHOTO);
    expect(() => zip.add('a', PHOTO)).toThrow('duplicată');
  });
});

describe('ZipReader', () => {
  it('citește ce scrie ZipWriter', () => {
    const zip = new ZipReader(source(write(FILES)));
    expect(zip.entries().map(e => e.name)).toEqual(Object.keys(FILES));
    expect(zip.readText('backup.json')).toBe('{"a":"ăîșț"}');
    expect(zip.read('files/Mașina mea/Poliță RCA/doc.jpg')).toEqual(PHOTO);
    expect(zip.read('files/gol.txt')).toHaveLength(0);
  });

  it.each(['STORE', 'DEFLATE'] as const)('citește arhive JSZip %s', async compression => {
    const jszip = new JSZip();
    jszip.file('backup.json', '{"v":16}');
    jszip.file('files/Ană/x.jpg', PHOTO);
    const zip = new ZipReader(
      source(await jszip.generateAsync({ type: 'uint8array', compression }))
    );
    expect(zip.readText('backup.json')).toBe('{"v":16}');
    expect(zip.read('files/Ană/x.jpg')).toEqual(PHOTO);
  });

  it('refuză un fișier care nu e ZIP și unul trunchiat', () => {
    expect(() => new ZipReader(source(PHOTO))).toThrow('invalid');
    const bytes = write(FILES);
    expect(() => new ZipReader(source(bytes.slice(0, bytes.length - 30)))).toThrow('invalid');
    expect(() => new ZipReader(source(new Uint8Array(0)))).toThrow('invalid');
  });

  it('observă conținutul modificat', () => {
    const bytes = write({ 'a.jpg': PHOTO });
    bytes[30 + 'a.jpg'.length + 100] ^= 0xff;
    expect(() => new ZipReader(source(bytes)).read('a.jpg')).toThrow('invalid');
  });

  it('aplică limitele de număr și dimensiune', () => {
    const bytes = write(FILES);
    const open = (l: Partial<typeof DEFAULT_ZIP_LIMITS>) =>
      new ZipReader(source(bytes), { ...DEFAULT_ZIP_LIMITS, ...l });
    expect(() => open({ maxEntries: 2 })).toThrow('prea multe');
    expect(() => open({ maxTotalBytes: 1000 })).toThrow('prea mare');
    expect(() => open({ maxEntryBytes: 1000 }).read('files/Mașina mea/Poliță RCA/doc.jpg')).toThrow(
      'prea mare'
    );
  });

  it('nu decomprimă mai mult decât declară intrarea (zip bomb)', async () => {
    const jszip = new JSZip();
    jszip.file('b', new Uint8Array(1_000_000));
    const bytes = await jszip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const at = Buffer.from(bytes).lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    new DataView(bytes.buffer, bytes.byteOffset).setUint32(at + 24, 10, true);
    expect(() => new ZipReader(source(bytes)).read('b')).toThrow('invalid');
  });
});

it('crc32 dă valoarea standard', () => {
  expect(crc32(utf8ToBytes('123456789'))).toBe(0xcbf43926);
});
