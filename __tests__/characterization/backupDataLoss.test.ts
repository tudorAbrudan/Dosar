/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Pierderi de date la backup iCloud, import ZIP și restaurare, găsite la review-ul din
 * 2026-12-25. Rulează fluxul real, cu iCloud și fișierele în memorie.
 */
import type { TestDb } from '../helpers/testDb';
import { resetSchema } from '../helpers/shareFixtures';

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => require('../helpers/testDb').createTestDbInstance(),
}));
jest.mock('expo-file-system/legacy', () => require('../helpers/memoryFs').legacyFs);
jest.mock('expo-file-system', () => require('../helpers/memoryFs').modernFs);
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-crypto', () => require('../helpers/memoryMocks').nodeExpoCrypto());
jest.mock('expo-secure-store', () => require('../helpers/memoryMocks').memorySecureStore());
jest.mock('@react-native-async-storage/async-storage', () =>
  require('../helpers/memoryMocks').memoryAsyncStorage()
);
jest.mock('@/services/cloudStorage', () => require('../helpers/memoryMocks').memoryCloudStorage());

const NOW = '2026-01-01T00:00:00Z';
const MANIFEST = 'Dosar/manifest.json';
const META = 'Dosar/manifest.meta.json';

let testDb: TestDb;
let fs: typeof import('../helpers/memoryFs');
let cloudSync: typeof import('@/services/cloudSync');
let settings: typeof import('@/services/settings');
let crypto: typeof import('@/services/cloudCrypto');
let entities: typeof import('@/services/entities');
let documents: typeof import('@/services/documents');
let medical: typeof import('@/services/medicalRecord');
let observations: typeof import('@/services/medicalObservations');
let backup: typeof import('@/services/backup');
let describeRestore: typeof import('@/services/cloud/restoreMessage').describeIncompleteRestore;
let picker: { getDocumentAsync: jest.Mock };
let cloud: {
  __files: Map<string, string>;
  readFile: jest.Mock;
  writeFile: jest.Mock;
  exists: jest.Mock;
  rootFolderId: jest.Mock;
};

beforeAll(() => {
  jest.resetModules();
  jest.isolateModules(() => {
    fs = require('../helpers/memoryFs');
    testDb = require('@/services/db').db;
    cloudSync = require('@/services/cloudSync');
    settings = require('@/services/settings');
    crypto = require('@/services/cloudCrypto');
    entities = require('@/services/entities');
    documents = require('@/services/documents');
    medical = require('@/services/medicalRecord');
    observations = require('@/services/medicalObservations');
    backup = require('@/services/backup');
    describeRestore = require('@/services/cloud/restoreMessage').describeIncompleteRestore;
    picker = require('expo-document-picker');
    cloud = require('@/services/cloudStorage');
  });
});

function newPhone(device: string): void {
  resetSchema(testDb);
  testDb._raw.prepare('INSERT INTO cloud_state (id, device_id) VALUES (1, ?)').run(device);
  fs.memoryFiles.clear();
  crypto.setSessionKey(null);
}

beforeEach(async () => {
  newPhone('A');
  cloud.__files.clear();
  await settings.setCloudBackupEnabled(true);
  await settings.setCloudEncryptionEnabled(false);
});

const jpg = (s: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(s)]);
const put = (rel: string, s: string) =>
  fs.memoryFiles.set(`${fs.DOCS}${rel}`, new Uint8Array(jpg(s)));
const read = (rel: string) => {
  const f = fs.memoryFiles.get(`${fs.DOCS}${rel}`);
  return f ? Buffer.from(f.slice(4)).toString() : undefined;
};
const rows = <T>(sql: string) => testDb._raw.prepare(sql).all() as T[];
const cloudFile = (end: string) => [...cloud.__files.keys()].find(k => k.endsWith(end));
const flush = () => new Promise(r => setTimeout(r, 20));

async function sync(): Promise<void> {
  await flush(); // încărcările pornite fără await de servicii
  await cloudSync.processQueue();
  await cloudSync.uploadManifestIfChanged();
}
async function snapshot(): Promise<void> {
  testDb._raw.exec('UPDATE cloud_state SET last_snapshot_at = 1');
  await cloudSync.maybeSnapshot('daily', 4);
}
async function exportZip(): Promise<Uint8Array> {
  await backup.exportBackup();
  const uri = [...fs.memoryFiles.keys()].find(k => k.includes('acte_backup_'))!;
  const zip = fs.memoryFiles.get(uri)!;
  fs.memoryFiles.delete(uri);
  return zip;
}
function importZip(zip: Uint8Array) {
  const uri = `${fs.CACHE}in.zip`;
  fs.memoryFiles.set(uri, zip);
  picker.getDocumentAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri, name: 'b.zip', mimeType: 'application/zip' }],
  });
  return backup.importBackup();
}
/** Ana, cu un buletin („a.jpg") și un pașaport („b.jpg"), urcate în iCloud. */
async function twoDocuments() {
  const p = await entities.createPerson('Ana');
  put('documents/a.jpg', 'AAAA');
  put('documents/b.jpg', 'BBBB');
  const a = await documents.createDocument({
    type: 'buletin',
    person_id: p.id,
    file_path: 'documents/a.jpg',
  });
  await documents.createDocument({
    type: 'pasaport',
    person_id: p.id,
    file_path: 'documents/b.jpg',
  });
  await sync();
  return { p, a };
}

describe('ștergerea amânată din iCloud', () => {
  it('nu ia poza nouă a mașinii, pusă la aceeași cale', async () => {
    const v = await entities.createVehicle('Dacia');
    for (const n of [1, 2]) {
      put(`vehicles/v-${n}.jpg`, `poza ${n}`);
      await entities.updateVehicle(v.id, 'Dacia', `vehicles/v-${n}.jpg`, null, 'diesel');
      await sync();
    }
    await snapshot();
    await snapshot();
    const remote = cloud.__files.get('Dosar/files/Vehicule/Dacia/photo.jpg')!;
    expect(Buffer.from(remote, 'base64').toString()).toContain('poza 2');
    expect(rows('SELECT * FROM cloud_pending_deletes')).toEqual([]);
  });

  it('nu ia un document șters și recuperat din ZIP', async () => {
    const { a } = await twoDocuments();
    const zip = await exportZip();
    await documents.deleteDocument(a.id);
    await importZip(zip);
    await sync();
    await snapshot();
    await snapshot();
    expect(cloudFile('a.jpg')).toBeDefined();
  });

  it('ia fișierul care chiar nu mai e folosit', async () => {
    const { a } = await twoDocuments();
    await documents.deleteDocument(a.id);
    await snapshot();
    await snapshot();
    expect(cloudFile('a.jpg')).toBeUndefined();
  });
});

describe('un document dublat de import', () => {
  it('se poate șterge fără să ia fișierele originalului', async () => {
    const { a } = await twoDocuments();
    put('documents/verso.jpg', 'VERSO');
    await documents.addDocumentPage(a.id, 'documents/verso.jpg');
    const zip = await exportZip();
    await documents.updateDocument(a.id, { type: 'buletin', expiry_date: '2031-05-05' });
    await importZip(zip);
    const copy = rows<{ id: string }>(
      "SELECT id FROM documents WHERE type = 'buletin' AND expiry_date IS NULL"
    )[0];
    await documents.deleteDocument(copy.id);
    expect([read('documents/a.jpg'), read('documents/verso.jpg')]).toEqual(['AAAA', 'VERSO']);
    await documents.deleteDocument(a.id);
    expect(read('documents/a.jpg')).toBeUndefined();
  });
});

describe('backup-ul bun nu e suprascris fără o copie', () => {
  const copies = () => [...cloud.__files.keys()].filter(k => k.includes('pre-shrink_'));

  it('când meta-ul există, dar nu poate fi citit', async () => {
    await twoDocuments();
    newPhone('B');
    const real = cloud.readFile.getMockImplementation()!;
    cloud.readFile.mockImplementation(async (path: string) => {
      if (path === META) throw new Error('nedescărcat');
      return real(path);
    });
    await cloudSync.uploadManifestIfChanged().catch(() => undefined);
    cloud.readFile.mockImplementation(real);
    expect(JSON.parse(cloud.__files.get(copies()[0])!).documents).toHaveLength(2);
  });

  it('când backup-ul are doar o mașină și câteva documente', async () => {
    const v = await entities.createVehicle('Dacia');
    await documents.createDocument({ type: 'altul', vehicle_id: v.id });
    await sync();
    newPhone('B');
    await cloudSync.uploadManifestIfChanged();
    expect(copies()).toHaveLength(1);
  });
});

describe('restaurarea spune ce a lipsit', () => {
  it('fișiere nedescărcate: numărate, apoi aduse singure la următoarea sincronizare', async () => {
    await twoDocuments();
    newPhone('B');
    const real = cloud.readFile.getMockImplementation()!;
    cloud.readFile.mockImplementation(async (path: string) => {
      if (path.endsWith('b.jpg')) throw new Error('offline');
      return real(path);
    });
    const result = await cloudSync.restoreFromCloud();
    expect(result).toMatchObject({ failedFiles: 1, missingFiles: 0, errors: [] });
    expect(describeRestore(result)).toContain('1 fișier nu s-a descărcat');

    await cloudSync.processQueue();
    cloud.readFile.mockImplementation(real);
    expect(read('documents/b.jpg')).toBeUndefined();
    await cloudSync.processQueue();
    expect(read('documents/b.jpg')).toBe('BBBB');
    expect(rows('SELECT * FROM pending_uploads WHERE uploaded_at IS NULL')).toEqual([]);
  });

  it('înregistrări respinse: raportate, iar backup-ul întreg rămâne ca o copie', async () => {
    await twoDocuments();
    const manifest = JSON.parse(cloud.__files.get(MANIFEST)!);
    manifest.documents[0].metadata = '{rupt';
    cloud.__files.set(MANIFEST, JSON.stringify(manifest));
    newPhone('B');
    const result = await cloudSync.restoreFromCloud();
    expect(result.errors).toHaveLength(1);
    await cloudSync.uploadManifestIfChanged();
    const copy = [...cloud.__files.keys()].find(k => k.includes('pre-shrink_'))!;
    expect(JSON.parse(cloud.__files.get(copy)!).documents).toHaveLength(2);
  });

  it('un fișier de pe telefon care lipsește din iCloud se urcă, nu e considerat salvat', async () => {
    await twoDocuments();
    cloud.__files.delete(cloudFile('b.jpg')!);
    await cloudSync.restoreFromCloud();
    await cloudSync.processQueue();
    expect(cloudFile('b.jpg')).toBeDefined();
  });

  it('nimic de spus când a venit totul', async () => {
    await twoDocuments();
    newPhone('B');
    expect(describeRestore(await cloudSync.restoreFromCloud())).toBeNull();
    expect(read('documents/a.jpg')).toBe('AAAA');
  });
});

describe('criptarea întreruptă la mijloc', () => {
  /** Doar primul fișier apucă să se re-urce, apoi aplicația e închisă. */
  async function interruptedSync(): Promise<void> {
    await cloudSync.markCloudBackupForReupload();
    const real = cloud.writeFile.getMockImplementation()!;
    let files = 0;
    cloud.writeFile.mockImplementation(async (path: string, data: string) => {
      if (path.includes('/files/') && files++ > 0) throw new Error('întrerupt');
      return real(path, data);
    });
    await cloudSync.processQueue();
    await cloudSync.uploadManifestIfChanged();
    cloud.writeFile.mockImplementation(real);
  }

  it('la pornire: pe alt telefon, parola deschide toate fișierele', async () => {
    await twoDocuments();
    crypto.setSessionKey(await crypto.setupPassword('parola123'));
    await settings.setCloudEncryptionEnabled(true);
    await interruptedSync();

    newPhone('B');
    await crypto.clearPassword();
    await settings.setCloudEncryptionEnabled(false);
    const key = await cloudSync.unlockCloudBackupKey('parola123');
    expect(await cloudSync.restoreFromCloud(undefined, key)).toMatchObject({ failedFiles: 0 });
    expect([read('documents/a.jpg'), read('documents/b.jpg')]).toEqual(['AAAA', 'BBBB']);
  });

  it('la oprire: manifestul rămâne criptat până se re-urcă toate fișierele', async () => {
    crypto.setSessionKey(await crypto.setupPassword('parola123'));
    await settings.setCloudEncryptionEnabled(true);
    await twoDocuments();
    await crypto.clearPassword();
    crypto.setSessionKey(null);
    await settings.setCloudEncryptionEnabled(false);
    await interruptedSync();
    expect(JSON.parse(cloud.__files.get(META)!).encrypted).toBe(true);

    await sync();
    expect(JSON.parse(cloud.__files.get(META)!).encrypted).toBe(false);
  });
});

describe('import ZIP peste datele de pe telefon', () => {
  async function dossier() {
    const p = await entities.createPerson('Ana');
    const r = await medical.createMedicalRecord({ person_id: p.id, name: 'Ana' });
    const o = await observations.insertObservation({
      medical_record_id: r.id,
      source_document_id: null,
      name: 'TSH',
      value: '25',
      unit: null,
      ref_min: null,
      ref_max: null,
      observed_at: null,
      category: 'tiroidiene',
      confidence: 0.6,
    });
    return { p, r, o };
  }

  it('nu golește profilul medical, corecțiile și nu readuce acordul AI retras', async () => {
    const { r, o } = await dossier();
    await medical.setAiConsent(r.id);
    await medical.updateMedicalRecord(r.id, { blood_group: 'A II' });
    const zip = await exportZip();
    await medical.revokeAiConsent(r.id);
    await medical.updateMedicalRecord(r.id, { allergies: 'penicilină', blood_group: undefined });
    testDb._raw.exec('UPDATE medical_record SET blood_group = NULL WHERE allergies IS NOT NULL');
    await observations.updateObservation(o.id, { value: '2.5', user_corrected: true });

    await importZip(zip);
    expect(await medical.getMedicalRecord(r.id)).toMatchObject({
      allergies: 'penicilină',
      blood_group: 'A II', // lipsea de pe telefon, deci vine din backup
      ai_consent_at: null,
    });
    expect(await observations.getObservation(o.id)).toMatchObject({
      value: '2.5',
      user_corrected: true,
    });
  });

  it('un dosar refăcut între timp primește valorile din cel vechi', async () => {
    const { p, r, o } = await dossier();
    const zip = await exportZip();
    await medical.deleteMedicalRecord(r.id);
    const again = await medical.createMedicalRecord({ person_id: p.id, name: 'Ana' });
    expect((await importZip(zip)).errors).toEqual([]);
    expect(await observations.getObservation(o.id)).toMatchObject({ medical_record_id: again.id });
  });

  it('un reminder amânat și pus în calendar rămâne așa', async () => {
    const p = await entities.createPerson('Ana');
    await documents.createDocument({
      type: 'pasaport',
      person_id: p.id,
      expiry_date: '2030-01-01',
    });
    const zip = await exportZip();
    testDb._raw.exec(`UPDATE reminders SET dismissed_at = '${NOW}', calendar_event_id = 'cal'`);
    await importZip(zip);
    expect(rows('SELECT dismissed_at, calendar_event_id FROM reminders')).toEqual([
      { dismissed_at: NOW, calendar_event_id: 'cal' },
    ]);
  });

  it('un fișier care n-a încăput se repară la al doilea import', async () => {
    await twoDocuments();
    const zip = await exportZip();
    newPhone('B');
    const proto = fs.modernFs.File.prototype;
    const realWrite = proto.write;
    // iOS scrie cât încape și aruncă; Android scrie cât încape, fără eroare.
    for (const throws of [true, false]) {
      proto.write = function (this: { uri: string }, bytes: Uint8Array) {
        realWrite.call(this, bytes.slice(0, 2));
        if (throws) throw new Error('No space left on device');
      };
      expect((await importZip(zip)).errors).not.toEqual([]);
      proto.write = realWrite;
      expect(read('documents/a.jpg')).toBeUndefined();
    }
    expect((await importZip(zip)).errors).toEqual([]);
    expect(read('documents/a.jpg')).toBe('AAAA');
    expect([...fs.memoryFiles.keys()].filter(k => k.endsWith('.part'))).toEqual([]);
  });

  it('un JSON vechi nu suprascrie un fișier de pe telefon', async () => {
    put('documents/a.jpg', 'rotită după backup');
    const uri = `${fs.CACHE}vechi.json`;
    fs.memoryFiles.set(
      uri,
      new Uint8Array(
        Buffer.from(
          JSON.stringify({
            version: 3,
            images: {
              'documents/a.jpg': jpg('veche').toString('base64'),
              'documents/c.jpg': jpg('lipsea').toString('base64'),
            },
          })
        )
      )
    );
    picker.getDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [{ uri, name: 'v.json' }],
    });
    await backup.importBackup();
    expect(read('documents/a.jpg')).toBe('rotită după backup');
    expect(read('documents/c.jpg')).toBe('lipsea');
  });
});

describe('Google Drive: alt cont sau folder șters', () => {
  afterEach(() => cloud.rootFolderId.mockResolvedValue(null));

  it('fișierele deja „urcate” pleacă din nou în folderul nou', async () => {
    cloud.rootFolderId.mockResolvedValue('folder-1');
    await twoDocuments();
    await sync();
    const files = () => [...cloud.__files.keys()].filter(k => k.endsWith('.jpg'));
    const uploaded = files();
    expect(uploaded).toHaveLength(2);

    // Același folder: nimic de refăcut.
    cloud.writeFile.mockClear();
    await sync();
    expect(cloud.writeFile).not.toHaveBeenCalled();

    // Contul s-a schimbat: Drive-ul nou e gol.
    cloud.__files.clear();
    cloud.rootFolderId.mockResolvedValue('folder-2');
    await sync();
    expect(files().sort()).toEqual(uploaded.sort());
    expect(cloud.__files.has(MANIFEST)).toBe(true);
  });
});

describe('internet căzut în timpul restaurării', () => {
  it('fișierele neverificate sunt „nedescărcate”, nu „lipsă din backup”', async () => {
    await twoDocuments();
    await sync();
    newPhone('B');
    const exists = cloud.exists.getMockImplementation()!;
    cloud.exists.mockImplementation(async (p: string) => {
      if (p.endsWith('.jpg')) throw new Error('offline');
      return exists(p);
    });
    const result = await cloudSync.restoreFromCloud();
    cloud.exists.mockImplementation(exists);
    expect(result.failedFiles).toBe(2);
    expect(result.missingFiles).toBe(0);
    // Backup-ul întreg e păstrat ca o copie, înainte ca starea redusă să-l înlocuiască.
    expect(
      cloudFile('.json') && [...cloud.__files.keys()].some(k => k.includes('pre-shrink_'))
    ).toBe(true);
  });
});
