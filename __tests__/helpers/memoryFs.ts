/**
 * Sistem de fișiere în memorie, comun pentru `expo-file-system/legacy` și API-ul nou
 * (`File`, `FileHandle`). Pentru testele care scriu un ZIP și îl citesc înapoi.
 *
 *   jest.mock('expo-file-system/legacy', () => require('../helpers/memoryFs').legacyFs);
 *   jest.mock('expo-file-system', () => require('../helpers/memoryFs').modernFs);
 */
const files = new Map<string, Uint8Array>();

export const memoryFiles = files;
export const DOCS = 'file:///test/Documents/';
export const CACHE = 'file:///test/Cache/';

const get = (uri: string): Uint8Array => {
  const f = files.get(uri);
  if (!f) throw new Error(`ENOENT ${uri}`);
  return f;
};

const isDir = (uri: string) => {
  const dir = uri.endsWith('/') ? uri : `${uri}/`;
  return [...files.keys()].some(k => k.startsWith(dir));
};

export const legacyFs = {
  documentDirectory: DOCS,
  cacheDirectory: CACHE,
  EncodingType: { Base64: 'base64', UTF8: 'utf8' },
  readAsStringAsync: jest.fn(
    async (
      uri: string,
      o: { encoding?: 'base64' | 'utf8'; position?: number; length?: number } = {}
    ) => {
      let data = get(uri);
      if (o.position != null && o.length != null) {
        data = data.slice(o.position, o.position + o.length);
      }
      return Buffer.from(data).toString(o.encoding === 'base64' ? 'base64' : 'utf8');
    }
  ),
  writeAsStringAsync: jest.fn(
    async (uri: string, data: string, o: { encoding?: 'base64' | 'utf8' } = {}) => {
      files.set(
        uri,
        new Uint8Array(Buffer.from(data, o.encoding === 'base64' ? 'base64' : 'utf8'))
      );
    }
  ),
  getInfoAsync: jest.fn(async (uri: string) =>
    files.has(uri)
      ? { exists: true, isDirectory: false, size: get(uri).length }
      : { exists: isDir(uri), isDirectory: isDir(uri) }
  ),
  copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    files.set(to, get(from));
  }),
  moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    files.set(to, get(from));
    files.delete(from);
  }),
  deleteAsync: jest.fn(async (uri: string) => {
    for (const k of [...files.keys()]) if (k === uri || k.startsWith(`${uri}/`)) files.delete(k);
  }),
  makeDirectoryAsync: jest.fn(async () => undefined),
  readDirectoryAsync: jest.fn(async (uri: string) => {
    const dir = uri.endsWith('/') ? uri : `${uri}/`;
    return [
      ...new Set(
        [...files.keys()].filter(k => k.startsWith(dir)).map(k => k.slice(dir.length).split('/')[0])
      ),
    ];
  }),
};

class MemoryHandle {
  offset = 0;
  constructor(private readonly uri: string) {}
  get size() {
    return get(this.uri).length;
  }
  readBytes(length: number) {
    const out = get(this.uri).slice(this.offset, this.offset + length);
    this.offset += out.length;
    return out;
  }
  writeBytes(bytes: Uint8Array) {
    const old = get(this.uri);
    const next = new Uint8Array(Math.max(old.length, this.offset + bytes.length));
    next.set(old);
    next.set(bytes, this.offset);
    files.set(this.uri, next);
    this.offset += bytes.length;
  }
  close() {}
}

class MemoryFile {
  constructor(public uri: string) {}
  get exists() {
    return files.has(this.uri);
  }
  get size() {
    return this.exists ? get(this.uri).length : 0;
  }
  create() {
    files.set(this.uri, new Uint8Array(0));
  }
  write(bytes: Uint8Array) {
    files.set(this.uri, bytes.slice());
  }
  async bytes() {
    return get(this.uri).slice();
  }
  delete() {
    files.delete(this.uri);
  }
  move(to: MemoryFile) {
    if (to.exists) throw new Error(`există deja: ${to.uri}`);
    files.set(to.uri, get(this.uri));
    files.delete(this.uri);
    this.uri = to.uri;
  }
  open() {
    get(this.uri);
    return new MemoryHandle(this.uri);
  }
}

export const modernFs = { File: MemoryFile };
