/**
 * Primirea unui pachet de entitate (vezi `entityPackageFormat.ts`): întâi un sumar, apoi
 * importul, abia după ce utilizatorul confirmă.
 *
 * Importul doar adaugă și actualizează: nu șterge documente și nu golește câmpuri, fiindcă
 * pachetul e o copie de la un moment dat, nu o sincronizare. Notele private, textul OCR și
 * legăturile cu alte entități de pe telefonul ăsta rămân neatinse.
 */
import * as FileSystem from 'expo-file-system/legacy';

import { MEDICAL_DOC_TYPES } from '@/types';
import type { Document, EntityType } from '@/types';

import { decryptBytes, decryptString, unlockWithParams } from './cloudCrypto';
import { createCustomType, getCustomTypes } from './customTypes';
import { db } from './db';
import { runInTransaction } from './dbTransaction';
import { uniqueDocFilename } from './documentPageStorage';
import {
  addDocumentPage,
  addEntityLinkToDocument,
  createDocument,
  getDocumentById,
  updateDocument,
} from './documents';
import {
  PACKAGE_MANIFEST,
  normalizePackageCode,
  parseManifest,
  parsePayload,
  type PackageDocument,
  type PackageEncryption,
  type PackagePayload,
} from './entityPackageFormat';
import { emit } from './events';
import { computeFileHash } from './fileHash';
import { sniffFileExtension } from './fileType';
import { toFileUri } from './fileUtils';
import { beginImport } from './importState';
import { upsertReceivedEntity } from './receivedEntity';
import { shareEntityTable } from './shareZones';
import { isEntityReadOnlyForMe } from './sharing';
import { withZipFile, writeFileBytes } from './zipFile';
import { DEFAULT_ZIP_LIMITS, type ZipReader } from './zipStream';

const PACKAGE_LIMITS = {
  ...DEFAULT_ZIP_LIMITS,
  maxEntries: 10_000,
  maxEntryBytes: 100 * 1024 * 1024,
};

export interface EntityRefName {
  id: string;
  name: string;
}

export interface PackagePreview {
  entityType: EntityType;
  name: string;
  documentCount: number;
  /** Documente din pachet care există deja pe telefon (aceleași ID-uri). */
  existingDocuments: number;
  /** Entitatea de pe telefon care va fi actualizată; null = nu a mai fost primită. */
  target: EntityRefName | null;
  /** Entități introduse separat care par aceeași (nume, număr de înmatriculare, CUI). */
  similar: EntityRefName[];
}

export type OpenedPackage =
  | { status: 'ready'; preview: PackagePreview }
  /** Pachet protejat: trebuie codul primit de la expeditor. */
  | { status: 'needsCode' }
  /** Fișierul e un backup complet Dosar, nu un pachet: se importă din Setări. */
  | { status: 'isBackup' };

export interface PackageImportResult {
  entityType: EntityType;
  entityId: string;
  created: boolean;
  addedDocuments: number;
  updatedDocuments: number;
  /** Fișiere care nu au putut fi salvate (lipsă din arhivă sau de tip necunoscut). */
  skippedFiles: number;
}

interface OpenZip {
  payload: PackagePayload;
  readFile(name: string): Uint8Array;
}

const WRONG_CODE = 'Codul nu se potrivește cu acest pachet.';

async function unlock(code: string, params: PackageEncryption): Promise<Uint8Array> {
  try {
    return await unlockWithParams(normalizePackageCode(code), params, params.iterations);
  } catch {
    throw new Error(WRONG_CODE);
  }
}

/** null = pachetul e protejat și nu avem codul. */
async function openZip(zip: ZipReader, code: string | undefined): Promise<OpenZip | null> {
  const manifest = parseManifest(zip.readText(PACKAGE_MANIFEST));
  if (!manifest.encryption) {
    return { payload: parsePayload(manifest.payload), readFile: name => zip.read(name) };
  }
  if (!code) return null;
  const key = await unlock(code, manifest.encryption);
  let payload: unknown;
  try {
    payload = JSON.parse(await decryptString(manifest.sealed!, key));
  } catch {
    throw new Error('Pachetul este invalid sau deteriorat.');
  }
  return {
    payload: parsePayload(payload),
    readFile: name => decryptBytes(zip.read(name), key),
  };
}

const existsIn = async (table: string, id: string): Promise<boolean> =>
  !!(await db.getFirstAsync<{ id: string }>(`SELECT id FROM ${table} WHERE id = ?`, [id]));

/**
 * Unde ajunge pachetul: entitatea cu același ID, altfel cea de care sunt deja legate
 * documentele lui (un pachet anterior pus peste o entitate proprie, cu alt ID). Legătura
 * singură nu ajunge: certificatul de căsătorie e și al lui Ion, și al Anei, iar pachetul
 * Anei își punea toate actele la Ion. Trebuie să semene și numele sau numărul.
 */
async function findTarget(payload: PackagePayload): Promise<string | null> {
  const { type, id } = payload.entity;
  if (await existsIn(shareEntityTable(type)!, id)) return id;
  for (const candidate of await findSimilar(payload)) {
    for (const doc of payload.documents) {
      const linked = await db.getFirstAsync<{ id: string }>(
        'SELECT id FROM document_entities WHERE document_id = ? AND entity_type = ? AND entity_id = ?',
        [doc.id, type, candidate.id]
      );
      if (linked) return candidate.id;
    }
  }
  return null;
}

/** Coloana care identifică sigur o entitate, dincolo de nume. */
const IDENTITY_COLUMN: Partial<Record<EntityType, string>> = {
  vehicle: 'plate_number',
  company: 'cui',
};

const fold = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[\s-]/g, '');

async function findSimilar(payload: PackagePayload): Promise<EntityRefName[]> {
  const { type, fields } = payload.entity;
  const column = IDENTITY_COLUMN[type];
  const rows = await db.getAllAsync<{ id: string; name: string; identity: string | null }>(
    `SELECT id, name, ${column ?? 'NULL'} AS identity FROM ${shareEntityTable(type)!}`
  );
  const identity = column ? fold(fields[column]) : '';
  return rows
    .filter(r => fold(r.name) === fold(fields.name) || (identity && fold(r.identity) === identity))
    .map(({ id, name }) => ({ id, name }));
}

/** Citește pachetul fără să modifice nimic pe telefon. */
export async function openEntityPackage(uri: string, code?: string): Promise<OpenedPackage> {
  return withZipFile(
    uri,
    async (zip): Promise<OpenedPackage> => {
      if (!zip.has(PACKAGE_MANIFEST)) {
        if (zip.has('backup.json')) return { status: 'isBackup' };
        throw new Error('Fișierul nu este un pachet Dosar.');
      }
      const opened = await openZip(zip, code);
      if (!opened) return { status: 'needsCode' };
      const { payload } = opened;
      const targetId = await findTarget(payload);
      const target = targetId
        ? await db.getFirstAsync<EntityRefName>(
            `SELECT id, name FROM ${shareEntityTable(payload.entity.type)!} WHERE id = ?`,
            [targetId]
          )
        : null;
      let existingDocuments = 0;
      for (const doc of payload.documents) {
        if (await existsIn('documents', doc.id)) existingDocuments++;
      }
      return {
        status: 'ready',
        preview: {
          entityType: payload.entity.type,
          name: payload.entity.fields.name,
          documentCount: payload.documents.length,
          existingDocuments,
          target,
          similar: target ? [] : await findSimilar(payload),
        },
      };
    },
    PACKAGE_LIMITS
  );
}

/**
 * Importă pachetul.
 *
 * @param options.mergeInto entitatea proprie în care se pun documentele (alegerea
 *   utilizatorului din `PackagePreview.similar`); datele ei rămân cum sunt.
 * @throws când entitatea e deja primită prin iCloud doar pentru citire.
 */
export async function importEntityPackage(
  uri: string,
  options: { code?: string; mergeInto?: string } = {}
): Promise<PackageImportResult> {
  return withZipFile(
    uri,
    async zip => {
      const opened = await openZip(zip, options.code);
      if (!opened) throw new Error('Pachetul e protejat. Introdu codul primit de la expeditor.');
      const endImport = beginImport({ restore: false });
      try {
        return await applyPackage(opened, options.mergeInto);
      } finally {
        endImport();
        emit('entities:changed');
        emit('documents:changed');
        emit('links:changed');
      }
    },
    PACKAGE_LIMITS
  );
}

async function applyPackage(
  { payload, readFile }: OpenZip,
  mergeInto: string | undefined
): Promise<PackageImportResult> {
  const { type, id, fields } = payload.entity;
  if (mergeInto && !(await existsIn(shareEntityTable(type)!, mergeInto))) {
    throw new Error('Entitatea aleasă nu mai există pe acest telefon.');
  }
  const existing = mergeInto ?? (await findTarget(payload));
  const entityId = existing ?? id;
  if (existing && (await isEntityReadOnlyForMe(type, existing))) {
    throw new Error(
      'Primești deja această entitate prin partajarea iCloud, doar pentru citire. Datele se actualizează singure.'
    );
  }

  const written: string[] = [];
  let skippedFiles = 0;
  /** Scrie un fișier din pachet în `documents/`; null dacă lipsește sau nu e poză / PDF. */
  const save = (name: string): string | null => {
    try {
      const bytes = readFile(name);
      const ext = sniffFileExtension(bytes.subarray(0, 1024));
      if (ext) {
        const path = `documents/${uniqueDocFilename(ext)}`;
        writeFileBytes(toFileUri(path), bytes);
        written.push(path);
        return path;
      }
    } catch {
      // fișier lipsă sau deteriorat: documentul se importă fără el, numărat mai jos
    }
    skippedFiles++;
    return null;
  };
  const discard = async (path: string) => {
    written.splice(written.indexOf(path), 1);
    await FileSystem.deleteAsync(toFileUri(path), { idempotent: true }).catch(() => {});
  };

  let addedDocuments = 0;
  let updatedDocuments = 0;
  try {
    await runInTransaction(async () => {
      // Entitatea proprie aleasă de utilizator, sau una legată doar prin documente,
      // își păstrează datele; altfel se creează / actualizează cea din pachet.
      if (entityId === id) await upsertReceivedEntity(type, id, fields);
      for (const doc of payload.documents) {
        const local = await getDocumentById(doc.id);
        // Trecut între timp la medical pe telefonul ăsta: pachetul i-ar schimba tipul înapoi
        // și ar ieși de sub protecția documentelor medicale.
        if (local && MEDICAL_DOC_TYPES.has(local.type)) continue;
        if (local) {
          await updateExisting(local, doc, save, discard);
          updatedDocuments++;
        } else {
          await insertNew(doc, save);
          addedDocuments++;
        }
        await addEntityLinkToDocument(doc.id, { entityType: type, entityId });
      }
    });
  } catch (e) {
    for (const path of [...written]) await discard(path);
    throw e;
  }
  if (existing === id) {
    // Partajată de mine prin iCloud: și ceilalți primesc datele actualizate.
    void import('./cloudShare')
      .then(m => m.afterEntityMutation(type, id, 'upsert'))
      .catch(() => {});
  }
  return {
    entityType: type,
    entityId,
    created: !existing,
    addedDocuments,
    updatedDocuments,
    skippedFiles,
  };
}

type SaveFile = (name: string) => string | null;

async function customTypeId(doc: PackageDocument): Promise<string | undefined> {
  if (doc.type !== 'custom' || !doc.customType) return undefined;
  const wanted = doc.customType.trim().toLowerCase();
  const known = (await getCustomTypes()).find(t => t.name.trim().toLowerCase() === wanted);
  return (known ?? (await createCustomType(doc.customType))).id;
}

async function insertNew(doc: PackageDocument, save: SaveFile): Promise<void> {
  await createDocument(
    {
      type: doc.type,
      custom_type_id: await customTypeId(doc),
      issue_date: doc.issue_date,
      expiry_date: doc.expiry_date,
      note: doc.note,
      metadata: doc.metadata,
      file_path: (doc.file && save(doc.file)) || undefined,
    },
    { id: doc.id }
  );
  for (const page of doc.pages) {
    const path = save(page.file);
    if (path) await addDocumentPage(doc.id, path, { id: page.id });
  }
}

async function updateExisting(
  local: Document,
  doc: PackageDocument,
  save: SaveFile,
  discard: (path: string) => Promise<void>
): Promise<void> {
  // Doar câmpurile cu valoare: pachetul nu golește nimic (vezi antetul fișierului).
  const changes = Object.fromEntries(
    Object.entries({
      issue_date: doc.issue_date,
      expiry_date: doc.expiry_date,
      note: doc.note,
      metadata: doc.metadata && { ...local.metadata, ...doc.metadata },
      custom_type_id: await customTypeId(doc),
    }).filter(([, v]) => v !== undefined)
  );

  // Un fișier care nu poate fi citit n-are amprentă: nu e „identic” cu altul la fel.
  const same = async (a: string, b: string) => {
    const hash = await computeFileHash(toFileUri(a));
    return hash !== null && hash === (await computeFileHash(toFileUri(b)));
  };

  // La întoarcere, același document poate avea fișierele în altă ordine (o pagină
  // devenită principală), deci un fișier identic oriunde în document nu se mai adaugă.
  const localFiles = [local.file_path, ...(local.pages ?? []).map(p => p.file_path)].filter(
    (p): p is string => !!p
  );
  const saveIfNew = async (name: string): Promise<string | null> => {
    const path = save(name);
    if (!path) return null;
    for (const file of localFiles) {
      if (await same(file, path)) {
        await discard(path);
        return null;
      }
    }
    localFiles.push(path);
    return path;
  };

  const main = doc.file ? await saveIfNew(doc.file) : null;
  await updateDocument(doc.id, {
    type: doc.type,
    ...changes,
    ...(main && !local.file_path ? { file_path: main } : {}),
  });
  // Un fișier principal diferit se adaugă ca pagină: nu știm care variantă e cea bună.
  if (main && local.file_path) await addDocumentPage(doc.id, main);
  for (const page of doc.pages) {
    const path = await saveIfNew(page.file);
    if (path) {
      await addDocumentPage(doc.id, path, {
        id: (await existsIn('document_pages', page.id)) ? undefined : page.id,
      });
    }
  }
}
