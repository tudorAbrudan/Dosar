/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Backup-ul ZIP manual, prin fișiere reale (în memorie): export → import, plus ce nu are
 * voie să facă un ZIP străin. E și drumul de pe iPhone pe Android, deci trebuie să fie
 * complet pe un telefon gol.
 */
import JSZip from 'jszip';
import type { TestDb } from '../helpers/testDb';
import { resetSchema } from '../helpers/shareFixtures';

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => require('../helpers/testDb').createTestDbInstance(),
}));
jest.mock('expo-file-system/legacy', () => require('../helpers/memoryFs').legacyFs);
jest.mock('expo-file-system', () => require('../helpers/memoryFs').modernFs);
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

let db: typeof import('@/services/db').db;
let testDb: TestDb;
let backup: typeof import('@/services/backup');
let entities: typeof import('@/services/entities');
let documents: typeof import('@/services/documents');
let picker: { getDocumentAsync: jest.Mock };
let fs: typeof import('../helpers/memoryFs');

const TS = '2026-01-01T00:00:00Z';

beforeAll(() => {
  jest.resetModules();
  jest.isolateModules(() => {
    fs = require('../helpers/memoryFs');
    db = require('@/services/db').db;
    testDb = db as unknown as TestDb;
    backup = require('@/services/backup');
    entities = require('@/services/entities');
    documents = require('@/services/documents');
    picker = require('expo-document-picker');
  });
});

beforeEach(() => {
  resetSchema(testDb);
  fs.memoryFiles.clear();
});

const put = (rel: string, text: string) =>
  fs.memoryFiles.set(`${fs.DOCS}${rel}`, new Uint8Array(Buffer.from(text)));
const read = (rel: string) => {
  const f = fs.memoryFiles.get(`${fs.DOCS}${rel}`);
  return f ? Buffer.from(f).toString() : undefined;
};
const exportedZip = () => [...fs.memoryFiles.keys()].find(k => k.includes('acte_backup_'))!;
const pick = (uri: string) =>
  picker.getDocumentAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri, name: 'b.zip', mimeType: 'application/zip' }],
  });
async function pickZip(files: Record<string, string>): Promise<void> {
  const zip = new JSZip();
  for (const [name, data] of Object.entries(files)) zip.file(name, data);
  const uri = `${fs.CACHE}in.zip`;
  fs.memoryFiles.set(uri, await zip.generateAsync({ type: 'uint8array' }));
  pick(uri);
}

describe('export → import pe un telefon gol', () => {
  it('aduce entitățile, documentele, paginile și fișierele', async () => {
    put('documents/fata.jpg', 'FATA');
    put('documents/verso.pdf', '%PDF-verso');
    const ana = await entities.createPerson('Ana Știrbei');
    const doc = await documents.createDocument({
      type: 'buletin',
      person_id: ana.id,
      file_path: 'documents/fata.jpg',
      private_notes: 'secret',
    });
    await documents.addDocumentPage(doc.id, 'documents/verso.pdf');
    await backup.exportBackup();
    const zip = fs.memoryFiles.get(exportedZip())!;

    resetSchema(testDb);
    fs.memoryFiles.clear();
    fs.memoryFiles.set(`${fs.CACHE}in.zip`, zip);
    pick(`${fs.CACHE}in.zip`);
    const result = await backup.importBackup();

    expect(result.errors).toEqual([]);
    const restored = await documents.getDocumentById(doc.id);
    expect(restored).toMatchObject({ person_id: ana.id, private_notes: 'secret' });
    expect(restored?.pages?.map(p => p.file_path)).toEqual(['documents/verso.pdf']);
    expect(read('documents/fata.jpg')).toBe('FATA');
    expect(read('documents/verso.pdf')).toBe('%PDF-verso');
  });

  it('două mașini cu același nume își păstrează fiecare poza', async () => {
    for (const id of ['v1', 'v2']) {
      put(`vehicles/${id}.jpg`, `POZA ${id}`);
      await db.runAsync(
        "INSERT INTO vehicles (id, name, photo_uri, created_at) VALUES (?, 'Dacia', ?, ?)",
        [id, `vehicles/${id}.jpg`, TS]
      );
    }
    await backup.exportBackup();
    const zip = fs.memoryFiles.get(exportedZip())!;
    resetSchema(testDb);
    fs.memoryFiles.clear();
    fs.memoryFiles.set(`${fs.CACHE}in.zip`, zip);
    pick(`${fs.CACHE}in.zip`);
    await backup.importBackup();
    expect(read('vehicles/v1.jpg')).toBe('POZA v1');
    expect(read('vehicles/v2.jpg')).toBe('POZA v2');
  });
});

describe('import peste date existente', () => {
  const ion = (extra: Record<string, unknown> = {}) => ({
    persons: [{ id: 'p-ion', name: 'Ion', created_at: TS }],
    documents: [{ id: 'd-ion', type: 'buletin', person_id: 'p-ion', created_at: TS, ...extra }],
    documentPages: [
      { id: 'pg', document_id: 'd-ion', page_order: 0, file_path: 'documents/ion-verso.jpg' },
    ],
    documentEntities: [
      { id: 'l2', document_id: 'd-ion', entity_type: 'person', entity_id: 'p-ion' },
    ],
  });

  async function anaHasIdCard(): Promise<string> {
    put('documents/ana.jpg', 'ANA');
    const ana = await entities.createPerson('Ana');
    const doc = await documents.createDocument({
      type: 'buletin',
      person_id: ana.id,
      file_path: 'documents/ana.jpg',
    });
    return doc.id;
  }

  it.each([
    ['cu fișier și hash diferit', { file_path: 'documents/ion.jpg', file_hash: 'alt-hash' }],
    ['cu fișier, fără hash', { file_path: 'documents/ion.jpg' }],
    ['fără fișier', {}],
  ])('buletinul lui Ion nu se amestecă cu al Anei (%s)', async (_n, extra) => {
    const anaDoc = await anaHasIdCard();
    const result = await backup.applyManifest(ion(extra));
    expect(result.skipped).toBe(0);
    const linked = (await documents.getDocumentById(anaDoc))!;
    expect(linked.pages ?? []).toEqual([]);
    const links = testDb._raw
      .prepare('SELECT entity_id FROM document_entities WHERE document_id = ?')
      .all(anaDoc);
    expect(links).toEqual([{ entity_id: linked.person_id }]);
    expect(await documents.getDocumentById('d-ion')).toMatchObject({ person_id: 'p-ion' });
  });

  it('același document sub alt ID (backup vechi) nu se dublează', async () => {
    const anaDoc = (await documents.getDocumentById(await anaHasIdCard()))!;
    const result = await backup.applyManifest({
      persons: [{ id: 'p-vechi', name: 'Ana', created_at: TS }],
      documents: [
        {
          id: 'd-vechi',
          type: 'buletin',
          person_id: 'p-vechi',
          file_path: 'documents/ana.jpg',
          file_hash: anaDoc.file_hash,
          created_at: TS,
        },
      ],
    });
    expect(result).toMatchObject({ imported: 0, skipped: 2 });
  });

  it('fișierul de pe telefon nu e suprascris de versiunea din backup', async () => {
    put('documents/a.jpg', 'ROTIT DUPĂ BACKUP');
    await pickZip({
      'backup.json': JSON.stringify({ version: 16, fileMap: { 'documents/a.jpg': 'X/a.jpg' } }),
      'files/X/a.jpg': 'VECHI',
    });
    await backup.importBackup();
    expect(read('documents/a.jpg')).toBe('ROTIT DUPĂ BACKUP');
  });
});

describe('un ZIP străin', () => {
  it('nu poate scrie în afara documentelor', async () => {
    await pickZip({
      'backup.json': JSON.stringify({
        version: 16,
        fileMap: { 'SQLite/documente.db': 'a.jpg', '../Library/x.plist': 'b.jpg' },
      }),
      'files/a.jpg': 'A',
      'files/b.jpg': 'B',
    });
    const result = await backup.importBackup();
    expect([...fs.memoryFiles.keys()]).toEqual([`${fs.CACHE}in.zip`]);
    expect(result.errors).toHaveLength(2);
  });

  it('nu poate lega un document de baza de date (s-ar șterge odată cu el)', async () => {
    await backup.applyManifest({
      documents: [{ id: 'd1', type: 'altul', file_path: 'SQLite/documente.db', created_at: TS }],
    });
    expect((await documents.getDocumentById('d1'))?.file_path).toBeUndefined();
  });

  it('fără backup.json e refuzat cu un mesaj clar', async () => {
    await pickZip({ 'poza.jpg': 'x' });
    await expect(backup.importBackup()).rejects.toThrow('backup.json lipsă');
  });
});
