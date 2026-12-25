/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Pierderi de date fără legătură cu backup-ul, găsite la review-ul din 2026-12-25: scanarea
 * cu mai multe pagini, re-extracția AI, pachetul altei persoane, un import peste un sync.
 */
import type { TestDb } from '../helpers/testDb';
import {
  createMockCloudKit,
  resetMockCloudKit,
  resetSchema,
  shareSeed,
} from '../helpers/shareFixtures';

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    const db = require('../helpers/testDb').createTestDbInstance() as TestDb;
    // Ca în expo-sqlite: BEGIN e în `try`, deci unul eșuat anulează tranzacția altcuiva.
    db.withTransactionAsync = async task => {
      try {
        await db.execAsync('BEGIN');
        await task();
        await db.execAsync('COMMIT');
      } catch (e) {
        await db.execAsync('ROLLBACK');
        throw e;
      }
    };
    return db;
  },
}));
jest.mock('expo-file-system/legacy', () => require('../helpers/memoryFs').legacyFs);
jest.mock('expo-file-system', () => require('../helpers/memoryFs').modernFs);
jest.mock('expo-crypto', () => require('../helpers/memoryMocks').nodeExpoCrypto());
const mockNative = createMockCloudKit();
jest.mock('@/modules/expo-cloudkit-share/src', () => mockNative);
const mockAi = jest.fn();
jest.mock('@/services/aiProvider', () => ({
  ...jest.requireActual('@/services/aiProvider'),
  sendAiRequest: (...args: unknown[]) => mockAi(...args),
}));

const NOW = '2026-01-01T00:00:00Z';
const INBOX = 'file:///test/Cache/in.zip';

let testDb: TestDb;
let seed: ReturnType<typeof shareSeed>;
let fs: typeof import('../helpers/memoryFs');
let entities: typeof import('@/services/entities');
let documents: typeof import('@/services/documents');
let maintenance: typeof import('@/services/maintenance');
let cloudShare: typeof import('@/services/cloudShare');
let shareDeletion: typeof import('@/services/shareDeletion');
let sharing: typeof import('@/services/sharing');
let pack: typeof import('@/services/entityPackage');
let unpack: typeof import('@/services/entityPackageImport');
let extractor: typeof import('@/services/medicalExtractor');

beforeAll(() => {
  jest.resetModules();
  jest.isolateModules(() => {
    fs = require('../helpers/memoryFs');
    testDb = require('@/services/db').db;
    entities = require('@/services/entities');
    documents = require('@/services/documents');
    maintenance = require('@/services/maintenance');
    cloudShare = require('@/services/cloudShare');
    shareDeletion = require('@/services/shareDeletion');
    sharing = require('@/services/sharing');
    pack = require('@/services/entityPackage');
    unpack = require('@/services/entityPackageImport');
    extractor = require('@/services/medicalExtractor');
  });
  seed = shareSeed(testDb);
});
beforeEach(() => {
  resetSchema(testDb);
  resetMockCloudKit(mockNative);
  fs.memoryFiles.clear();
  mockAi.mockReset();
});

const jpg = (s: string) =>
  new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(s)]));
const put = (rel: string, s: string) => fs.memoryFiles.set(`${fs.DOCS}${rel}`, jpg(s));
const rows = <T>(sql: string) => testDb._raw.prepare(sql).all() as T[];

function receive(uri: string): void {
  const zip = fs.memoryFiles.get(uri)!;
  resetSchema(testDb);
  fs.memoryFiles.clear();
  fs.memoryFiles.set(INBOX, zip);
}

function insertDossier(personId: string): void {
  seed.run(
    `INSERT INTO medical_record
       (id, person_id, name, encryption_key_ref, ai_consent_at, ai_consent_version, created_at, updated_at)
     VALUES ('mr', ?, 'Ana', 'k', ?, 99, ?, ?)`,
    personId,
    NOW,
    NOW,
    NOW
  );
}

describe('atașarea mai multor pagini la un document fără fișier', () => {
  it('le păstrează pe toate, în ordine', async () => {
    const doc = await documents.createDocument({ type: 'talon', expiry_date: '2027-01-01' });
    for (const n of [1, 2, 3]) {
      put(`documents/p${n}.jpg`, `pagina ${n}`);
      await documents.attachFileToDocument(doc.id, `documents/p${n}.jpg`);
    }
    const saved = await documents.getDocumentById(doc.id);
    expect(saved).toMatchObject({ file_path: 'documents/p1.jpg', expiry_date: '2027-01-01' });
    expect(saved?.pages?.map(p => p.file_path)).toEqual(['documents/p2.jpg', 'documents/p3.jpg']);
  });
});

describe('re-extracția AI a analizelor', () => {
  beforeEach(() => {
    seed.insertPerson('p1');
    insertDossier('p1');
    seed.run(
      "INSERT INTO documents (id, type, person_id, ocr_text, created_at) VALUES ('d', 'analize_medicale', 'p1', 'TSH 2.5', ?)",
      NOW
    );
    seed.link('l', 'd', 'medical_record', 'mr');
  });
  const existing = (name: string, value: string, corrected: number) =>
    seed.run(
      `INSERT INTO medical_observations
         (id, medical_record_id, source_document_id, name, value, category, confidence, user_corrected, created_at, updated_at)
       VALUES (?, 'mr', 'd', ?, ?, 'altele', 0.9, ?, ?, ?)`,
      `o-${name}`,
      name,
      value,
      corrected,
      NOW,
      NOW
    );
  const values = () =>
    Object.fromEntries(
      rows<{ name: string; value: string }>('SELECT name, value FROM medical_observations').map(
        o => [o.name, o.value]
      )
    );
  const answer = (list: object[], cut = '') =>
    mockAi.mockResolvedValue(
      JSON.stringify({ observations: list }).slice(0, cut ? -2 : undefined) + cut
    );
  const obs = (name: string, value: string) => ({ name, value, confidence: 0.9 });

  it('un răspuns tăiat nu atinge valorile existente', async () => {
    existing('TSH', '2.5', 1);
    existing('HDL', '50', 0);
    answer([obs('TSH', '25')], ',{"name":"LDL","va');
    expect((await extractor.extractFromDocument('d')).status).toBe('failed');
    expect(values()).toEqual({ TSH: '2.5', HDL: '50' });
  });

  it('dintr-un prim răspuns tăiat rămân valorile întregi, marcate ca parțiale', async () => {
    answer([obs('TSH', '2.5'), obs('HDL', '50')], ',{"name":"LDL","va');
    expect(await extractor.extractFromDocument('d')).toMatchObject({ status: 'ok', partial: true });
    expect(values()).toEqual({ TSH: '2.5', HDL: '50' });
  });

  it('un răspuns întreg înlocuiește restul, dar nu ce a corectat userul', async () => {
    existing('TSH', '2.5', 1);
    existing('HDL', '5', 0);
    answer([obs('TSH', '25'), obs('HDL', '50')]);
    await extractor.extractFromDocument('d');
    expect(values()).toEqual({ TSH: '2.5', HDL: '50' });
  });
});

describe('pachetul altei persoane, cu un document comun', () => {
  it('nu ajunge la prima persoană', async () => {
    const ion = await entities.createPerson('Ion');
    const ana = await entities.createPerson('Ana');
    const wedding = await documents.createDocument({ type: 'altul', person_id: ion.id });
    await documents.addEntityLinkToDocument(wedding.id, { entityType: 'person', entityId: ana.id });
    const id = await documents.createDocument({ type: 'buletin', person_id: ana.id });
    const ionZip = fs.memoryFiles.get((await pack.buildEntityPackage('person', ion.id)).uri)!;
    const anaZip = fs.memoryFiles.get((await pack.buildEntityPackage('person', ana.id)).uri)!;

    fs.memoryFiles.set(INBOX, ionZip);
    receive(INBOX);
    await unpack.importEntityPackage(INBOX);
    fs.memoryFiles.set(INBOX, anaZip);
    await unpack.importEntityPackage(INBOX);

    expect((await entities.getPersons()).map(p => p.name).sort()).toEqual(['Ana', 'Ion']);
    expect(rows(`SELECT entity_id FROM document_entities WHERE document_id = '${id.id}'`)).toEqual([
      { entity_id: ana.id },
    ]);
  });
});

describe('un import de pachet peste un sync de partajare', () => {
  it('le păstrează pe amândouă întregi', async () => {
    const car = await entities.createVehicle('Skoda');
    for (const n of [1, 2, 3]) {
      put(`documents/s${n}.jpg`, `s${n}`);
      await documents.createDocument({
        type: 'altul',
        vehicle_id: car.id,
        file_path: `documents/s${n}.jpg`,
      });
    }
    receive((await pack.buildEntityPackage('vehicle', car.id)).uri);

    const zoneName = 'entity_vehicle_v-1';
    const zone = { zoneName, ownerName: 'own' };
    seed.insertVehicle('v-1');
    seed.insertShare({ zoneName, entityId: 'v-1', role: 'participant', ownerName: 'own' });
    mockNative.listSharedZones.mockResolvedValue([zone]);
    mockNative.fetchDatabaseChanges.mockResolvedValue({
      changedZones: [zone],
      deletedZones: [],
      newToken: 'db',
    });
    mockNative.fetchZoneChanges.mockResolvedValue({
      records: Array.from({ length: 12 }, (_, i) => ({
        recordName: `doc-${i}`,
        recordType: 'document',
        changeTag: `t${i}`,
        fields: { type: 'altul' },
        assets: [],
      })),
      deletedRecordNames: [],
      newToken: 'z',
    });
    const received = () => rows("SELECT id FROM documents WHERE id LIKE 'doc-%'").length;

    const syncing = cloudShare.syncSharedEntities();
    while (received() < 4) await Promise.resolve();
    await unpack.importEntityPackage(INBOX);
    await syncing;

    expect(received()).toBe(12);
    expect(await documents.getDocumentsByEntity('vehicle_id', car.id)).toHaveLength(3);
    expect(seed.shareRow(zoneName).last_sync_error).toBeNull();
  });
});

describe('mentenanța unui vehicul', () => {
  it('un câmp golit la editare rămâne gol, unul netrimis rămâne neschimbat', async () => {
    const car = await entities.createVehicle('Skoda');
    const task = await maintenance.createMaintenanceTask({
      vehicle_id: car.id,
      name: 'Ulei',
      trigger_km: 10000,
      trigger_months: 12,
      last_done_km: 5000,
      note: 'filtru',
    });
    await maintenance.updateMaintenanceTask(task.id, {
      trigger_months: undefined,
      note: undefined,
    });
    const saved = await maintenance.getMaintenanceTask(task.id);
    expect(saved).toMatchObject({ name: 'Ulei', trigger_km: 10000, last_done_km: 5000 });
    expect(saved?.trigger_months ?? null).toBeNull();
    expect(saved?.note ?? null).toBeNull();
  });
});

describe('dosarul medical al unei persoane șterse', () => {
  const ZONE = 'entity_person_p1';
  beforeEach(() => {
    seed.insertPerson('p1');
    insertDossier('p1');
  });

  it('pleacă întreg cu persoana, inclusiv textul din indexul de căutare', async () => {
    seed.insertDocument('d');
    seed.link('l', 'd', 'medical_record', 'mr');
    testDb._raw.exec(
      "INSERT INTO medical_fts (document_id, medical_record_id, chunk_type, chunk_text) VALUES ('d', 'mr', 'ocr', 'TSH')"
    );
    await entities.deletePerson('p1');
    for (const table of ['medical_record', 'document_entities']) {
      expect(rows(`SELECT * FROM ${table}`)).toEqual([]);
    }
    expect(rows("SELECT * FROM medical_fts WHERE medical_record_id = 'mr'")).toEqual([]);
    expect(seed.exists('documents', 'd')).toBe(true);
  });

  it('făcut de participant, rămâne când proprietarul șterge persoana „și la ei"', async () => {
    seed.run(
      `INSERT INTO shared_entities (id, entity_type, entity_id, zone_name, role, permission, created_at, owner_deleted_at)
       VALUES ('se', 'person', 'p1', ?, 'participant', 'read', ?, ?)`,
      ZONE,
      NOW,
      NOW
    );
    // Primit prin partajare / adăugat de participant și niciodată trimis.
    seed.insertDocument('primit');
    seed.link('l1', 'primit', 'person', 'p1');
    seed.insertCloudRecord(ZONE, 'primit', 'document');
    seed.insertDocument('propriu');
    seed.link('l2', 'propriu', 'person', 'p1');

    const [share] = await sharing.selectShares("zone_name = 'entity_person_p1'");
    await shareDeletion.purgeOwnerDeletedEntity(share);
    expect(seed.exists('medical_record', 'mr')).toBe(true);
    expect(seed.exists('persons', 'p1')).toBe(true);
    expect(seed.exists('documents', 'primit')).toBe(false);
    expect(seed.exists('documents', 'propriu')).toBe(true);
  });
});
