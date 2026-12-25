/**
 * Citire și scriere ZIP fișier cu fișier, fără arhiva întreagă în memorie.
 *
 * JSZip ține tot conținutul plus un string base64 al arhivei: la ~300 MB vârful trecea de
 * 1 GB pe iPhone, iar pe Android limita de memorie a unei aplicații e mult mai mică. Aici
 * vârful e cel mai mare fișier din arhivă.
 *
 * Scrierea e fără compresie (pozele și PDF-urile sunt deja comprimate). Citirea acceptă
 * și intrări DEFLATE, deci merg și arhivele făcute de JSZip sau refăcute de utilizator.
 */
import { bytesToUtf8, utf8ToBytes } from './utf8';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const pako = require('pako') as {
  Inflate: new (options: { raw: boolean; chunkSize?: number }) => {
    push(data: Uint8Array, last: boolean): boolean;
    onData: (chunk: Uint8Array) => void;
    err: number;
  };
};

export interface ByteSink {
  write(bytes: Uint8Array): void;
}

export interface ByteSource {
  size: number;
  read(offset: number, length: number): Uint8Array;
}

/** Limite de citire: un ZIP primit de la altcineva nu poate umple memoria sau discul. */
export interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 50_000,
  maxEntryBytes: 200 * 1024 * 1024,
  maxTotalBytes: 3.5 * 1024 * 1024 * 1024,
};

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const EOCD_LEN = 22;
/** Fără ZIP64: dimensiunile și offset-urile sunt pe 32 de biți, numărul de intrări pe 16. */
const MAX_U32 = 0xffffffff;
const MAX_U16 = 0xffff;
const UTF8_FLAG = 0x0800;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

interface WrittenEntry {
  name: Uint8Array;
  crc: number;
  size: number;
  offset: number;
}

export class ZipWriter {
  private entries: WrittenEntry[] = [];
  private names = new Set<string>();
  private offset = 0;
  private readonly stamp = dosDateTime(new Date());

  constructor(private readonly sink: ByteSink) {}

  private emit(bytes: Uint8Array): void {
    this.sink.write(bytes);
    this.offset += bytes.length;
  }

  /** @throws la nume duplicat sau când arhiva depășește limita formatului (4 GB). */
  add(name: string, data: Uint8Array): void {
    if (this.names.has(name)) throw new Error(`Intrare duplicată în arhivă: ${name}`);
    if (this.offset + data.length > MAX_U32 || this.entries.length >= MAX_U16) {
      throw new Error('Arhiva depășește limita de 4 GB a formatului ZIP.');
    }
    this.names.add(name);
    const entry: WrittenEntry = {
      name: utf8ToBytes(name),
      crc: crc32(data),
      size: data.length,
      offset: this.offset,
    };
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, LOCAL_SIG, true);
    this.commonFields(head, 4, entry);
    this.emit(new Uint8Array(head.buffer));
    this.emit(entry.name);
    this.emit(data);
    this.entries.push(entry);
  }

  /** Câmpurile comune antetului local și celui central, de la „version needed". */
  private commonFields(v: DataView, at: number, e: WrittenEntry): void {
    v.setUint16(at, 20, true);
    v.setUint16(at + 2, UTF8_FLAG, true);
    v.setUint16(at + 4, 0, true); // STORE
    v.setUint16(at + 6, this.stamp.time, true);
    v.setUint16(at + 8, this.stamp.date, true);
    v.setUint32(at + 10, e.crc, true);
    v.setUint32(at + 14, e.size, true);
    v.setUint32(at + 18, e.size, true);
    v.setUint16(at + 22, e.name.length, true);
    v.setUint16(at + 24, 0, true);
  }

  finish(): void {
    const start = this.offset;
    for (const e of this.entries) {
      const v = new DataView(new ArrayBuffer(46));
      v.setUint32(0, CENTRAL_SIG, true);
      v.setUint16(4, 20, true);
      this.commonFields(v, 6, e);
      v.setUint32(42, e.offset, true);
      this.emit(new Uint8Array(v.buffer));
      this.emit(e.name);
    }
    const size = this.offset - start;
    if (this.offset > MAX_U32) {
      throw new Error('Arhiva depășește limita de 4 GB a formatului ZIP.');
    }
    const end = new DataView(new ArrayBuffer(EOCD_LEN));
    end.setUint32(0, EOCD_SIG, true);
    end.setUint16(8, this.entries.length, true);
    end.setUint16(10, this.entries.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, start, true);
    this.emit(new Uint8Array(end.buffer));
  }
}

export interface ZipEntry {
  name: string;
  size: number;
  isDirectory: boolean;
}

interface IndexedEntry extends ZipEntry {
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  offset: number;
}

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

const INVALID = 'Fișierul ZIP este invalid sau corupt.';

export class ZipReader {
  private index = new Map<string, IndexedEntry>();

  /** @throws când fișierul nu e un ZIP valid sau depășește limitele. */
  constructor(
    private readonly source: ByteSource,
    private readonly limits: ZipLimits = DEFAULT_ZIP_LIMITS
  ) {
    const { count, offset, size } = this.findEnd();
    if (count > limits.maxEntries) throw new Error('Arhiva are prea multe fișiere.');
    const dir = source.read(offset, size);
    if (dir.length !== size) throw new Error(INVALID);
    const v = view(dir);
    let at = 0;
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (at + 46 > size || v.getUint32(at, true) !== CENTRAL_SIG) throw new Error(INVALID);
      const nameLen = v.getUint16(at + 28, true);
      const next = at + 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
      if (next > size) throw new Error(INVALID);
      const name = bytesToUtf8(dir.subarray(at + 46, at + 46 + nameLen));
      const entry: IndexedEntry = {
        name,
        flags: v.getUint16(at + 8, true),
        method: v.getUint16(at + 10, true),
        crc: v.getUint32(at + 16, true),
        compressedSize: v.getUint32(at + 20, true),
        size: v.getUint32(at + 24, true),
        offset: v.getUint32(at + 42, true),
        isDirectory: name.endsWith('/'),
      };
      total += entry.size;
      if (total > limits.maxTotalBytes) throw new Error('Arhiva este prea mare.');
      this.index.set(name, entry);
      at = next;
    }
  }

  private findEnd(): { count: number; offset: number; size: number } {
    const tailLen = Math.min(this.source.size, EOCD_LEN + MAX_U16);
    const tail = this.source.read(this.source.size - tailLen, tailLen);
    const v = view(tail);
    for (let i = tail.length - EOCD_LEN; i >= 0; i--) {
      if (v.getUint32(i, true) !== EOCD_SIG) continue;
      const count = v.getUint16(i + 10, true);
      const size = v.getUint32(i + 12, true);
      const offset = v.getUint32(i + 16, true);
      if (offset === MAX_U32 || count === MAX_U16) {
        throw new Error('Arhivele ZIP mai mari de 4 GB nu sunt acceptate.');
      }
      if (offset + size > this.source.size) throw new Error(INVALID);
      return { count, offset, size };
    }
    throw new Error(INVALID);
  }

  entries(): ZipEntry[] {
    return [...this.index.values()];
  }

  has(name: string): boolean {
    return this.index.has(name);
  }

  /** @throws când intrarea lipsește, e criptată, coruptă sau prea mare. */
  read(name: string): Uint8Array {
    const e = this.index.get(name);
    if (!e) throw new Error(`Lipsește din arhivă: ${name}`);
    if (e.flags & 1) throw new Error('Arhivele ZIP protejate cu parolă nu sunt acceptate.');
    if (e.size > this.limits.maxEntryBytes || e.compressedSize > this.limits.maxEntryBytes) {
      throw new Error(`Fișier prea mare în arhivă: ${name}`);
    }
    const head = this.source.read(e.offset, 30);
    if (head.length !== 30 || view(head).getUint32(0, true) !== LOCAL_SIG) throw new Error(INVALID);
    const dataAt = e.offset + 30 + view(head).getUint16(26, true) + view(head).getUint16(28, true);
    const raw = this.source.read(dataAt, e.compressedSize);
    if (raw.length !== e.compressedSize) throw new Error(INVALID);
    const data = e.method === 0 ? raw : e.method === 8 ? inflate(raw, e.size) : null;
    if (!data) throw new Error(`Compresie neacceptată în arhivă: ${name}`);
    if (data.length !== e.size || crc32(data) !== e.crc) throw new Error(INVALID);
    return data;
  }

  readText(name: string): string {
    return bytesToUtf8(this.read(name));
  }
}

/** Decomprimă cel mult `size` octeți: o intrare care declară mai puțin decât conține e respinsă. */
function inflate(raw: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = 0;
  const stream = new pako.Inflate({ raw: true });
  stream.onData = chunk => {
    if (at + chunk.length > size) throw new Error(INVALID);
    out.set(chunk, at);
    at += chunk.length;
  };
  stream.push(raw, true);
  if (stream.err || at !== size) throw new Error(INVALID);
  return out;
}
