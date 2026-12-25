/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Ce pleacă de la un telefon ajunge la fel pe celălalt (găsite 2026-12-23, la pregătirea
 * versiunii Android):
 *   1. Un PDF primit rămâne PDF. Copia locală se salva fără extensie, deci `isPdfFile`
 *      îl trata ca poză.
 *   2. Un câmp golit la owner se golește și la participant.
 */
import type { TestDb } from '../helpers/testDb';
import { resetMockCloudKit, resetSchema, shareSeed } from '../helpers/shareFixtures';

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => require('../helpers/testDb').createTestDbInstance(),
}));
const mockNative = require('../helpers/shareFixtures').createMockCloudKit();
jest.mock('@/modules/expo-cloudkit-share/src', () => mockNative);

const ZONE = 'entity_vehicle_v1';
const PDF_HEAD = Buffer.from('%PDF-1.7\n').toString('base64');
const JPG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64');

let testDb: TestDb;
let db: typeof import('@/services/db').db;
let cloudShare: typeof import('@/services/cloudShare');
let FileSystem: jest.Mocked<typeof import('expo-file-system/legacy')>;
let seed: ReturnType<typeof shareSeed>;

beforeAll(() => {
  jest.resetModules();
  jest.isolateModules(() => {
    db = require('@/services/db').db;
    testDb = db as unknown as TestDb;
    cloudShare = require('@/services/cloudShare');
    FileSystem = require('expo-file-system/legacy');
  });
  seed = shareSeed(testDb);
});

beforeEach(() => {
  resetSchema(testDb);
  resetMockCloudKit(mockNative);
  FileSystem.readAsStringAsync.mockResolvedValue('');
  FileSystem.copyAsync.mockResolvedValue(undefined);
});

function receiveZone(records: unknown[]): void {
  mockNative.listSharedZones.mockResolvedValue([{ zoneName: ZONE, ownerName: 'ow' }]);
  mockNative.fetchZoneChanges.mockResolvedValueOnce({
    records,
    deletedRecordNames: [],
    newToken: 'z1',
  });
}

const docRecord = (fields: Record<string, string>, changeTag = 'd1') => ({
  recordName: 'doc1',
  recordType: 'document',
  changeTag,
  fields,
  assets: [{ key: 'file_main', path: '/tmp/ck/asset' }],
});

const docRow = () =>
  db.getFirstAsync<{ file_path: string; note: string | null; expiry_date: string | null }>(
    "SELECT file_path, note, expiry_date FROM documents WHERE id = 'doc1'"
  );

describe('fișierele primite își păstrează tipul', () => {
  beforeEach(() =>
    seed.insertShare({ zoneName: ZONE, entityId: 'v1', role: 'participant', ownerName: 'ow' })
  );

  it('un PDF primit se salvează cu .pdf', async () => {
    FileSystem.readAsStringAsync.mockResolvedValue(PDF_HEAD);
    receiveZone([docRecord({ type: 'rca' })]);
    await cloudShare.syncSharedEntities();
    expect((await docRow())?.file_path).toBe(`shared/${ZONE}/doc1_file_main.pdf`);
  });

  it('un fișier necunoscut rămâne fără extensie, dar documentul se salvează', async () => {
    receiveZone([docRecord({ type: 'rca' })]);
    await cloudShare.syncSharedEntities();
    expect((await docRow())?.file_path).toBe(`shared/${ZONE}/doc1_file_main`);
  });

  it('copierea eșuată marchează zona cu eroare, nu lasă un document fără fișier', async () => {
    FileSystem.copyAsync.mockRejectedValue(new Error('no space left'));
    receiveZone([docRecord({ type: 'rca' })]);
    await cloudShare.syncSharedEntities();
    expect(await docRow()).toBeNull();
    expect(seed.shareRow(ZONE).last_sync_error).toContain('no space left');
    expect(seed.shareRow(ZONE).change_token).toBeNull();
  });

  it('fișierele primite de versiunile vechi primesc extensia la sync', async () => {
    seed.insertDocument('doc1');
    seed.run(
      'UPDATE documents SET file_path = ? WHERE id = ?',
      `shared/${ZONE}/doc1_file_main`,
      'doc1'
    );
    FileSystem.readAsStringAsync.mockResolvedValue(JPG_HEAD);
    await cloudShare.syncSharedEntities();
    expect((await docRow())?.file_path).toBe(`shared/${ZONE}/doc1_file_main.jpg`);
  });
});

describe('câmpurile golite', () => {
  it('owner: o notă ștearsă și o expirare scoasă pleacă explicit ca golite', async () => {
    seed.insertVehicle('v1');
    seed.insertDocument('doc1', 'v1');
    seed.link('l1', 'doc1', 'vehicle', 'v1');
    seed.insertShare({ zoneName: ZONE, entityId: 'v1', role: 'owner' });
    seed.run("UPDATE documents SET note = 'x', expiry_date = '2027-01-01' WHERE id = 'doc1'");
    mockNative.pushRecords.mockResolvedValue({ succeeded: { doc1: 't1' }, failed: {} });
    await cloudShare.pushLocalChange('documents', 'doc1', 'upsert');
    // Prima trimitere: nu se știe ce era pe server, deci nu se golește nimic.
    expect(mockNative.pushRecords.mock.calls[0][0].records[0].cleared).toBeUndefined();
    mockNative.pushRecords.mockClear();

    seed.run("UPDATE documents SET note = NULL, expiry_date = NULL WHERE id = 'doc1'");
    await cloudShare.pushLocalChange('documents', 'doc1', 'upsert');
    await cloudShare.pushLocalChange('vehicles', 'v1', 'upsert');
    const sent = mockNative.pushRecords.mock.calls.flatMap(
      (c: [{ records: { recordName: string; cleared?: string[] }[] }]) => c[0].records
    );
    const cleared = (name: string) =>
      sent.find((r: { recordName: string }) => r.recordName === name)?.cleared;
    expect(cleared('doc1')?.sort()).toEqual(['expiry_date', 'note']);
    expect(cleared('v1')).toEqual(['plate_number']); // fuel_type are DEFAULT 'diesel'
  });

  it('participantul care editează nu golește câmpuri ale entității la owner', async () => {
    seed.insertVehicle('v1');
    seed.insertShare({
      zoneName: ZONE,
      entityId: 'v1',
      role: 'participant',
      ownerName: 'ow',
      permission: 'readwrite',
    });
    await cloudShare.pushLocalChange('vehicles', 'v1', 'upsert');
    expect(mockNative.pushRecords.mock.calls[0][0].records[0].cleared).toEqual([]);
  });

  it('participant: șirul gol devine NULL, câmpul absent rămâne neatins', async () => {
    seed.insertShare({ zoneName: ZONE, entityId: 'v1', role: 'participant', ownerName: 'ow' });
    seed.insertVehicle('v1');
    seed.run("UPDATE vehicles SET plate_number = 'CJ01ABC', fuel_type = 'diesel' WHERE id = 'v1'");
    seed.insertDocument('doc1', 'v1');
    seed.run("UPDATE documents SET note = 'veche', expiry_date = '2027-01-01' WHERE id = 'doc1'");
    receiveZone([
      {
        recordName: 'v1',
        recordType: 'vehicle',
        changeTag: 'v2',
        fields: { name: 'Dacia', plate_number: '' },
        assets: [],
      },
      docRecord({ type: 'talon', note: '', expiry_date: '' }, 'd2'),
    ]);
    await cloudShare.syncSharedEntities();
    expect(
      await db.getFirstAsync("SELECT plate_number, fuel_type FROM vehicles WHERE id = 'v1'")
    ).toEqual({ plate_number: null, fuel_type: 'diesel' });
    expect(await docRow()).toMatchObject({ note: null, expiry_date: null });
  });
});
