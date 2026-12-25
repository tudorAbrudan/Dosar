/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Partajarea unei mașini între două telefoane, cap-coadă (server CloudKit în memorie).
 * Fiecare test e o pierdere de date găsită la review-ul din 2026-12-25: un document al
 * proprietarului dispărea sau i se goleau câmpuri fiindcă celălalt telefon a făcut ceva
 * obișnuit.
 */
import { FakeZone } from '../helpers/fakeCloudKit';
import { shareSeed } from '../helpers/shareFixtures';
import type { TestDb } from '../helpers/testDb';

/** Modulul nativ se încarcă la primul apel, deci se alege la fiecare apel telefonul activ. */
const mockCurrent: { native: unknown } = { native: null };
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => require('../helpers/testDb').createTestDbInstance(),
}));
jest.mock('expo-file-system/legacy', () => require('../helpers/memoryFs').legacyFs);
jest.mock('expo-file-system', () => require('../helpers/memoryFs').modernFs);
jest.mock('expo-crypto', () => require('../helpers/memoryMocks').nodeExpoCrypto());
jest.mock(
  '@/modules/expo-cloudkit-share/src',
  () =>
    new Proxy({}, { get: (_, key) => (mockCurrent.native as Record<PropertyKey, unknown>)[key] })
);

const ZONE = 'entity_vehicle_v1';
const NOW = '2026-01-01T00:00:00Z';
const jpg = (s: string) =>
  new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(s)]));

/** Un telefon = propriul set de module (bază, fișiere), legat la aceeași zonă. */
function createPhone(role: 'owner' | 'participant', zone: FakeZone) {
  let phone!: ReturnType<typeof build>;
  function build() {
    const fs = require('../helpers/memoryFs') as typeof import('../helpers/memoryFs');
    fs.memoryFiles.clear();
    const native = zone.nativeFor(role, fs.memoryFiles);
    const active = <T>(run: () => Promise<T>): Promise<T> => {
      mockCurrent.native = native;
      return run();
    };
    const testDb = require('@/services/db').db as TestDb;
    const seed = shareSeed(testDb);
    seed.insertVehicle('v1');
    seed.insertShare({
      zoneName: ZONE,
      entityId: 'v1',
      role,
      ownerName: role === 'participant' ? 'owner' : undefined,
      permission: 'readwrite',
    });
    seed.insertCloudRecord(ZONE, 'v1', 'vehicle');
    const documents = require('@/services/documents') as typeof import('@/services/documents');
    const cloudShare = require('@/services/cloudShare') as typeof import('@/services/cloudShare');
    return {
      native,
      seed,
      documents,
      put: (rel: string, s: string) => fs.memoryFiles.set(`${fs.DOCS}${rel}`, jpg(s)),
      read: (rel?: string) => {
        const f = rel ? fs.memoryFiles.get(`${fs.DOCS}${rel}`) : undefined;
        return f ? Buffer.from(f.slice(4)).toString() : undefined;
      },
      /** Trimite schimbarea (în aplicație pleacă singură, printr-un import dinamic). */
      push: (id: string) => active(() => cloudShare.pushLocalChange('documents', id, 'upsert')),
      sync: () => active(() => cloudShare.syncSharedEntities()),
      doc: (id: string) => documents.getDocumentById(id),
    };
  }
  jest.isolateModules(() => {
    phone = build();
  });
  return phone;
}

let zone: FakeZone;
let ana: ReturnType<typeof createPhone>; // proprietara
let dan: ReturnType<typeof createPhone>; // participant, „Poate edita"
let docId: string;

beforeEach(async () => {
  jest.resetModules();
  zone = new FakeZone(ZONE);
  ana = createPhone('owner', zone);
  dan = createPhone('participant', zone);

  ana.put('documents/fata.jpg', 'fata');
  ana.put('documents/verso.jpg', 'verso');
  const doc = await ana.documents.createDocument({
    type: 'rca',
    vehicle_id: 'v1',
    note: 'plătită',
    file_path: 'documents/fata.jpg',
  });
  docId = doc.id;
  await ana.documents.addDocumentPage(docId, 'documents/verso.jpg');
  await ana.push(docId);
  await dan.sync();
  expect((await dan.doc(docId))?.note).toBe('plătită');
});

function addDossier(phone: typeof ana): void {
  phone.seed.insertPerson('p1');
  phone.seed.run(
    `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
     VALUES ('mr', 'p1', 'Ana', 'k', ?, ?)`,
    NOW,
    NOW
  );
}

describe('documentul trecut la dosarul medical', () => {
  it('de proprietară: rămâne la ea cu tot cu fișiere și dispare la celălalt', async () => {
    addDossier(ana);
    await ana.documents.addEntityLinkToDocument(docId, {
      entityType: 'medical_record',
      entityId: 'mr',
    });
    await ana.push(docId);
    await ana.sync();
    await ana.sync();
    expect(ana.read((await ana.doc(docId))?.file_path)).toBe('fata');

    await dan.sync();
    expect(await dan.doc(docId)).toBeNull();
  });

  it('de participant: proprietara își păstrează originalul', async () => {
    addDossier(dan);
    await dan.documents.addEntityLinkToDocument(docId, {
      entityType: 'medical_record',
      entityId: 'mr',
    });
    await dan.push(docId);
    await ana.sync();
    expect(ana.read((await ana.doc(docId))?.file_path)).toBe('fata');
    expect(await dan.doc(docId)).not.toBeNull();
  });

  it('un tip medical ales local nu e schimbat înapoi de o editare a celuilalt', async () => {
    await dan.documents.updateDocument(docId, { type: 'analize_medicale' });
    await ana.documents.updateDocument(docId, { type: 'rca', note: 'altceva' });
    await ana.push(docId);
    await dan.sync();
    expect((await dan.doc(docId))?.type).toBe('analize_medicale');
  });
});

describe('editări făcute pe un telefon rămas în urmă', () => {
  it('nu golesc și nu dau înapoi ce a completat celălalt între timp', async () => {
    await ana.documents.updateDocument(docId, {
      type: 'rca',
      expiry_date: '2027-05-05',
      metadata: { policy_number: 'RO1' },
    });
    await ana.push(docId);
    // Dan n-a sincronizat: pe telefonul lui data lipsește.
    await dan.documents.updateDocument(docId, { type: 'rca', note: 'nota lui Dan' });
    await dan.push(docId);
    await ana.sync();
    await dan.sync();
    for (const phone of [ana, dan]) {
      expect(await phone.doc(docId)).toMatchObject({
        note: 'nota lui Dan',
        expiry_date: '2027-05-05',
        metadata: { policy_number: 'RO1' },
      });
    }

    await ana.documents.updateDocument(docId, { type: 'rca', expiry_date: '2028-05-05' });
    await ana.push(docId);
    await dan.documents.updateDocument(docId, { type: 'rca', note: 'altă notă' });
    await dan.push(docId);
    await ana.sync();
    expect(await ana.doc(docId)).toMatchObject({ note: 'altă notă', expiry_date: '2028-05-05' });
  });

  it('o notă ștearsă intenționat se șterge și la celălalt', async () => {
    await dan.documents.updateDocument(docId, { type: 'rca', note: undefined });
    await dan.push(docId);
    await ana.sync();
    expect((await ana.doc(docId))?.note).toBeUndefined();
  });

  it('o editare încă netrimisă nu e suprascrisă la primire', async () => {
    dan.native.pushRecords.mockRejectedValueOnce(new Error('offline'));
    await dan.documents.updateDocument(docId, { type: 'rca', note: 'scrisă offline' });
    await dan.push(docId);
    await ana.documents.updateDocument(docId, { type: 'rca', expiry_date: '2027-05-05' });
    await ana.push(docId);
    dan.native.pushRecords.mockRejectedValueOnce(new Error('offline'));
    await dan.sync();
    expect(await dan.doc(docId)).toMatchObject({
      note: 'scrisă offline',
      expiry_date: '2027-05-05',
    });
  });

  it('un document șters între timp de proprietară nu e recreat pe jumătate', async () => {
    zone.nativeFor('owner', new Map()).pushRecords({
      records: [],
      deletions: [...zone.records.keys()].filter(n => n.startsWith(docId)),
    });
    await dan.documents.updateDocument(docId, { type: 'rca', note: 'x' });
    await dan.push(docId);
    expect(zone.records.has(docId)).toBe(false);
    await dan.sync();
    expect(await dan.doc(docId)).toBeNull();
  });
});

describe('ștergerea făcută de celălalt', () => {
  it('un document legat și de altceva e doar dezlegat de mașină', async () => {
    ana.seed.insertPerson('p1');
    await ana.documents.addEntityLinkToDocument(docId, { entityType: 'person', entityId: 'p1' });
    zone.nativeFor('participant', new Map()).pushRecords({ records: [], deletions: [docId] });
    await ana.sync();
    const doc = await ana.doc(docId);
    expect(doc).toMatchObject({ person_id: 'p1' });
    expect(doc?.vehicle_id).toBeUndefined();
    expect(ana.read(doc?.file_path)).toBe('fata');
  });

  it('un document legat doar de mașină se șterge, cu fișiere cu tot', async () => {
    zone.nativeFor('participant', new Map()).pushRecords({ records: [], deletions: [docId] });
    await ana.sync();
    expect(await ana.doc(docId)).toBeNull();
    expect(ana.read('documents/fata.jpg')).toBeUndefined();
  });
});

describe('fișierele', () => {
  it('o editare a celuilalt nu dublează paginile și nu înlocuiește fișierele proprii', async () => {
    await dan.documents.updateDocument(docId, { type: 'rca', note: 'nota lui Dan' });
    await dan.push(docId);
    await ana.sync();
    const doc = await ana.doc(docId);
    expect(doc?.file_path).toBe('documents/fata.jpg');
    expect(doc?.pages?.map(p => p.file_path)).toEqual(['documents/verso.jpg']);
  });

  it('paginile dublate de o versiune veche dispar, iar una diferită rămâne', async () => {
    const [own] = (await ana.doc(docId))!.pages!;
    const addCopy = (body: string) => {
      ana.put(`shared/${ZONE}/copie.jpg`, body);
      ana.seed.run(
        `INSERT INTO document_pages (id, document_id, page_order, file_path, created_at)
         VALUES (?, ?, 1, ?, ?)`,
        `${docId}__p__${own.id}`,
        docId,
        `shared/${ZONE}/copie.jpg`,
        NOW
      );
    };
    addCopy('verso');
    await ana.sync();
    expect((await ana.doc(docId))?.pages).toHaveLength(1);

    addCopy('verso, scanat din nou');
    await ana.sync();
    expect((await ana.doc(docId))?.pages).toHaveLength(2);
    await ana.push(docId); // fără „același record de două ori"
    expect(ana.native.pushRecords.mock.results.at(-1)?.type).toBe('return');
  });

  it('poza principală înlocuită ajunge la celălalt', async () => {
    ana.put('documents/noua.jpg', 'polita noua');
    await ana.documents.updateDocument(docId, { type: 'rca', file_path: 'documents/noua.jpg' });
    await ana.push(docId);
    await dan.sync();
    expect(dan.read((await dan.doc(docId))?.file_path)).toBe('polita noua');
  });

  it('după reordonare, celălalt are aceleași pagini în aceeași ordine', async () => {
    await ana.documents.reorderAllDocumentFiles(docId, [
      'documents/verso.jpg',
      'documents/fata.jpg',
    ]);
    await ana.push(docId);
    await dan.sync();
    const doc = await dan.doc(docId);
    expect(dan.read(doc?.file_path)).toBe('verso');
    expect(doc?.pages?.map(p => dan.read(p.file_path))).toEqual(['fata']);
  });

  it('un telefon la care poza n-a ajuns nu o șterge de pe server', async () => {
    dan.seed.run('UPDATE documents SET file_path = NULL, file_hash = NULL WHERE id = ?', docId);
    dan.seed.run('UPDATE cloud_records SET file_hash = NULL WHERE record_name = ?', docId);
    await dan.documents.updateDocument(docId, { type: 'rca', note: 'nota lui Dan' });
    await dan.push(docId);
    await ana.sync();
    expect(ana.read((await ana.doc(docId))?.file_path)).toBe('fata');
  });
});
