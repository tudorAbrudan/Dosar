/* eslint-disable @typescript-eslint/no-var-requires */
/**
 * Pachetul de entitate, cap-coadă: construit pe un telefon, importat pe altul (altă bază,
 * alte fișiere). Aici se păzesc trei promisiuni: ce e privat nu pleacă, retrimiterea nu
 * dublează și nu șterge nimic, un fișier ostil nu strică nimic.
 */
import JSZip from 'jszip';
import type { TestDb } from '../helpers/testDb';
import { resetSchema } from '../helpers/shareFixtures';

jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => require('../helpers/testDb').createTestDbInstance(),
}));
jest.mock('expo-file-system/legacy', () => require('../helpers/memoryFs').legacyFs);
jest.mock('expo-file-system', () => require('../helpers/memoryFs').modernFs);
jest.mock('expo-crypto', () => require('../helpers/memoryMocks').nodeExpoCrypto());

let testDb: TestDb;
let entities: typeof import('@/services/entities');
let documents: typeof import('@/services/documents');
let customTypes: typeof import('@/services/customTypes');
let sharing: typeof import('@/services/sharing');
let pack: typeof import('@/services/entityPackage');
let unpack: typeof import('@/services/entityPackageImport');
let format: typeof import('@/services/entityPackageFormat');
let fs: typeof import('../helpers/memoryFs');

beforeAll(() => {
  jest.resetModules();
  jest.isolateModules(() => {
    fs = require('../helpers/memoryFs');
    testDb = require('@/services/db').db;
    entities = require('@/services/entities');
    documents = require('@/services/documents');
    customTypes = require('@/services/customTypes');
    sharing = require('@/services/sharing');
    pack = require('@/services/entityPackage');
    unpack = require('@/services/entityPackageImport');
    format = require('@/services/entityPackageFormat');
  });
});

const INBOX = 'file:///test/Cache/primit.zip';
const JPG = (s: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(s)]);
const PDF = (s: string) => Buffer.from(`%PDF-1.7 ${s}`);
const put = (rel: string, data: Buffer) =>
  fs.memoryFiles.set(`${fs.DOCS}${rel}`, new Uint8Array(data));
const content = (rel?: string) =>
  rel ? Buffer.from(fs.memoryFiles.get(`${fs.DOCS}${rel}`) ?? []).toString('latin1') : undefined;
const allDocs = () =>
  testDb._raw.prepare('SELECT id, type FROM documents ORDER BY id').all() as {
    id: string;
    type: string;
  }[];

beforeEach(() => {
  resetSchema(testDb);
  fs.memoryFiles.clear();
});

/** Trece pe „celălalt telefon": bază și fișiere goale, doar pachetul primit. */
function otherPhone(uri: string): void {
  const zip = fs.memoryFiles.get(uri)!;
  resetSchema(testDb);
  fs.memoryFiles.clear();
  fs.memoryFiles.set(INBOX, zip);
}

async function sender() {
  const car = await entities.createVehicle('Dacia Logan');
  await entities.updateVehicle(car.id, 'Dacia Logan', null, 'CJ 01 ABC', 'benzina');
  put('documents/rca.pdf', PDF('polita'));
  put('documents/verso.jpg', JPG('verso'));
  const rca = await documents.createDocument({
    type: 'rca',
    vehicle_id: car.id,
    issue_date: '2026-01-10',
    expiry_date: '2027-01-09',
    note: 'plătită integral',
    private_notes: 'PIN 4321',
    metadata: { policy_number: 'RO123' },
    file_path: 'documents/rca.pdf',
  });
  await documents.addDocumentPage(rca.id, 'documents/verso.jpg');
  return { car, rca };
}

describe('trimitere → primire', () => {
  it('aduce entitatea, documentul, paginile și tipul fișierelor', async () => {
    const { car, rca } = await sender();
    const built = await pack.buildEntityPackage('vehicle', car.id);
    expect(built).toMatchObject({ documentCount: 1, missingFiles: 0 });
    expect(built.uri).toMatch(/Dosar_dacia_logan_\d{4}-\d{2}-\d{2}\.zip$/);
    otherPhone(built.uri);

    expect(await unpack.openEntityPackage(INBOX)).toEqual({
      status: 'ready',
      preview: {
        entityType: 'vehicle',
        name: 'Dacia Logan',
        documentCount: 1,
        existingDocuments: 0,
        target: null,
        similar: [],
      },
    });
    expect(await unpack.importEntityPackage(INBOX)).toEqual({
      entityType: 'vehicle',
      entityId: car.id,
      created: true,
      addedDocuments: 1,
      updatedDocuments: 0,
      skippedFiles: 0,
    });

    expect((await entities.getVehicles())[0]).toMatchObject({
      id: car.id,
      plate_number: 'CJ 01 ABC',
      fuel_type: 'benzina',
    });
    const doc = (await documents.getDocumentById(rca.id))!;
    expect(doc).toMatchObject({
      type: 'rca',
      expiry_date: '2027-01-09',
      note: 'plătită integral',
      metadata: { policy_number: 'RO123' },
      vehicle_id: car.id,
    });
    expect(doc.file_path).toMatch(/^documents\/doc_.+\.pdf$/);
    expect(content(doc.file_path)).toContain('polita');
    expect(content(doc.pages?.[0].file_path)).toContain('verso');
  });

  it('cine nu are aplicația găsește fișierele cu nume lizibile', async () => {
    const { car } = await sender();
    const { uri } = await pack.buildEntityPackage('vehicle', car.id);
    const zip = await JSZip.loadAsync(fs.memoryFiles.get(uri)!, { checkCRC32: true });
    const names = Object.keys(zip.files).filter(
      n => n.startsWith('Documente/') && !zip.files[n].dir
    );
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/^Documente\/01 .+\/1\.pdf$/);
    expect(names[1]).toMatch(/\/2\.jpg$/);
  });

  it('păstrează numele tipului personalizat, fără să-l dubleze', async () => {
    const car = await entities.createVehicle('Dacia');
    const type = await customTypes.createCustomType('Card combustibil');
    await documents.createDocument({
      type: 'custom',
      custom_type_id: type.id,
      vehicle_id: car.id,
      note: 'x',
    });
    otherPhone((await pack.buildEntityPackage('vehicle', car.id)).uri);
    const mine = await customTypes.createCustomType('card combustibil ');
    await unpack.importEntityPackage(INBOX);
    const [doc] = await documents.getDocuments();
    expect(doc.custom_type_id).toBe(mine.id);
    expect(await customTypes.getCustomTypes()).toHaveLength(1);
  });

  it('un fișier lipsă de pe telefon e raportat, documentul pleacă oricum', async () => {
    const { car } = await sender();
    fs.memoryFiles.delete(`${fs.DOCS}documents/verso.jpg`);
    const built = await pack.buildEntityPackage('vehicle', car.id);
    expect(built).toMatchObject({ documentCount: 1, missingFiles: 1 });
  });
});

describe('ce nu pleacă niciodată', () => {
  it('note private, documente medicale și cele atașate la un dosar medical', async () => {
    const ana = await entities.createPerson('Ana');
    testDb._raw.exec(
      `INSERT INTO medical_record (id, person_id, name, encryption_key_ref, created_at, updated_at)
       VALUES ('mr', '${ana.id}', 'Ana', 'k', '2026', '2026')`
    );
    const ok = await documents.createDocument({
      type: 'buletin',
      person_id: ana.id,
      note: 'nota-vizibila',
      private_notes: 'SECRET-CVV',
    });
    await documents.createDocument({ type: 'analize_medicale', person_id: ana.id, note: 'HIV' });
    await documents.createDocument({
      type: 'altul',
      person_id: ana.id,
      note: 'DIAGNOSTIC',
      extra_entity_links: [{ entityType: 'medical_record', entityId: 'mr' }],
    });
    const { uri, documentCount } = await pack.buildEntityPackage('person', ana.id);
    expect(documentCount).toBe(1);
    const raw = Buffer.from(fs.memoryFiles.get(uri)!).toString('utf8');
    expect(raw).toContain('nota-vizibila');
    for (const secret of ['SECRET-CVV', 'HIV', 'DIAGNOSTIC']) expect(raw).not.toContain(secret);
    // Aceeași regulă pentru partajarea iCloud, care folosește același bundle.
    const bundle = await sharing.getShareBundle('person', ana.id);
    expect(bundle.documents.map(d => d.recordName)).toEqual([ok.id]);
  });

  it('cardurile și dosarele medicale nu se pot trimite', async () => {
    await expect(pack.buildEntityPackage('card', 'x')).rejects.toThrow('nu poate fi partajată');
    await expect(pack.buildEntityPackage('medical_record', 'x')).rejects.toThrow();
  });
});

describe('pachet protejat cu cod', () => {
  it('nu dezvăluie nimic fără cod și se deschide cu el, oricum ar fi tastat', async () => {
    const { car } = await sender();
    const code = format.generatePackageCode();
    expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    const { uri } = await pack.buildEntityPackage('vehicle', car.id, code);
    const raw = Buffer.from(fs.memoryFiles.get(uri)!).toString('latin1');
    for (const s of ['Dacia', 'CJ 01', 'polita', 'RO123', 'rca']) expect(raw).not.toContain(s);
    otherPhone(uri);

    expect(await unpack.openEntityPackage(INBOX)).toEqual({ status: 'needsCode' });
    await expect(unpack.openEntityPackage(INBOX, 'aaaa-bbbb-cccc')).rejects.toThrow(
      'nu se potrivește'
    );
    await expect(unpack.importEntityPackage(INBOX)).rejects.toThrow('protejat');
    const typed = ` ${code.toUpperCase().replace(/-/g, ' ')} `;
    expect(await unpack.importEntityPackage(INBOX, { code: typed })).toMatchObject({
      addedDocuments: 1,
      skippedFiles: 0,
    });
  });
});

describe('retrimitere', () => {
  it('actualizează aceeași entitate: fără dubluri, fără pierderi', async () => {
    const { car, rca } = await sender();
    const { uri } = await pack.buildEntityPackage('vehicle', car.id);
    otherPhone(uri);
    await unpack.importEntityPackage(INBOX);
    // Pe telefonul meu: notă privată și un document propriu pe aceeași mașină.
    await documents.updateDocument(rca.id, { type: 'rca', private_notes: 'a mea' });
    const mine = await documents.createDocument({ type: 'itp', vehicle_id: car.id });

    expect(await unpack.openEntityPackage(INBOX)).toMatchObject({
      preview: { existingDocuments: 1, target: { id: car.id } },
    });
    expect(await unpack.importEntityPackage(INBOX)).toMatchObject({
      created: false,
      addedDocuments: 0,
      updatedDocuments: 1,
    });
    const doc = (await documents.getDocumentById(rca.id))!;
    expect(doc.private_notes).toBe('a mea');
    expect(doc.pages).toHaveLength(1);
    expect(
      allDocs()
        .map(d => d.id)
        .sort()
    ).toEqual([mine.id, rca.id].sort());
    const files = [...fs.memoryFiles.keys()].filter(k => k.startsWith(`${fs.DOCS}documents/`));
    expect(files).toHaveLength(2);
  });

  it('pachetul întors de la celălalt telefon nu dublează paginile la expeditor', async () => {
    const { car, rca } = await sender();
    const senderFiles = new Map(fs.memoryFiles);
    const senderDb = testDb._raw.serialize();
    otherPhone((await pack.buildEntityPackage('vehicle', car.id)).uri);
    await unpack.importEntityPackage(INBOX);
    const added = await documents.createDocument({ type: 'itp', vehicle_id: car.id, note: 'nou' });
    const back = fs.memoryFiles.get((await pack.buildEntityPackage('vehicle', car.id)).uri)!;

    // Înapoi pe telefonul expeditorului, cu datele lui de la început.
    const Database = require('better-sqlite3');
    const original = new Database(senderDb);
    resetSchema(testDb);
    for (const table of ['vehicles', 'documents', 'document_pages', 'document_entities']) {
      for (const row of original.prepare(`SELECT * FROM ${table}`).all()) {
        const cols = Object.keys(row);
        testDb._raw
          .prepare(
            `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`
          )
          .run(...Object.values(row));
      }
    }
    fs.memoryFiles.clear();
    senderFiles.forEach((v, k) => fs.memoryFiles.set(k, v));
    fs.memoryFiles.set(INBOX, back);

    await unpack.importEntityPackage(INBOX);
    const doc = (await documents.getDocumentById(rca.id))!;
    expect(doc.file_path).toBe('documents/rca.pdf');
    expect(doc.pages?.map(p => p.file_path)).toEqual(['documents/verso.jpg']);
    expect(doc.private_notes).toBe('PIN 4321');
    expect((await documents.getDocumentById(added.id))?.note).toBe('nou');
  });

  it('un document trecut local la medical rămâne medical', async () => {
    const { car, rca } = await sender();
    otherPhone((await pack.buildEntityPackage('vehicle', car.id)).uri);
    await unpack.importEntityPackage(INBOX);
    testDb._raw.prepare("UPDATE documents SET type = 'analize_medicale' WHERE id = ?").run(rca.id);
    await unpack.importEntityPackage(INBOX);
    expect(allDocs()).toEqual([{ id: rca.id, type: 'analize_medicale' }]);
  });
});

describe('entitatea există deja, introdusă separat', () => {
  it('o propune după numărul de înmatriculare și pune documentele în ea', async () => {
    const { car, rca } = await sender();
    otherPhone((await pack.buildEntityPackage('vehicle', car.id)).uri);
    const mine = await entities.createVehicle('Loganul nostru');
    await entities.updateVehicle(mine.id, 'Loganul nostru', null, 'cj-01-abc', 'gpl');

    const opened = await unpack.openEntityPackage(INBOX);
    expect(opened).toMatchObject({
      preview: { target: null, similar: [{ id: mine.id, name: 'Loganul nostru' }] },
    });
    await unpack.importEntityPackage(INBOX, { mergeInto: mine.id });
    expect(await entities.getVehicles()).toMatchObject([
      { id: mine.id, name: 'Loganul nostru', fuel_type: 'gpl' },
    ]);
    expect((await documents.getDocumentById(rca.id))?.vehicle_id).toBe(mine.id);

    // A doua oară nu mai întreabă: documentele spun singure unde e entitatea.
    expect(await unpack.openEntityPackage(INBOX)).toMatchObject({
      preview: { target: { id: mine.id }, similar: [] },
    });
    await unpack.importEntityPackage(INBOX);
    expect(await entities.getVehicles()).toHaveLength(1);
  });

  it('nu scrie peste o entitate primită prin iCloud doar pentru citire', async () => {
    const { car } = await sender();
    otherPhone((await pack.buildEntityPackage('vehicle', car.id)).uri);
    await unpack.importEntityPackage(INBOX);
    await sharing.recordShare({
      entityType: 'vehicle',
      entityId: car.id,
      zoneName: `entity_vehicle_${car.id}`,
      role: 'participant',
    });
    await expect(unpack.importEntityPackage(INBOX)).rejects.toThrow('doar pentru citire');
  });
});

describe('fișiere ostile sau greșite', () => {
  async function receive(manifest: unknown, files: Record<string, string | Buffer> = {}) {
    const zip = new JSZip();
    zip.file('dosar-pachet.json', JSON.stringify(manifest));
    for (const [n, d] of Object.entries(files)) zip.file(n, d);
    fs.memoryFiles.set(INBOX, await zip.generateAsync({ type: 'uint8array' }));
  }
  const pkg = (documentsList: unknown[], entity: unknown = {}) => ({
    format: 'dosar-pachet',
    version: 1,
    payload: {
      entity: { type: 'vehicle', id: 'v1', fields: { name: 'X' }, ...(entity as object) },
      documents: documentsList,
    },
  });

  it('un backup complet e recunoscut ca atare', async () => {
    const zip = new JSZip();
    zip.file('backup.json', '{}');
    fs.memoryFiles.set(INBOX, await zip.generateAsync({ type: 'uint8array' }));
    expect(await unpack.openEntityPackage(INBOX)).toEqual({ status: 'isBackup' });
  });

  it('un ZIP oarecare și o versiune viitoare primesc mesaje clare', async () => {
    fs.memoryFiles.set(
      INBOX,
      await new JSZip().file('a', 'b').generateAsync({ type: 'uint8array' })
    );
    await expect(unpack.openEntityPackage(INBOX)).rejects.toThrow('nu este un pachet Dosar');
    await receive({ format: 'dosar-pachet', version: 2 });
    await expect(unpack.openEntityPackage(INBOX)).rejects.toThrow('versiune mai nouă');
  });

  it.each([[1e12], [0], [1.5], ['10000'], [undefined]])(
    'refuză o criptare cu %p iterații: ar bloca telefonul',
    async iterations => {
      const encryption = { salt: 'AAAA', verify: 'AAAA', iterations };
      await receive({ format: 'dosar-pachet', version: 1, encryption, sealed: 'AAAA' });
      await expect(unpack.openEntityPackage(INBOX, 'abcd-efgh-jkmn')).rejects.toThrow('invalid');
    }
  );

  it.each([
    ['tip nepermis', { type: 'medical_record' }],
    ['ID cu cale', { id: '../../x' }],
    ['fără nume', { fields: {} }],
  ])('refuză entitatea: %s', async (_n, entity) => {
    await receive(pkg([], entity));
    await expect(unpack.importEntityPackage(INBOX)).rejects.toThrow('invalid');
  });

  it('ignoră câmpurile din afara listei și documentele medicale', async () => {
    await receive(
      pkg(
        [
          {
            id: 'd1',
            type: 'rca',
            private_notes: 'x',
            file_path: 'SQLite/documente.db',
            pages: [],
          },
          { id: 'd2', type: 'analize_medicale', pages: [] },
          { id: 'd3', type: 'tip_din_viitor', expiry_date: 'mâine', pages: [] },
        ],
        { fields: { name: 'X', photo_uri: '../x' } }
      )
    );
    await unpack.importEntityPackage(INBOX);
    expect(allDocs()).toEqual([
      { id: 'd1', type: 'rca' },
      { id: 'd3', type: 'altul' },
    ]);
    const row = testDb._raw.prepare("SELECT * FROM documents WHERE id = 'd1'").get();
    expect(row).toMatchObject({ private_notes: null, file_path: null });
    expect(testDb._raw.prepare('SELECT photo_uri FROM vehicles').get()).toEqual({
      photo_uri: null,
    });
  });

  it('un fișier care nu e poză sau PDF nu se salvează', async () => {
    await receive(
      pkg([{ id: 'd1', type: 'rca', file: 'f', pages: [{ id: 'p', file: 'lipsa' }] }]),
      {
        f: '<script>',
      }
    );
    expect(await unpack.importEntityPackage(INBOX)).toMatchObject({ skippedFiles: 2 });
    expect([...fs.memoryFiles.keys()]).toEqual([INBOX]);
  });

  it('o eroare la jumătate nu lasă nimic în urmă', async () => {
    await receive(
      pkg([
        { id: 'd1', type: 'rca', file: 'f', pages: [] },
        { id: 'd2', type: 'itp', pages: [] },
      ]),
      {
        f: JPG('x'),
      }
    );
    testDb._raw.exec(
      "CREATE TRIGGER boom BEFORE INSERT ON documents WHEN NEW.id = 'd2' BEGIN SELECT RAISE(ABORT, 'disc plin'); END"
    );
    try {
      // Nu `toThrow`: better-sqlite3 își creează erorile cu `Error` din primul fișier de test
      // al procesului, iar Jest nu le recunoaște ca erori în următoarele.
      await expect(unpack.importEntityPackage(INBOX)).rejects.toMatchObject({
        message: 'disc plin',
      });
    } finally {
      testDb._raw.exec('DROP TRIGGER boom');
    }
    expect(allDocs()).toEqual([]);
    expect(await entities.getVehicles()).toEqual([]);
    expect([...fs.memoryFiles.keys()]).toEqual([INBOX]);
  });
});
