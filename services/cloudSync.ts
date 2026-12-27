import * as FileSystem from 'expo-file-system/legacy';
import { db } from './db';
import { emit } from './events';
import { beginImport } from './importState';
import * as cloudStorage from './cloudStorage';
import { applyManifest } from './backup';
import { buildCanonicalManifest, hashManifestAsync } from './manifestHash';
import * as entities from './entities';
import * as docs from './documents';
import * as fuel from './fuel';
import * as maintenance from './maintenance';
import * as providers from './serviceProviders';
import { getCustomTypes } from './customTypes';
import { sniffFileExtension } from './fileType';
import { safeImportPath, toFileUri, toRelativePath } from './fileUtils';
import { addVehiclePhotos, buildEntityFileMap, type EntityNameMaps } from './fileOrganization';
import {
  getCloudEncryptionEnabled,
  getCloudFolderId,
  setCloudEncryptionEnabled,
  setCloudFolderId,
} from './settings';
import { CLOUD_NAME } from '@/constants/platformFeatures';
import {
  PasswordRequiredError,
  adoptEncryptionParams,
  base64ToBytes,
  decryptString,
  decryptToBase64,
  encryptBase64,
  encryptString,
  getEncryptionParams,
  getSessionKey,
  isSessionUnlocked,
  setSessionKey,
  unlockWithParams,
} from './cloudCrypto';
import type {
  Animal,
  Card,
  CloudManifestMeta,
  Company,
  CustomDocumentType,
  Document,
  DocumentPage,
  EntityType,
  FuelRecord,
  ServiceProvider,
  MedicalChatThread,
  MedicalDocumentSummary,
  MedicalRecord,
  MedicalShare,
  Person,
  Property,
  Reminder,
  SnapshotFrequency,
  Vehicle,
  VehicleMaintenanceTask,
} from '@/types';
import { CloudQuotaError, detectQuotaError } from './cloud/errors';
import { getCloudState, setCloudState } from './cloud/state';
const CLOUD_ROOT = 'Dosar';
const MANIFEST_PATH = `${CLOUD_ROOT}/manifest.json`;
const META_PATH = `${CLOUD_ROOT}/manifest.meta.json`;
const MANIFEST_VERSION = 4; // v4: structured file folders (fileMap)

export { CloudQuotaError, detectQuotaError } from './cloud/errors';
export { formatBytes } from './cloud/format';
export { getCloudState, setCloudState } from './cloud/state';

interface ManifestPayload {
  version: number;
  exportDate: string;
  persons: Person[];
  properties: Property[];
  vehicles: Vehicle[];
  cards: Card[];
  animals: Animal[];
  companies: Company[];
  fuelRecords: FuelRecord[];
  serviceProviders: ServiceProvider[];
  maintenanceTasks: VehicleMaintenanceTask[];
  customTypes: CustomDocumentType[];
  documents: Document[];
  documentPages: DocumentPage[];
  documentEntities: {
    id: string;
    document_id: string;
    entity_type: EntityType;
    entity_id: string;
    /** Ordinea manuală în dosarul entității (drag & drop); null = nereordonat. */
    sort_order: number | null;
  }[];
  entityOrder: { entity_type: EntityType; entity_id: string; sort_order: number }[];
  medicalRecords: MedicalRecord[];
  medicalObservations: any[]; // plaintext TEXT columns (spec 2026-06-05)
  medicalChatThreads: MedicalChatThread[];
  medicalChatMessages: any[]; // content plaintext TEXT (spec 2026-06-05)
  medicalDocumentSummaries: MedicalDocumentSummary[];
  medicalShares: MedicalShare[];
  reminders: Reminder[];
  fileMap: Record<string, string>;
}

/**
 * Construiește map-ul disk relPath → cale remote structurată (`<Entitate>/<TipDoc>/<filename>`)
 * pentru toate documentele, paginile și pozele de vehicul. NU aplică override-ul de
 * locație reală (`uploaded_remote_path`) — întoarce ținta structurată curentă, folosită
 * atât de `buildManifestPayload` (cu override real) cât și de `processQueue` (ca țintă de upload).
 */
async function buildStructuredFileMap(): Promise<Record<string, string>> {
  const [
    persons,
    vehicles,
    properties,
    cards,
    animals,
    companies,
    customTypes,
    documents,
    allPages,
  ] = await Promise.all([
    entities.getPersons(),
    entities.getVehicles(),
    entities.getProperties(),
    entities.getCards(),
    entities.getAnimals(),
    entities.getCompanies(),
    getCustomTypes(),
    docs.getDocuments(),
    docs.getAllDocumentPages(),
  ]);
  const nameMaps: EntityNameMaps = {
    personNames: new Map(persons.map(p => [p.id, p.name])),
    vehicleNames: new Map(vehicles.map(v => [v.id, v.name])),
    propertyNames: new Map(properties.map(p => [p.id, p.name])),
    cardNames: new Map(
      cards.map(c => [c.id, c.nickname ? `${c.nickname} ····${c.last4}` : `Card ····${c.last4}`])
    ),
    animalNames: new Map(animals.map(a => [a.id, a.name])),
    companyNames: new Map(companies.map(c => [c.id, c.name])),
    customTypeNames: new Map(customTypes.map(ct => [ct.id, ct.name])),
  };
  const map = buildEntityFileMap(documents, allPages, nameMaps);
  addVehiclePhotos(map, vehicles);
  return map;
}

export async function buildManifestPayload(): Promise<ManifestPayload> {
  const [
    persons,
    properties,
    vehicles,
    cards,
    animals,
    companies,
    fuelRecords,
    serviceProvidersList,
    maintenanceTasks,
    documents,
    allPages,
    customTypes,
    entityOrder,
    medicalRecords,
    medicalObservations,
    medicalChatThreads,
    medicalChatMessages,
    medicalDocumentSummaries,
    medicalShares,
    reminders,
    documentEntities,
  ] = await Promise.all([
    entities.getPersons(),
    entities.getProperties(),
    entities.getVehicles(),
    entities.getCards(),
    entities.getAnimals(),
    entities.getCompanies(),
    fuel.getAllFuelRecords(),
    providers.getAllServiceProviders(),
    maintenance.getAllMaintenanceTasks(),
    docs.getDocuments(),
    docs.getAllDocumentPages(),
    getCustomTypes(),
    db.getAllAsync<{ entity_type: EntityType; entity_id: string; sort_order: number }>(
      'SELECT entity_type, entity_id, sort_order FROM entity_order'
    ),
    db.getAllAsync<MedicalRecord>('SELECT * FROM medical_record'),
    db.getAllAsync<any>('SELECT * FROM medical_observations'),
    db.getAllAsync<MedicalChatThread>('SELECT * FROM medical_chat_threads'),
    db.getAllAsync<any>('SELECT * FROM medical_chat_messages'),
    db.getAllAsync<MedicalDocumentSummary>('SELECT * FROM medical_document_summaries'),
    db.getAllAsync<MedicalShare>('SELECT * FROM medical_shares'),
    db.getAllAsync<Reminder>('SELECT * FROM reminders'),
    db.getAllAsync<{
      id: string;
      document_id: string;
      entity_type: EntityType;
      entity_id: string;
      sort_order: number | null;
    }>('SELECT id, document_id, entity_type, entity_id, sort_order FROM document_entities'),
  ]);

  // fileMap: disk relPath → remote relPath. Sursa primară = locația reală
  // (uploaded_remote_path); fallback = calea structurată calculată (fișiere noi
  // neuploadate încă). Astfel restore-ul găsește fiecare fișier unde chiar e,
  // iar conversia flat→structurat se face progresiv (vezi migrarea re-home).
  const structuredMap = await buildStructuredFileMap();
  // Suprascrie cu locația reală acolo unde diferă (fișier deja urcat la o cale).
  const realLocations = await db.getAllAsync<{
    file_path: string;
    uploaded_remote_path: string | null;
  }>(
    'SELECT file_path, uploaded_remote_path FROM pending_uploads WHERE uploaded_remote_path IS NOT NULL'
  );
  const fileMap: Record<string, string> = { ...structuredMap };
  for (const r of realLocations) {
    fileMap[toRelativePath(r.file_path)] = r.uploaded_remote_path as string;
  }

  const payload: ManifestPayload = {
    version: MANIFEST_VERSION,
    exportDate: new Date().toISOString(),
    persons,
    properties,
    vehicles,
    cards,
    animals,
    companies,
    fuelRecords,
    serviceProviders: serviceProvidersList,
    maintenanceTasks,
    customTypes,
    documents,
    documentPages: allPages,
    documentEntities,
    entityOrder,
    medicalRecords,
    medicalObservations,
    medicalChatThreads,
    medicalChatMessages,
    medicalDocumentSummaries,
    medicalShares,
    reminders,
    fileMap,
  };

  return payload;
}

/**
 * Compară hash-ul manifestului curent cu ultimul uploadat. Dacă diferă, urcă meta + manifest.
 * Returnează true dacă a făcut upload, false dacă skip (no changes).
 *
 * Dacă criptarea e activă (`getCloudEncryptionEnabled() === true`) manifestul e
 * encriptat cu cheia de sesiune înainte de upload, iar `meta.encrypted` devine `true`.
 * Hash-ul e calculat pe formatul canonic plain — așa rămâne stabil indiferent
 * dacă encriptarea e on/off (IV-ul random ar varia hash-ul ciphertext-ului).
 *
 * **Ordine de scriere:** `meta.json` PRIMUL, apoi `manifest.json`. Meta e mic,
 * rapid și rar eșuează; dacă scrierea manifestului eșuează după meta, încercăm
 * un best-effort rollback al meta-ului la valorile vechi (loggat ca warning dacă
 * și acela eșuează). Motivul ordinei: dacă am scrie întâi manifestul (potențial
 * encriptat) și meta ar eșua, un alt device care polluiește în interval ar găsi
 * manifest nou cu `meta.encrypted=false` stale și ar încerca să facă JSON.parse
 * pe ciphertext. Recovery: la următorul upload reușit, ambele se reîmprospătează.
 *
 * @throws `PasswordRequiredError` când criptarea e activă dar sesiunea nu e deblocată.
 * @throws când iCloud devine indisponibil între `isAvailable()` și `writeFile`,
 *   sau când scrierea/serializarea eșuează. Apelantul (Task 11) este responsabil
 *   să prindă și să decidă retry vs. logging.
 */
/** Câte copii `pre-shrink_*.json` păstrăm în `snapshots/`. */
const PRE_SHRINK_KEEP = 3;

/**
 * True dacă manifestul nou e semnificativ mai mic decât cel din cloud: dispar toate
 * dosarele medicale, scad persoanele, dispar toate documentele sau toate entitățile, ori
 * scad cu >30%. Regresia 2026-10-01:
 * o stare redusă (restore parțial / reinstalare) se încărca peste singurul backup bun.
 * Doar semnalează — apelantul păstrează manifestul vechi înainte să-l suprascrie.
 */
export function detectManifestShrink(
  prev: Pick<
    CloudManifestMeta,
    'documentCount' | 'personCount' | 'medicalRecordCount' | 'entityCount'
  > | null,
  next: { documents: number; persons: number; medicalRecords: number; entities: number }
): boolean {
  if (!prev) return false;
  if (prev.medicalRecordCount != null && prev.medicalRecordCount > 0 && next.medicalRecords === 0) {
    return true;
  }
  if (prev.personCount != null && next.persons < prev.personCount) return true;
  const shrunk = (before: number, after: number) =>
    before > 0 && (after === 0 || (before >= 5 && after < before * 0.7));
  return shrunk(prev.documentCount, next.documents) || shrunk(prev.entityCount ?? 0, next.entities);
}

/**
 * Copiază meta-ul curent lângă o copie a manifestului. La un backup criptat, salt-ul
 * și verificatorul parolei stau DOAR în meta, care se suprascrie la fiecare upload:
 * fără copia lui, o copie criptată nu se mai poate deschide pe un telefon nou.
 */
async function copyMetaTo(path: string): Promise<void> {
  if (!(await cloudStorage.exists(META_PATH))) return;
  await cloudStorage.writeFile(path, await cloudStorage.readFile(META_PATH, 'utf8'), 'utf8');
}

/** Copiază manifestul curent din cloud în `snapshots/pre-shrink_<ts>.json` (text brut,
 *  deci merge și criptat), cu meta-ul în `pre-shrink-meta_<ts>.json`, și păstrează
 *  ultimele {@link PRE_SHRINK_KEEP}. */
async function preserveManifestBeforeShrink(): Promise<void> {
  if (!(await cloudStorage.exists(MANIFEST_PATH))) return;
  const text = await cloudStorage.readFile(MANIFEST_PATH, 'utf8');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await cloudStorage.writeFile(`${SNAPSHOTS_PREFIX}pre-shrink_${stamp}.json`, text, 'utf8');
  await copyMetaTo(`${SNAPSHOTS_PREFIX}pre-shrink-meta_${stamp}.json`);
  try {
    const files = (await cloudStorage.listDir(SNAPSHOTS_PREFIX))
      .filter(f => f.startsWith('pre-shrink_') && f.endsWith('.json'))
      .sort();
    for (const name of files.slice(0, Math.max(0, files.length - PRE_SHRINK_KEEP))) {
      await cloudStorage.deleteFile(`${SNAPSHOTS_PREFIX}${name}`);
      await cloudStorage.deleteFile(
        `${SNAPSHOTS_PREFIX}${name.replace('pre-shrink_', 'pre-shrink-meta_')}`
      );
    }
  } catch (e) {
    // Copia e făcută; o copie veche rămasă în plus nu e motiv să oprim backup-ul.
    console.warn('[cloudSync] pre-shrink cleanup failed:', e instanceof Error ? e.message : e);
  }
}

function isFromOtherDevice(meta: CloudManifestMeta, deviceId: string): boolean {
  return !!meta.deviceId && meta.deviceId !== deviceId;
}

/**
 * Backup-ul din iCloud e de pe alt telefon și n-a fost înlocuit de pe acesta (vezi
 * regula din `uploadManifestIfChanged`). Pentru mesajul de după „Backup acum".
 */
export async function isCloudBackupFromOtherDevice(): Promise<boolean> {
  const meta = await readCloudMeta();
  if (!meta) return false;
  return isFromOtherDevice(meta, (await getCloudState()).device_id);
}

export async function uploadManifestIfChanged(): Promise<boolean> {
  if (!(await cloudStorage.isAvailable())) return false;

  const encryptionEnabled = await getCloudEncryptionEnabled();
  if (encryptionEnabled) {
    await addEncryptionParamsToLegacyMeta();
  }

  const payload = await buildManifestPayload();
  // `exportDate` e ora curentă: inclus în hash, orice două upload-uri difereau, deci
  // „nimic schimbat → nu urca" nu funcționa (manifest re-urcat la fiecare ieșire din
  // aplicație, iar celălalt telefon vedea mereu un „backup mai nou").
  const canonical = buildCanonicalManifest({
    ...(payload as unknown as Record<string, unknown>),
    exportDate: null,
  });
  const hash = await hashManifestAsync(canonical);

  const state = await getCloudState();
  // Snapshot al meta-ului din cloud: comparat cu hash-ul local și folosit la rollback.
  // Un meta care există, dar nu poate fi citit (iCloud încă nu l-a adus pe telefon) NU
  // înseamnă „nu există backup”: nu știm ce am suprascrie.
  let previousMeta: CloudManifestMeta | null = null;
  let metaUnreadable = false;
  try {
    previousMeta = await readCloudMetaOrThrow();
  } catch {
    metaUnreadable = true;
  }
  // Criptarea tocmai oprită: fișierele se re-urcă necriptat, iar cele nerezolvate încă se
  // pot citi doar cu manifestul vechi (parola lui e în meta).
  if (!encryptionEnabled && previousMeta?.encrypted && (await hasFilesToReupload())) return false;
  // Fără modificări locale de la ultimul upload nu urcăm dacă iCloud are deja starea
  // asta SAU un backup făcut între timp de alt telefon (ar fi suprascris cu date mai
  // vechi; telefonul acesta îl vede ca „backup mai nou"). Un manifest șters din iCloud
  // se re-urcă. Cu modificări locale: last-write-wins, ca înainte.
  if (
    state.last_manifest_hash === hash &&
    previousMeta &&
    (previousMeta.hash === hash || isFromOtherDevice(previousMeta, state.device_id)) &&
    (await cloudStorage.exists(MANIFEST_PATH))
  ) {
    return false;
  }

  const json = JSON.stringify(payload);
  let payloadToWrite = json;
  let encrypted = false;
  if (encryptionEnabled) {
    const key = getSessionKey();
    if (!key) {
      throw new PasswordRequiredError('Parolă necesară pentru backup criptat');
    }
    payloadToWrite = await encryptString(json, key);
    encrypted = true;
  }
  const encryption = encrypted ? await getEncryptionParams() : null;

  const documentCount = payload.documents.length;
  // check-hardcoded-entities-disable-next-cluster
  const entityCount = [
    payload.persons,
    payload.properties,
    payload.vehicles,
    payload.cards,
    payload.animals,
    payload.companies,
  ].reduce((sum, list) => sum + list.length, 0);
  const fileCount =
    payload.documents.filter(d => d.file_path).length + payload.documentPages.length;
  const meta: CloudManifestMeta = {
    version: MANIFEST_VERSION,
    uploadedAt: Date.now(),
    hash,
    deviceId: state.device_id,
    encrypted,
    documentCount,
    fileCount,
    personCount: payload.persons.length,
    medicalRecordCount: payload.medicalRecords.length,
    entityCount,
    ...(encryption ? { encryption } : {}),
  };

  // Guard anti-pierdere: dacă starea locală e mult mai mică decât backup-ul din cloud,
  // păstrăm manifestul vechi ÎNAINTE să-l suprascriem. Dacă păstrarea eșuează, NU
  // suprascriem (mai bine un backup întârziat decât unul pierdut).
  if (
    metaUnreadable ||
    detectManifestShrink(previousMeta, {
      documents: documentCount,
      persons: payload.persons.length,
      medicalRecords: payload.medicalRecords.length,
      entities: entityCount,
    })
  ) {
    await preserveManifestBeforeShrink();
  }

  // Scriem META PRIMUL — mic, rapid, mai puțin probabil să eșueze. Dacă manifestul
  // eșuează după, alt device care citește în interval vede meta cu hash nou + manifest
  // vechi (inconsistent dar recuperabil la următorul refresh).
  try {
    await cloudStorage.writeFile(META_PATH, JSON.stringify(meta), 'utf8');
  } catch (e) {
    if (detectQuotaError(e)) {
      throw new CloudQuotaError();
    }
    throw e;
  }

  try {
    await cloudStorage.writeFile(MANIFEST_PATH, payloadToWrite, 'utf8');
  } catch (e) {
    // Best-effort rollback al meta-ului la valoarea anterioară, ca să nu rămână meta
    // pretinzând "există hash nou" cu manifest vechi pe disc.
    if (previousMeta) {
      try {
        await cloudStorage.writeFile(META_PATH, JSON.stringify(previousMeta), 'utf8');
      } catch (rollbackErr) {
        console.warn(
          '[cloudSync.uploadManifestIfChanged] meta rollback failed:',
          rollbackErr instanceof Error ? rollbackErr.message : rollbackErr
        );
      }
    }
    if (detectQuotaError(e)) {
      throw new CloudQuotaError();
    }
    throw e;
  }

  await setCloudState({
    last_manifest_hash: hash,
    last_manifest_uploaded_at: meta.uploadedAt,
  });

  return true;
}

/**
 * Backup-urile criptate urcate înainte ca meta să conțină `encryption` nu se pot
 * debloca pe un telefon nou. Completăm meta-ul o singură dată, fără parolă (salt-ul
 * și verificatorul stau în SecureStore) — DOAR dacă manifestul din cloud e exact
 * ultimul urcat de pe acest telefon. Schimbarea parolei anulează `last_manifest_hash`,
 * deci parametrii locali corespund garantat cheii cu care e criptat manifestul.
 * Best-effort: un eșec nu blochează upload-ul.
 */
async function addEncryptionParamsToLegacyMeta(): Promise<void> {
  try {
    const meta = await readCloudMeta();
    if (!meta?.encrypted || meta.encryption) return;
    const state = await getCloudState();
    if (meta.deviceId !== state.device_id || meta.hash !== state.last_manifest_hash) return;
    const encryption = await getEncryptionParams();
    if (!encryption) return;
    await cloudStorage.writeFile(META_PATH, JSON.stringify({ ...meta, encryption }), 'utf8');
  } catch (e) {
    console.warn(
      '[cloudSync.addEncryptionParamsToLegacyMeta] failed:',
      e instanceof Error ? e.message : e
    );
  }
}

export async function readCloudMeta(): Promise<CloudManifestMeta | null> {
  if (!(await cloudStorage.isAvailable())) return null;
  return readCloudMetaOrThrow().catch(() => null);
}

/** null = nu există; aruncă dacă există, dar nu poate fi citit. */
async function readCloudMetaOrThrow(): Promise<CloudManifestMeta | null> {
  if (!(await cloudStorage.exists(META_PATH))) return null;
  return JSON.parse(await cloudStorage.readFile(META_PATH, 'utf8')) as CloudManifestMeta;
}

/** Ca `readCloudMetaOrThrow`, cu un mesaj pentru utilizator când meta nu poate fi citit. */
export async function readCloudMetaForRestore(): Promise<CloudManifestMeta | null> {
  try {
    return await readCloudMetaOrThrow();
  } catch {
    // Fără meta nu știm dacă backup-ul e criptat: un manifest criptat citit ca text simplu ar
    // da o eroare de neînțeles.
    throw new Error(
      `Backup-ul din ${CLOUD_NAME} nu a putut fi citit. Verifică internetul și încearcă din nou.`
    );
  }
}

/** Fișiere urcate deja, care așteaptă să fie re-urcate (fără cele care nu mai pot fi). */
async function hasFilesToReupload(): Promise<boolean> {
  const row = await db.getFirstAsync<{ id: number }>(
    `SELECT id FROM pending_uploads
     WHERE uploaded_at IS NULL AND uploaded_remote_path IS NOT NULL
       AND (last_error IS NULL
            OR (last_error NOT LIKE 'Fișier prea mare%' AND last_error NOT LIKE 'Fișier lipsă%'))
     LIMIT 1`
  );
  return !!row;
}

/**
 * La pornirea criptării sau schimbarea parolei, manifestul pleacă înaintea fișierelor. Cu
 * ordinea inversă, o întrerupere lăsa fișiere criptate sub un manifest care nu știe de
 * criptare, iar restaurarea le scria pe disc ca poze stricate. Așa, cele rămase
 * necriptate se recunosc la restaurare (`openCloudFile`).
 */
async function uploadManifestBeforeEncryptedFiles(): Promise<void> {
  const [meta, params] = await Promise.all([readCloudMetaOrThrow(), getEncryptionParams()]);
  if (!meta || (meta.encrypted && meta.encryption?.salt === params?.salt)) return;
  await uploadManifestIfChanged();
}

// TODO(task-9): namespace remote paths by document_id if filenames ever collide.
// Today file_path is `documents/<UUID>.<ext>` so basename is collision-safe.
const FILES_PREFIX = `${CLOUD_ROOT}/files/`;
const MAX_ATTEMPTS = 5;
/** Numărul de fișiere procesate în paralel pentru upload și download. iCloud
 * Drive serializează intern oricum la un anumit nivel, dar 4 e un compromis bun
 * între latență și consum de memorie (4 × ~7MB base64 ~= 28MB la peak). */
const PARALLELISM = 4;

/**
 * Skip oversized files in upload (`processQueue`) AND download (`restoreFromCloud`).
 * Justification: base64 encoding of a 50 MB file is ~67 MB held in JS memory; large
 * media is the wrong fit for iCloud Documents anyway. Cap is intentionally generous
 * for typical document/photo backups.
 */
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function fileNameFromPath(relPath: string): string {
  return relPath.split('/').pop() ?? relPath;
}

/** Calea remote completă pentru o cale relativă structurată (sub files/). */
function remotePathForRel(remoteRel: string): string {
  return `${FILES_PREFIX}${remoteRel}`;
}

/**
 * Rezolvă calea relativă remote a unui fișier din fileMap-ul manifestului.
 * Pentru manifest v4, întoarce calea structurată (`<Entitate>/<TipDoc>/<filename>`).
 * Pentru v3 (sau fișiere absente din fileMap), fallback la basename-ul flat.
 * Funcție pură — testabilă fără I/O.
 */
export function resolveRemoteRel(fileMap: Record<string, string>, fileRel: string): string {
  return fileMap[fileRel] ?? fileNameFromPath(fileRel);
}

/**
 * Adaugă un fișier în coada de upload. Idempotent — re-enqueue resetează
 * `attempt_count` și `last_error` (`ON CONFLICT` pe `file_path`).
 *
 * @throws când scrierea în SQLite eșuează (rar — DB locală).
 */
export async function enqueueFileUpload(filePath: string): Promise<void> {
  if (!filePath) return;
  await db.runAsync(
    `INSERT INTO pending_uploads (file_path, attempt_count, created_at)
     VALUES (?, 0, ?)
     ON CONFLICT(file_path) DO UPDATE SET
       attempt_count = 0,
       last_error = NULL,
       uploaded_at = NULL,
       file_size = NULL,
       created_at = excluded.created_at`,
    [filePath, Date.now()]
  );
}

/**
 * Pregătește ÎNTREG backup-ul cloud pentru re-upload după o schimbare a stării de
 * criptare (activare, schimbare parolă, dezactivare). Face DOUĂ lucruri:
 *
 * 1. **Invalidează hash-ul manifestului** (`last_manifest_hash = null`) ca următorul
 *    `uploadManifestIfChanged` să re-urce manifestul + `meta.encrypted` chiar dacă
 *    DATELE nu s-au schimbat. Hash-ul e calculat pe manifestul plain (independent de
 *    criptare), deci fără invalidare dedup-ul ar sări upload-ul, iar `meta.encrypted`
 *    ar rămâne stale față de fișierele re-urcate → restore inconsistent.
 * 2. **Marchează pentru re-upload toate fișierele deja sincronizate** (`uploaded_at IS NOT NULL`):
 *    resetează `uploaded_at`, `attempt_count`, `last_error` ca `processQueue` (care urcă
 *    doar rândurile cu `uploaded_at IS NULL`) să le re-urce cu noua stare. Fără asta,
 *    fișierele urcate înainte rămân cu criptarea veche (plaintext la activare / cheia veche
 *    la schimbare parolă), incompatibile cu noul `meta.encrypted`.
 *
 * `uploaded_remote_path` NU e resetat intenționat: dacă entitatea nu a fost redenumită,
 * calea remote structurată rămâne aceeași și re-upload-ul SUPRASCRIE fișierul vechi la
 * aceeași cale (fără orfani). Dacă a fost redenumită, `processOne` grace-șterge calea veche
 * (logica existentă move-on-rename).
 *
 * @returns numărul de fișiere marcate pentru re-upload (manifestul se re-urcă mereu).
 * @throws când scrierea în SQLite eșuează.
 */
export async function markCloudBackupForReupload(): Promise<number> {
  await setCloudState({ last_manifest_hash: null });
  const result = await db.runAsync(
    `UPDATE pending_uploads
       SET uploaded_at = NULL, attempt_count = 0, last_error = NULL
     WHERE uploaded_at IS NOT NULL`
  );
  return result.changes ?? 0;
}

/**
 * Numărul de snapshot-uri ulterioare pentru care păstrăm un fișier în iCloud
 * după ce a fost șters din aplicație. Permite recovery dintr-un snapshot mai vechi
 * (care încă referă fișierul). Ștergerea efectivă se face în `maybeSnapshot`.
 */
const DELETE_GRACE_SNAPSHOTS = 2;

/**
 * Scoate un fișier din coada de upload și amână ștergerea din iCloud cu
 * `DELETE_GRACE_SNAPSHOTS` snapshot-uri. Fișierul e adăugat în
 * `cloud_pending_deletes`; ștergerea efectivă se face când contorul ajunge la 0
 * (vezi `maybeSnapshot`). Astfel un snapshot care referă fișierul rămâne
 * recuperabil pentru încă 2 cicluri de snapshot.
 *
 * Excepție: dacă cloud-ul e momentan indisponibil sau nu există manifest cloud,
 * doar dequeue local — fișierul nu există încă remote.
 *
 * @throws când scrierea în SQLite eșuează.
 */
/** Programează ștergerea unei căi remote (sub files/) cu grace period. */
async function enqueueRemoteGraceDelete(filePath: string, remoteRel: string): Promise<void> {
  await db.runAsync(
    `INSERT INTO cloud_pending_deletes (file_path, queued_at, snapshots_remaining, remote_rel)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(file_path) DO UPDATE SET
       queued_at = excluded.queued_at,
       snapshots_remaining = excluded.snapshots_remaining,
       remote_rel = excluded.remote_rel`,
    [filePath, Date.now(), DELETE_GRACE_SNAPSHOTS, remoteRel]
  );
}

export async function dequeueFileDelete(filePath: string): Promise<void> {
  if (!filePath) return;
  const existing = await db.getFirstAsync<{ uploaded_remote_path: string | null }>(
    'SELECT uploaded_remote_path FROM pending_uploads WHERE file_path = ?',
    [filePath]
  );
  await db.runAsync('DELETE FROM pending_uploads WHERE file_path = ?', [filePath]);
  if (!(await cloudStorage.isAvailable())) return;
  const remoteRel = existing?.uploaded_remote_path ?? fileNameFromPath(filePath);
  const remote = remotePathForRel(remoteRel);
  try {
    if (!(await cloudStorage.exists(remote))) return;
  } catch {
    // Fără internet nu aflăm dacă e în cloud; dacă fusese urcat, ștergerea rămâne programată.
    if (!existing?.uploaded_remote_path) return;
  }
  await enqueueRemoteGraceDelete(filePath, remoteRel);
}

/**
 * Decrementează contorul pentru toate fișierele aflate în grace period și șterge
 * efectiv din iCloud cele care au atins 0. Apelată după fiecare snapshot reușit.
 *
 * Erorile per-fișier (ex. iCloud temporar indisponibil) sunt înghițite — rândul
 * rămâne în tabel cu contor 0 și va fi reîncercat la următorul snapshot. Nu
 * decrementăm sub 0 ca să nu acumulăm valori negative dacă cleanup-ul eșuează
 * repetitiv.
 */
async function processPendingDeletes(): Promise<void> {
  if (!(await cloudStorage.isAvailable())) return;
  await db.runAsync(
    `UPDATE cloud_pending_deletes
     SET snapshots_remaining = snapshots_remaining - 1
     WHERE snapshots_remaining > 0`
  );
  const due = await db.getAllAsync<{ file_path: string; remote_rel: string | null }>(
    'SELECT file_path, remote_rel FROM cloud_pending_deletes WHERE snapshots_remaining <= 0'
  );
  for (const row of due) {
    const remoteRel = row.remote_rel ?? fileNameFromPath(row.file_path);
    const remote = remotePathForRel(remoteRel);
    try {
      // Calea poate fi refolosită între timp (poza nouă a mașinii, un document recuperat
      // din ZIP): atunci acolo e fișierul curent, nu cel șters.
      const reused = await db.getFirstAsync<{ id: number }>(
        'SELECT id FROM pending_uploads WHERE uploaded_at IS NOT NULL AND uploaded_remote_path = ? LIMIT 1',
        [remoteRel]
      );
      if (!reused) await cloudStorage.deleteFile(remote);
      await db.runAsync('DELETE FROM cloud_pending_deletes WHERE file_path = ?', [row.file_path]);
    } catch (e) {
      console.warn(
        '[cloudSync.processPendingDeletes] delete failed:',
        row.file_path,
        e instanceof Error ? e.message : e
      );
    }
  }
}

/**
 * Auto-vindecare: orice `file_path` referit din `documents`, `document_pages` sau
 * `vehicles.photo_uri` care NU e deja în `pending_uploads` se adaugă cu
 * `attempt_count = 0`. Apelată la începutul `processQueue` pentru a recupera
 * fișiere care au „scăpat" la creare (cloud dezactivat la moment, bug istoric,
 * import care nu re-enqueue-iește etc.).
 *
 * `INSERT OR IGNORE` păstrează rândurile existente (UNIQUE pe file_path) —
 * nu resetează attempt_count pentru cele deja procesate sau în retry.
 *
 * Erorile sunt înghițite (best-effort) — schimbări de schemă sau coloane
 * lipsă nu trebuie să blocheze procesarea cozii existente.
 */
async function reconcilePendingUploads(): Promise<void> {
  const sql = `
    INSERT OR IGNORE INTO pending_uploads (file_path, attempt_count, created_at)
    SELECT file_path, 0, ? FROM (
      SELECT file_path FROM documents WHERE file_path IS NOT NULL AND file_path != ''
      UNION
      SELECT file_path FROM document_pages WHERE file_path IS NOT NULL AND file_path != ''
      UNION
      SELECT photo_uri AS file_path FROM vehicles WHERE photo_uri IS NOT NULL AND photo_uri != ''
    )
  `;
  try {
    await db.runAsync(sql, [Date.now()]);
  } catch (e) {
    console.warn('[cloudSync.reconcilePendingUploads] failed:', e instanceof Error ? e.message : e);
  }
  try {
    await db.runAsync(
      `UPDATE pending_uploads SET attempt_count = 0
       WHERE uploaded_at IS NULL
         AND attempt_count >= ?
         AND (last_error IS NULL
              OR (last_error NOT LIKE 'Fișier prea mare%'
                  AND last_error NOT LIKE 'Fișier lipsă%'))`,
      [MAX_ATTEMPTS]
    );
  } catch (e) {
    console.warn(
      '[cloudSync.reconcilePendingUploads] reset stuck failed:',
      e instanceof Error ? e.message : e
    );
  }
}

/**
 * Migrare one-time (spec 2026-06-05): fișierele urcate înainte de structurare au
 * `uploaded_remote_path` NULL și stau flat (`files/<uuid>.ext`). Le marcăm cu
 * locația flat curentă + `uploaded_at = NULL` ca next `processQueue` să le re-urce
 * la calea structurată și să grace-șteargă cea flat. Idempotentă: rulează doar
 * pentru rânduri uploaded fără remote path cunoscut.
 */
async function rehomeFlatFilesIfNeeded(): Promise<void> {
  const rows = await db.getAllAsync<{ id: number; file_path: string }>(
    'SELECT id, file_path FROM pending_uploads WHERE uploaded_at IS NOT NULL AND uploaded_remote_path IS NULL'
  );
  for (const r of rows) {
    await db.runAsync(
      'UPDATE pending_uploads SET uploaded_remote_path = ?, uploaded_at = NULL WHERE id = ?',
      [fileNameFromPath(r.file_path), r.id]
    );
  }
}

/**
 * Detectează fișiere deja sincronizate a căror cale structurată curentă diferă de
 * locația reală (entitate redenumită / tip schimbat) și le re-queue-iește pentru
 * mutare. `uploaded_remote_path` rămâne locația veche → `processOne` o grace-șterge
 * după re-upload la noua cale. Folosește `structuredMap` deja construit (ieftin).
 */
export async function reconcileRenamedFiles(structuredMap: Record<string, string>): Promise<void> {
  const rows = await db.getAllAsync<{
    id: number;
    file_path: string;
    uploaded_remote_path: string;
  }>(
    'SELECT id, file_path, uploaded_remote_path FROM pending_uploads WHERE uploaded_at IS NOT NULL AND uploaded_remote_path IS NOT NULL'
  );
  for (const r of rows) {
    const target = structuredMap[toRelativePath(r.file_path)];
    if (target && target !== r.uploaded_remote_path) {
      await db.runAsync('UPDATE pending_uploads SET uploaded_at = NULL WHERE id = ?', [r.id]);
    }
  }
}

/**
 * Pe Android contul Google se poate schimba, iar folderul se poate șterge din Drive: „urcat”
 * din coada locală s-ar referi atunci la fișiere care nu mai sunt acolo, iar backup-ul ar
 * rămâne fără poze. Alt folder decât ultima dată → totul se urcă din nou.
 */
async function reuploadIfCloudFolderChanged(): Promise<void> {
  const folderId = await cloudStorage.rootFolderId(CLOUD_ROOT);
  if (!folderId) return;
  const previous = await getCloudFolderId();
  if (previous === folderId) return;
  if (previous) {
    await db.runAsync(
      `UPDATE pending_uploads
         SET uploaded_at = NULL, uploaded_remote_path = NULL, attempt_count = 0, last_error = NULL
       WHERE uploaded_at IS NOT NULL OR uploaded_remote_path IS NOT NULL`
    );
    await db.runAsync('DELETE FROM cloud_pending_deletes');
    await setCloudState({ last_manifest_hash: null });
  }
  await setCloudFolderId(folderId);
}

export interface BackupProgress {
  phase: 'files' | 'manifest' | 'snapshot' | 'done';
  /** Câte fișiere au fost procesate (urcate sau sărite). */
  current: number;
  /** Câte fișiere sunt în lot. 0 când nu sunt fișiere de procesat. */
  total: number;
  /** Bytes urcați (cumulat). */
  bytesDone: number;
  /** Bytes totali estimați (din `pending_uploads.file_size` + stat la nevoie). */
  bytesTotal: number;
}

/**
 * Procesează coada în paralel (chunk-uri de `PARALLELISM`): citește pending rows
 * cu `uploaded_at IS NULL AND attempt_count < MAX_ATTEMPTS`, urcă base64 în iCloud.
 * Per-rând: succes → `UPDATE uploaded_at = now`; eroare → bump `attempt_count` + `last_error`.
 *
 * **Important — fix root cause re-upload:** după upload reușit NU mai facem
 * `DELETE`, ci păstrăm rândul cu `uploaded_at` setat. Reconcile (`INSERT OR IGNORE`)
 * nu va re-adăuga rândul, deci fișierul nu se re-uploadează la următorul ciclu.
 * Re-upload se întâmplă doar când fișierul e modificat (enqueueFileUpload resetează
 * `uploaded_at = NULL`).
 *
 * Înainte de procesare apelează `reconcilePendingUploads` ca să recupereze
 * fișiere care nu sunt în coadă dar sunt referite din DB.
 *
 * `onProgress` (opțional) e apelat după FIECARE fișier procesat, cu cumulative
 * `current` și `bytesDone`. Eșecuri raportează cu fișierul numărat în `current`
 * (nu rămân blocate pe progres).
 *
 * @throws când SELECT-ul inițial eșuează sau când UPDATE-ul de bookkeeping
 *   pentru un eșec nu poate fi scris (ambele indică o problemă cu SQLite).
 */
export async function processQueue(onProgress?: (p: BackupProgress) => void): Promise<void> {
  if (!(await cloudStorage.isAvailable())) return;

  await reuploadIfCloudFolderChanged();
  await reconcilePendingUploads();
  await rehomeFlatFilesIfNeeded(); // flat legacy → marchează cu basename flat
  const structuredMap = await buildStructuredFileMap();
  await reconcileRenamedFiles(structuredMap); // rename → reset uploaded_at pe mismatch

  const encryptionEnabled = await getCloudEncryptionEnabled();
  const pending = await db.getAllAsync<{
    id: number;
    file_path: string;
    attempt_count: number;
    file_size: number | null;
    uploaded_remote_path: string | null;
  }>(
    `SELECT id, file_path, attempt_count, file_size, uploaded_remote_path FROM pending_uploads
     WHERE uploaded_at IS NULL AND attempt_count < ?
     ORDER BY id ASC`,
    [MAX_ATTEMPTS]
  );

  if (pending.length === 0) {
    onProgress?.({ phase: 'files', current: 0, total: 0, bytesDone: 0, bytesTotal: 0 });
    return;
  }

  if (encryptionEnabled && isSessionUnlocked()) await uploadManifestBeforeEncryptedFiles();

  // Pre-stat fișierele care nu au file_size cache-uit, ca bytesTotal să fie
  // realist de la primul tick. info.exists e cheap pe FS local.
  const stats = await Promise.all(
    pending.map(async row => {
      if (typeof row.file_size === 'number' && row.file_size > 0) {
        return { id: row.id, size: row.file_size };
      }
      try {
        const info = await FileSystem.getInfoAsync(toFileUri(row.file_path));
        const size = info.exists && 'size' in info && typeof info.size === 'number' ? info.size : 0;
        if (size > 0) {
          await db.runAsync('UPDATE pending_uploads SET file_size = ? WHERE id = ?', [
            size,
            row.id,
          ]);
        }
        return { id: row.id, size };
      } catch {
        return { id: row.id, size: 0 };
      }
    })
  );
  const sizeById = new Map(stats.map(s => [s.id, s.size]));
  const bytesTotal = stats.reduce((sum, s) => sum + s.size, 0);

  let processed = 0;
  let bytesDone = 0;
  const total = pending.length;
  const emitProgress = () =>
    onProgress?.({ phase: 'files', current: processed, total, bytesDone, bytesTotal });
  emitProgress();

  const processOne = async (row: (typeof pending)[number]): Promise<void> => {
    const fileSize = sizeById.get(row.id) ?? 0;
    try {
      const localUri = toFileUri(row.file_path);
      const info = await FileSystem.getInfoAsync(localUri);
      if (!info.exists && !(encryptionEnabled && !isSessionUnlocked())) {
        // O restaurare care n-a apucat să-l descarce: îl aducem acum din iCloud.
        const rel = structuredMap[toRelativePath(row.file_path)] ?? fileNameFromPath(row.file_path);
        const outcome = await downloadCloudFile(
          row.file_path,
          rel,
          encryptionEnabled ? getSessionKey() : null
        );
        if (outcome === 'ok') {
          await db.runAsync(
            'UPDATE pending_uploads SET uploaded_at = ?, uploaded_remote_path = ?, last_error = NULL WHERE id = ?',
            [Date.now(), rel, row.id]
          );
          emit('documents:changed');
        } else if (outcome === 'missing') {
          await db.runAsync(
            'UPDATE pending_uploads SET attempt_count = ?, last_error = ? WHERE id = ?',
            [MAX_ATTEMPTS, 'Fișier lipsă de pe disk', row.id]
          );
        } else {
          await db.runAsync(
            'UPDATE pending_uploads SET attempt_count = attempt_count + 1, last_error = ? WHERE id = ?',
            [`Descărcarea din ${CLOUD_NAME} a eșuat`, row.id]
          );
        }
        return;
      }
      if ('size' in info && typeof info.size === 'number' && info.size > MAX_FILE_BYTES) {
        await db.runAsync(
          'UPDATE pending_uploads SET attempt_count = ?, last_error = ? WHERE id = ?',
          [
            MAX_ATTEMPTS,
            `Fișier prea mare (${Math.round(info.size / 1024 / 1024)} MB > limită ${MAX_FILE_BYTES / 1024 / 1024} MB)`,
            row.id,
          ]
        );
        return;
      }
      if (encryptionEnabled && !isSessionUnlocked()) {
        // BUG FIX: incrementăm attempt_count ca să nu rămână blocat în coadă
        // la nesfârșit dacă userul nu deblochează niciodată sesiunea.
        await db.runAsync(
          'UPDATE pending_uploads SET attempt_count = attempt_count + 1, last_error = ? WHERE id = ?',
          ['Parolă necesară', row.id]
        );
        return;
      }
      let base64 = await FileSystem.readAsStringAsync(localUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (encryptionEnabled) {
        const key = getSessionKey();
        if (!key) {
          await db.runAsync(
            'UPDATE pending_uploads SET attempt_count = attempt_count + 1, last_error = ? WHERE id = ?',
            ['Parolă necesară', row.id]
          );
          return;
        }
        base64 = await encryptBase64(base64, key);
      }
      const targetRel =
        structuredMap[toRelativePath(row.file_path)] ?? fileNameFromPath(row.file_path);
      const remote = remotePathForRel(targetRel);
      await cloudStorage.writeFile(remote, base64, 'base64');
      // Move-on-rename: dacă fișierul era la altă cale remote, programează ștergerea celei vechi.
      if (row.uploaded_remote_path && row.uploaded_remote_path !== targetRel) {
        await enqueueRemoteGraceDelete(row.file_path, row.uploaded_remote_path);
      }
      await db.runAsync(
        'UPDATE pending_uploads SET uploaded_at = ?, uploaded_remote_path = ?, last_error = NULL, file_size = ? WHERE id = ?',
        [Date.now(), targetRel, fileSize || null, row.id]
      );
    } catch (e) {
      const isQuota = detectQuotaError(e);
      const message = isQuota
        ? `${CLOUD_NAME} plin — fișierul nu a putut fi sincronizat`
        : e instanceof Error
          ? e.message
          : 'Eroare necunoscută';
      await db.runAsync(
        'UPDATE pending_uploads SET attempt_count = attempt_count + 1, last_error = ? WHERE id = ?',
        [message, row.id]
      );
      if (isQuota) {
        // Re-aruncăm ca să oprim restul lotului — orice fișier următor va eșua oricum.
        // Apelantul (backupNow / hook) prinde și convertește la CloudQuotaError.
        throw e;
      }
    } finally {
      processed += 1;
      bytesDone += fileSize;
      emitProgress();
    }
  };

  // Procesare în chunk-uri paralele. Folosim allSettled ca un eșec într-un chunk
  // să nu blocheze restul; oricum erorile sunt persistate în `last_error`.
  // Excepție: dacă apare o eroare de quota plină într-un chunk, abandonăm tot
  // lotul și aruncăm CloudQuotaError ca apelantul să afișeze banner-ul.
  for (let i = 0; i < pending.length; i += PARALLELISM) {
    const chunk = pending.slice(i, i + PARALLELISM);
    const results = await Promise.allSettled(chunk.map(processOne));
    for (const r of results) {
      if (r.status === 'rejected' && detectQuotaError(r.reason)) {
        throw new CloudQuotaError();
      }
    }
  }
}

export {
  getPendingCount,
  getFailedCount,
  getPendingBytes,
  getLocalDbSizeBytes,
} from './cloud/stats';

const SNAPSHOTS_PREFIX = `${CLOUD_ROOT}/snapshots/`;

const FREQUENCY_MS: Record<SnapshotFrequency, number> = {
  off: Number.POSITIVE_INFINITY,
  daily: 24 * 60 * 60 * 1000,
  every3days: 3 * 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
  monthly: 30 * 24 * 60 * 60 * 1000,
};

function todaySnapshotName(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `manifest_${y}-${m}-${day}.json`;
}

/** `manifest_<zi>.json` → `meta_<zi>.json` (nu intră în `listSnapshots`). */
function snapshotMetaName(snapshotName: string): string {
  return snapshotName.replace(/^manifest_/, 'meta_');
}

/**
 * Dacă a trecut intervalul corespunzător `frequency` de la ultimul snapshot,
 * copiază `manifest.json` curent în `snapshots/manifest_YYYY-MM-DD.json` și
 * rulează cleanup pentru retenție. Skip dacă `frequency === 'off'`, iCloud
 * indisponibil, sau manifestul nu există încă.
 *
 * La prima rulare (`last_snapshot_at === null`) snapshot-ul SE FACE — operatorul
 * `&&` scurt-circuitează verificarea de interval. Dacă în aceeași zi se apelează
 * de mai multe ori după ce intervalul a expirat, fișierul curent se suprascrie
 * (același nume `manifest_YYYY-MM-DD.json`).
 *
 * @returns true dacă a făcut snapshot, false dacă a sărit.
 * @throws când iCloud devine indisponibil între `isAvailable()` și read/write,
 *   sau când scrierea în SQLite (`last_snapshot_at`) eșuează.
 */
export async function maybeSnapshot(
  frequency: SnapshotFrequency,
  retention: number
): Promise<boolean> {
  if (frequency === 'off') return false;
  if (!(await cloudStorage.isAvailable())) return false;
  if (!(await cloudStorage.exists(MANIFEST_PATH))) return false;

  const state = await getCloudState();
  const interval = FREQUENCY_MS[frequency];
  const now = Date.now();
  if (state.last_snapshot_at && now - state.last_snapshot_at < interval) {
    return false;
  }

  const manifestText = await cloudStorage.readFile(MANIFEST_PATH, 'utf8');
  const snapshotName = todaySnapshotName();
  await cloudStorage.writeFile(`${SNAPSHOTS_PREFIX}${snapshotName}`, manifestText, 'utf8');
  await copyMetaTo(`${SNAPSHOTS_PREFIX}${snapshotMetaName(snapshotName)}`);

  await setCloudState({ last_snapshot_at: now });

  await cleanupSnapshots(retention);

  // Ștergerile amânate (vezi dequeueFileDelete) se procesează după ce snapshot-ul
  // tocmai luat e persistat — astfel fișierele dintr-un document șters azi rămân
  // disponibile pentru încă DELETE_GRACE_SNAPSHOTS cicluri.
  await processPendingDeletes();

  return true;
}

async function cleanupSnapshots(retention: number): Promise<void> {
  const safeRetention = Math.max(1, retention); // never delete the snapshot we just took
  const files = await cloudStorage.listDir(SNAPSHOTS_PREFIX);
  const snapshots = files
    .filter(f => f.startsWith('manifest_') && f.endsWith('.json'))
    .sort()
    .reverse();
  const toDelete = snapshots.slice(safeRetention);
  for (const name of toDelete) {
    await cloudStorage.deleteFile(`${SNAPSHOTS_PREFIX}${name}`);
    await cloudStorage.deleteFile(`${SNAPSHOTS_PREFIX}${snapshotMetaName(name)}`);
  }
}

/**
 * Listează toate snapshot-urile (`manifest_*.json`) din `snapshots/`,
 * ordonate descrescător (cel mai nou primul). Returnează array gol dacă
 * folder-ul nu există sau iCloud e indisponibil.
 */
export async function listSnapshots(): Promise<string[]> {
  const files = await cloudStorage.listDir(SNAPSHOTS_PREFIX);
  return files
    .filter(f => f.startsWith('manifest_') && f.endsWith('.json'))
    .sort()
    .reverse();
}

/** Directorul local pentru snapshot-uri de siguranță pre-restore (JSON, fără binare). */
const PRE_RESTORE_DIR = `${FileSystem.documentDirectory}backups`;
/** Câte snapshot-uri pre-restore păstrăm local. */
const PRE_RESTORE_KEEP = 3;

/**
 * Serializează manifestul LOCAL curent (echivalentul buildManifestPayload, fără
 * fișiere binare) într-un fișier `backups/pre-restore-<ISO>.json` ÎNAINTE de wipe.
 * Oferă o cale de recuperare dacă restore-ul din cloud aduce date greșite/parțiale.
 *
 * Best-effort: orice eșec e logat și NU blochează restore-ul. Păstrăm ultimele
 * {@link PRE_RESTORE_KEEP} snapshot-uri, ștergându-le pe cele mai vechi.
 */
async function writePreRestoreSnapshot(): Promise<void> {
  try {
    const localPayload = await buildManifestPayload();
    await FileSystem.makeDirectoryAsync(PRE_RESTORE_DIR, { intermediates: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await FileSystem.writeAsStringAsync(
      `${PRE_RESTORE_DIR}/pre-restore-${stamp}.json`,
      JSON.stringify(localPayload),
      { encoding: FileSystem.EncodingType.UTF8 }
    );
    const files = await FileSystem.readDirectoryAsync(PRE_RESTORE_DIR);
    const snapshots = files.filter(f => f.startsWith('pre-restore-') && f.endsWith('.json')).sort(); // ISO timestamp în nume → ordine cronologică
    const toDelete = snapshots.slice(0, Math.max(0, snapshots.length - PRE_RESTORE_KEEP));
    for (const name of toDelete) {
      try {
        await FileSystem.deleteAsync(`${PRE_RESTORE_DIR}/${name}`, { idempotent: true });
      } catch {
        // ștergerea unui snapshot vechi nu blochează nimic
      }
    }
  } catch (e) {
    console.warn(
      '[cloudSync.restore] pre-restore snapshot failed:',
      e instanceof Error ? e.message : e
    );
  }
}

export interface RestoreProgress {
  phase: 'manifest' | 'files' | 'apply' | 'done';
  current: number;
  total: number;
  /** Bytes descărcați (cumulat). 0 înainte de faza `files`. */
  bytesDone: number;
  /** Bytes totali estimați pentru faza `files`. */
  bytesTotal: number;
}

export interface RestoreResult {
  documentCount: number;
  fileCount: number;
  /** Fișiere din iCloud care nu s-au putut descărca; se reîncearcă la sincronizare. */
  failedFiles: number;
  /** Fișiere pe care backup-ul le menționează, dar care nu sunt în iCloud. */
  missingFiles: number;
  /** Înregistrări din backup care nu au putut fi salvate. */
  errors: string[];
}

export interface RestoreEstimate {
  /** Mărimea manifestului în bytes (cca 1-10 KB pentru manifeste mici). */
  manifestBytes: number;
  /** Suma mărimilor fișierelor remote care vor fi descărcate. */
  filesBytes: number;
  /** Numărul de fișiere care vor fi descărcate. */
  fileCount: number;
  /** `true` dacă backup-ul e criptat. */
  encrypted: boolean;
}

function asArray<T = unknown>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/**
 * Derivă cheia backup-ului din iCloud dintr-o parolă, folosind parametrii din meta
 * (merge pe un telefon nou). Pentru meta vechi, fără parametri, cade pe setup-ul
 * local. Nu setează cheia de sesiune: ea devine cheia telefonului abia după o
 * restaurare reușită (altfel upload-urile ar cripta cu o cheie pe care meta n-o
 * descrie).
 *
 * @throws „Parolă incorectă" sau un mesaj explicit când parametrii lipsesc.
 */
export async function unlockCloudBackupKey(password: string): Promise<Uint8Array> {
  const meta = await readCloudMeta();
  const params = meta?.encryption ?? (await getEncryptionParams());
  if (!params) {
    throw new Error(
      'Backup-ul a fost criptat de o versiune mai veche a aplicației și nu poate fi deschis pe acest telefon. Deschide Dosar pe telefonul de pe care a fost făcut, apoi încearcă din nou.'
    );
  }
  return unlockWithParams(password, params);
}

/**
 * Cheia cu care se citește un backup criptat: cea primită explicit (după
 * `unlockCloudBackupKey`), altfel cheia de sesiune — dar numai dacă parola
 * locală e aceeași cu a backup-ului (alt telefon poate fi schimbat-o).
 *
 * @throws `PasswordRequiredError` când nu există o cheie potrivită.
 */
async function resolveBackupKey(
  meta: CloudManifestMeta,
  key: Uint8Array | undefined
): Promise<Uint8Array> {
  if (key) return key;
  const session = getSessionKey();
  if (session) {
    const local = meta.encryption ? await getEncryptionParams() : null;
    if (
      !meta.encryption ||
      (local?.salt === meta.encryption.salt && local.verify === meta.encryption.verify)
    ) {
      return session;
    }
  }
  throw new PasswordRequiredError('Parolă necesară pentru restaurare backup criptat');
}

/**
 * Estimează mărimea backup-ului din iCloud înainte de restore. Citește meta +
 * manifest, apoi face `stat` paralel pentru toate fișierele remote.
 *
 * @param key cheia backup-ului din `unlockCloudBackupKey`; implicit cheia de sesiune.
 * @throws când iCloud e indisponibil sau manifestul lipsește.
 * @throws `PasswordRequiredError` dacă backup-ul e criptat și nu există o cheie potrivită.
 */
export async function estimateRestoreSize(key?: Uint8Array): Promise<RestoreEstimate> {
  if (!(await cloudStorage.isAvailable())) {
    throw new Error(`${CLOUD_NAME} nu este disponibil`);
  }
  if (!(await cloudStorage.exists(MANIFEST_PATH))) {
    throw new Error(`Nu există backup în ${CLOUD_NAME}`);
  }

  const meta = await readCloudMetaForRestore();
  const isEncrypted = meta?.encrypted === true;
  const sessionKey = meta && isEncrypted ? await resolveBackupKey(meta, key) : null;

  const manifestBytes = await cloudStorage.fileSize(MANIFEST_PATH).catch(() => 0);
  const manifestRaw = await cloudStorage.readFile(MANIFEST_PATH, 'utf8');
  let manifestText = manifestRaw;
  if (isEncrypted && sessionKey) {
    try {
      manifestText = await decryptString(manifestRaw, sessionKey);
    } catch {
      throw new PasswordRequiredError('Parola pare incorectă. Manifestul nu poate fi decriptat.');
    }
  }
  const payload = JSON.parse(manifestText) as Record<string, unknown>;
  const manifestFileMap = (payload.fileMap as Record<string, string> | undefined) ?? {};
  const fileNames = collectFileNamesFromPayload(payload);

  // Paralelizăm stat-urile în chunk-uri ca să nu trimitem zeci de cereri concurent.
  let filesBytes = 0;
  for (let i = 0; i < fileNames.length; i += PARALLELISM) {
    const chunk = fileNames.slice(i, i + PARALLELISM);
    const sizes = await Promise.all(
      chunk.map(async f => {
        try {
          const remote = remotePathForRel(resolveRemoteRel(manifestFileMap, f));
          if (!(await cloudStorage.exists(remote))) return 0;
          return await cloudStorage.fileSize(remote);
        } catch {
          return 0;
        }
      })
    );
    filesBytes += sizes.reduce((sum, s) => sum + s, 0);
  }

  return {
    manifestBytes,
    filesBytes,
    fileCount: fileNames.length,
    encrypted: isEncrypted,
  };
}

/**
 * Conținutul în clar al unui fișier din iCloud; null dacă nu se poate deschide cu cheia dată.
 * Cât se re-urcă fișierele după pornirea sau oprirea criptării, unele sunt încă în clar
 * sub un manifest criptat: se recunosc după conținut.
 */
async function openCloudFile(base64: string, key: Uint8Array | null): Promise<string | null> {
  if (!key) return base64;
  try {
    return await decryptToBase64(base64, key);
  } catch {
    // 1368 de caractere base64 = primii 1026 de octeți.
    return sniffFileExtension(base64ToBytes(base64.slice(0, 1368))) ? base64 : null;
  }
}

/** Aduce un fișier din iCloud la calea lui locală. `missing` = nu e în iCloud. */
async function downloadCloudFile(
  fileRel: string,
  remoteRel: string,
  key: Uint8Array | null
): Promise<'ok' | 'missing' | 'failed'> {
  const remote = remotePathForRel(remoteRel);
  try {
    if (!(await cloudStorage.exists(remote))) return 'missing';
    const base64 = await openCloudFile(await cloudStorage.readFile(remote, 'base64'), key);
    if (base64 === null) return 'failed';
    const localUri = toFileUri(fileRel);
    await FileSystem.makeDirectoryAsync(localUri.substring(0, localUri.lastIndexOf('/')), {
      intermediates: true,
    });
    await FileSystem.writeAsStringAsync(localUri, base64, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return 'ok';
  } catch (e) {
    console.warn('[cloudSync] descărcare eșuată:', fileRel, e instanceof Error ? e.message : e);
    return 'failed';
  }
}

// Set deduplicates because a document and its page may legitimately share
// the same `file_path` in legacy data; we don't want to download twice.
function collectFileNamesFromPayload(payload: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const add = (path: string | undefined) => {
    // O cale care nu e de document (în afara folderelor aplicației) nu se descarcă.
    if (path && safeImportPath(path)) out.add(path);
  };
  for (const d of asArray<{ file_path?: string }>(payload.documents)) add(d.file_path);
  for (const p of asArray<{ file_path?: string }>(payload.documentPages)) add(p.file_path);
  for (const v of asArray<{ photo_uri?: string }>(payload.vehicles)) add(v.photo_uri);
  return Array.from(out);
}

/**
 * Restaurează aplicația din backup-ul iCloud: descarcă manifest + fișiere, apoi
 * apelează `applyManifest({ wipeFirst: true })` într-o tranzacție atomică.
 *
 * Pași raportați prin `onProgress`: `manifest` → `files` → `apply` → `done`.
 *
 * Erorile per-fișier (rețea, lipsă remote) nu opresc restore-ul: sunt numărate în
 * rezultat, iar apelantul le arată. Eșecul în `applyManifest` rollback-uiește tranzacția
 * și DB-ul rămâne în starea anterioară.
 *
 * La final șterge `pending_uploads` în întregime — restore-ul este sursa
 * autoritară, nu vrem re-upload pentru fișiere tocmai descărcate.
 *
 * Dacă `applyManifest` eșuează, fișierele descărcate rămân pe disc (vor fi
 * sărite la următoarea încercare via `!localInfo.exists`). Cleanup pentru
 * orfani după un eșec definitiv este TBD într-o iterație ulterioară.
 *
 * Dacă `meta.encrypted === true` și nu există o cheie potrivită, aruncă
 * `PasswordRequiredError` înainte de orice modificare. Apelantul cere parola,
 * apelează `unlockCloudBackupKey`, apoi reîncearcă cu cheia primită.
 *
 * După aplicare, telefonul preia starea de criptare a backup-ului: flag-ul din
 * `meta.encrypted`, iar pentru un backup criptat parametrii din meta și cheia de
 * sesiune — altfel următorul upload ar scrie un manifest necriptat peste fișiere
 * criptate.
 *
 * @param key cheia backup-ului din `unlockCloudBackupKey`; implicit cheia de sesiune.
 * @throws `PasswordRequiredError` când backup-ul e criptat și nu există o cheie potrivită,
 *   sau când decriptarea manifestului eșuează (parolă greșită).
 * @throws când iCloud nu este disponibil, manifestul lipsește, versiunea e mai
 *   nouă decât suportă app-ul, sau `applyManifest` eșuează (transaction rollback).
 */
export async function restoreFromCloud(
  onProgress?: (p: RestoreProgress) => void,
  key?: Uint8Array
): Promise<RestoreResult> {
  // Toată restaurarea (descărcarea durează minute, apoi aplicarea și preluarea
  // criptării) e o fereastră de import: upload-ul din fundal (`useCloudBackup`) și
  // sync-ul de partajare nu pornesc. Altfel starea de dinainte de restaurare putea
  // suprascrie backup-ul care se restaurează, iar pe un telefon nou un manifest
  // necriptat putea ajunge peste unul criptat.
  const endImport = beginImport({ restore: false });
  let result: RestoreResult;
  try {
    result = await runRestoreFromCloud(onProgress, key);
  } finally {
    endImport();
  }
  // Zonele primite au pierdut token-ul la restaurare (resetShareStateAfterWipe):
  // `useSharingSync` le re-descarcă acum, nu abia la următoarea revenire în aplicație.
  // Prin eveniment, nu import: cloudSync → cloudShare → documents → cloudSync e ciclu.
  emit('cloud:restored');
  return result;
}

async function runRestoreFromCloud(
  onProgress: ((p: RestoreProgress) => void) | undefined,
  key: Uint8Array | undefined
): Promise<RestoreResult> {
  if (!(await cloudStorage.isAvailable())) {
    throw new Error(`${CLOUD_NAME} nu este disponibil`);
  }

  // Citește meta întâi — aflăm flag-ul `encrypted` înainte să încercăm să citim
  // manifestul. Dacă meta lipsește dar manifestul există (caz rar de backup
  // parțial), presupunem necriptat ca să nu blocăm restore-ul vechi.
  const metaPre = await readCloudMetaForRestore();
  const isEncrypted = metaPre?.encrypted === true;
  const sessionKey = metaPre && isEncrypted ? await resolveBackupKey(metaPre, key) : null;

  onProgress?.({ phase: 'manifest', current: 0, total: 1, bytesDone: 0, bytesTotal: 0 });
  if (!(await cloudStorage.exists(MANIFEST_PATH))) {
    throw new Error(`Nu există backup în ${CLOUD_NAME}`);
  }
  const manifestRaw = await cloudStorage.readFile(MANIFEST_PATH, 'utf8');
  let manifestText = manifestRaw;
  if (isEncrypted) {
    if (!sessionKey) {
      throw new PasswordRequiredError('Parolă necesară pentru restaurare backup criptat');
    }
    try {
      manifestText = await decryptString(manifestRaw, sessionKey);
    } catch {
      throw new PasswordRequiredError('Parola pare incorectă. Manifestul nu poate fi decriptat.');
    }
  }
  const payload = JSON.parse(manifestText) as Record<string, unknown>;
  const manifestFileMap = (payload.fileMap as Record<string, string> | undefined) ?? {};
  const version = (payload.version as number) ?? 0;
  if (version > MANIFEST_VERSION) {
    throw new Error('Backup-ul a fost creat cu o versiune mai nouă a aplicației');
  }
  onProgress?.({ phase: 'manifest', current: 1, total: 1, bytesDone: 0, bytesTotal: 0 });

  const fileNames = collectFileNamesFromPayload(payload);

  // Pre-stat pentru bytesTotal — același truc ca la upload, ca progresul să fie
  // realist de la primul tick în loc să crească treptat în timpul descărcării.
  const remoteSizes = new Map<string, number>();
  const remoteExists = new Set<string>();
  // Nu s-a putut afla dacă fișierul e în cloud (internet căzut): nedescărcat, nu lipsă.
  const unreadable = new Set<string>();
  for (let i = 0; i < fileNames.length; i += PARALLELISM) {
    const chunk = fileNames.slice(i, i + PARALLELISM);
    await Promise.all(
      chunk.map(async f => {
        try {
          const remote = remotePathForRel(resolveRemoteRel(manifestFileMap, f));
          if (await cloudStorage.exists(remote)) {
            remoteExists.add(f);
            remoteSizes.set(f, await cloudStorage.fileSize(remote));
          } else {
            remoteSizes.set(f, 0);
          }
        } catch {
          if (!remoteExists.has(f)) unreadable.add(f);
          remoteSizes.set(f, 0);
        }
      })
    );
  }
  const bytesTotal = Array.from(remoteSizes.values()).reduce((s, n) => s + n, 0);

  let downloaded = 0;
  let bytesDone = 0;
  const total = fileNames.length;
  const emitFiles = () =>
    onProgress?.({ phase: 'files', current: downloaded, total, bytesDone, bytesTotal });
  emitFiles();

  // Listă cu fișierele pentru care download-ul a reușit — folosită mai jos ca să
  // populăm `pending_uploads` cu `uploaded_at` setat (= deja sincronizate, nu
  // re-uploadează la următorul reconcile).
  const restoredFiles: { file_path: string; size: number }[] = [];
  let failedFiles = 0;
  let missingFiles = 0;

  const downloadOne = async (fileRel: string): Promise<void> => {
    const remoteSize = remoteSizes.get(fileRel) ?? 0;
    try {
      const localUri = `${FileSystem.documentDirectory}${fileRel}`;
      const localInfo = await FileSystem.getInfoAsync(localUri);
      if (localInfo.exists) {
        // Există local, deci nu se descarcă. Sincronizat e doar dacă e și în iCloud;
        // altfel rămâne de urcat.
        if (!remoteExists.has(fileRel)) return;
        const localSize =
          'size' in localInfo && typeof localInfo.size === 'number' ? localInfo.size : remoteSize;
        restoredFiles.push({ file_path: fileRel, size: localSize });
        return;
      }
      if (unreadable.has(fileRel)) {
        failedFiles += 1;
        return;
      }
      if (!remoteExists.has(fileRel)) {
        missingFiles += 1;
        return;
      }
      if (remoteSize > MAX_FILE_BYTES) {
        failedFiles += 1;
        console.warn(
          `[cloudSync.restore] skip oversized file "${fileRel}" (${Math.round(remoteSize / 1024 / 1024)} MB > limită ${MAX_FILE_BYTES / 1024 / 1024} MB)`
        );
        return;
      }
      const outcome = await downloadCloudFile(
        fileRel,
        resolveRemoteRel(manifestFileMap, fileRel),
        sessionKey
      );
      if (outcome === 'ok') restoredFiles.push({ file_path: fileRel, size: remoteSize });
      else failedFiles += 1;
    } catch (e) {
      failedFiles += 1;
      const message = e instanceof Error ? e.message : 'Eroare necunoscută';
      console.warn(`[cloudSync.restore] skip file "${fileRel}":`, message);
    } finally {
      downloaded += 1;
      bytesDone += remoteSize;
      emitFiles();
    }
  };

  for (let i = 0; i < fileNames.length; i += PARALLELISM) {
    const chunk = fileNames.slice(i, i + PARALLELISM);
    await Promise.allSettled(chunk.map(downloadOne));
  }

  onProgress?.({ phase: 'apply', current: 0, total: 1, bytesDone, bytesTotal });

  // Snapshot de siguranță al stării LOCALE înainte de wipe — cale de recuperare
  // dacă restore-ul aduce date greșite. Best-effort: nu blochează fluxul.
  await writePreRestoreSnapshot();

  const { errors } = await applyManifest(payload, { wipeFirst: true });
  // Restaurare incompletă: următorul upload ar pune starea redusă peste backup-ul întreg.
  if (errors.length > 0 || failedFiles > 0) await preserveManifestBeforeShrink();
  onProgress?.({ phase: 'apply', current: 1, total: 1, bytesDone, bytesTotal });

  if (sessionKey) {
    if (metaPre?.encryption) await adoptEncryptionParams(metaPre.encryption);
    setSessionKey(sessionKey);
  }
  await setCloudEncryptionEnabled(isEncrypted);

  const meta = await readCloudMeta();
  if (meta) {
    await setCloudState({
      last_manifest_hash: meta.hash,
      last_manifest_uploaded_at: meta.uploadedAt,
    });
  }

  // FIX root cause re-upload: după restore, fișierele sunt deja în iCloud (le-am
  // descărcat de acolo). Le marcăm în `pending_uploads` cu `uploaded_at` setat
  // pentru ca reconcile-ul să nu le re-adauge ca pending la următorul ciclu.
  // Începem cu DELETE pentru a curăța eventuale rânduri pre-restore stale.
  await db.runAsync('DELETE FROM pending_uploads');
  const now = Date.now();
  for (const f of restoredFiles) {
    try {
      await db.runAsync(
        `INSERT OR IGNORE INTO pending_uploads (file_path, attempt_count, created_at, uploaded_at, file_size, uploaded_remote_path)
         VALUES (?, 0, ?, ?, ?, ?)`,
        [f.file_path, now, now, f.size || null, resolveRemoteRel(manifestFileMap, f.file_path)]
      );
    } catch {
      // best-effort — un rând lipsă duce doar la re-upload (nu la pierdere de date).
    }
  }

  // Fișierele marcate mai sus ca urcate sunt în folderul din care tocmai am restaurat.
  const folderId = await cloudStorage.rootFolderId(CLOUD_ROOT).catch(() => null);
  if (folderId) await setCloudFolderId(folderId);

  onProgress?.({ phase: 'done', current: 1, total: 1, bytesDone, bytesTotal });

  return {
    documentCount: asArray(payload.documents).length,
    fileCount: fileNames.length,
    failedFiles,
    missingFiles,
    errors,
  };
}
