/**
 * „Trimite ca fișier": o entitate cu documentele ei, într-un pachet pentru orice telefon.
 * Partajarea iCloud rămâne pentru sincronizarea live între iPhone-uri; pachetul e o copie
 * la momentul trimiterii și merge iPhone ↔ Android. Retrimis, actualizează aceeași
 * entitate la destinatar (ID-urile se păstrează).
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

import { DOCUMENT_TYPE_LABELS } from '@/types';
import type { EntityType } from '@/types';

import { createEncryption, encryptBytes, encryptString } from './cloudCrypto';
import { pageRecordName } from './cloudShareMapping';
import { db } from './db';
import { slugifyForPdfFilename } from './documentPdfExport';
import {
  CODE_KDF_ITERATIONS,
  PACKAGE_MANIFEST,
  newManifest,
  normalizePackageCode,
  type PackageDocument,
  type PackageManifest,
  type PackagePayload,
} from './entityPackageFormat';
import { sniffFileExtension } from './fileType';
import { sanitizeFolderName } from './fileOrganization';
import { toFileUri } from './fileUtils';
import { getShareBundle } from './sharing';
import { utf8ToBytes } from './utf8';
import { readFileBytes, writeZipFile } from './zipFile';
import { shareFile } from './pickers';

const PACKAGE_DIR = `${FileSystem.cacheDirectory}pachete`;

export interface BuiltPackage {
  uri: string;
  documentCount: number;
  /** Fișiere care lipsesc de pe telefon: documentul pleacă, dar fără ele. */
  missingFiles: number;
}

/** Numele tipurilor personalizate ale documentelor (nu fac parte din whitelist-ul comun). */
async function customTypeNames(documentIds: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const id of documentIds) {
    const row = await db.getFirstAsync<{ name: string }>(
      `SELECT c.name FROM documents d JOIN custom_document_types c ON c.id = d.custom_type_id
       WHERE d.id = ? AND d.type = 'custom'`,
      [id]
    );
    if (row) names.set(id, row.name);
  }
  return names;
}

/**
 * Construiește pachetul în cache. Pachetele anterioare se șterg întâi: conțin acte și nu
 * trebuie să se adune acolo (după trimitere nu știm când a terminat cealaltă aplicație).
 *
 * @param code codul de protecție (`generatePackageCode`); fără el, oricine are fișierul
 *   îl poate deschide.
 */
export async function buildEntityPackage(
  entityType: EntityType,
  entityId: string,
  code?: string
): Promise<BuiltPackage> {
  // Whitelist + excluderi medicale + verificarea anti-scurgere, la fel ca partajarea iCloud.
  const bundle = await getShareBundle(entityType, entityId);
  const customNames = await customTypeNames(bundle.documents.map(d => d.recordName));
  const encryption = code
    ? await createEncryption(normalizePackageCode(code), CODE_KDF_ITERATIONS)
    : null;

  await clearBuiltPackages();
  const slug = slugifyForPdfFilename(bundle.entityFields.name ?? '') || entityType;
  // Ziua de pe telefon; `toISOString` e UTC și, după miezul nopții, ar scrie ziua de ieri.
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(n => String(n).padStart(2, '0'))
    .join('-');
  const uri = `${PACKAGE_DIR}/Dosar_${slug}_${day}.zip`;

  let missingFiles = 0;
  let fileNo = 0;

  await writeZipFile(uri, async zip => {
    const addFile = async (diskPath: string, folder: string, no: number) => {
      const bytes = await readFileBytes(toFileUri(diskPath));
      const ext = bytes && sniffFileExtension(bytes.subarray(0, 1024));
      if (!bytes || !ext) {
        missingFiles++;
        return undefined;
      }
      fileNo++;
      const name = encryption
        ? `date/${String(fileNo).padStart(4, '0')}.bin`
        : `Documente/${folder}/${no}.${ext}`;
      zip.add(name, encryption ? encryptBytes(bytes, encryption.key) : bytes);
      // Criptarea și citirea blochează JS-ul; lasă interfața să respire între fișiere.
      await new Promise(resolve => setTimeout(resolve, 0));
      return name;
    };

    const documents: PackageDocument[] = [];
    for (const [i, doc] of bundle.documents.entries()) {
      const type = doc.fields.type as PackageDocument['type'];
      const customType = customNames.get(doc.recordName);
      const label = customType ?? DOCUMENT_TYPE_LABELS[type] ?? type;
      const folder = `${String(i + 1).padStart(2, '0')} ${sanitizeFolderName(label)}`;
      const file = doc.mainFilePath ? await addFile(doc.mainFilePath, folder, 1) : undefined;
      const pages: PackageDocument['pages'] = [];
      for (const page of doc.pages) {
        const pageFile = await addFile(page.file_path, folder, pages.length + 2);
        // Același nume ca la partajarea iCloud: pagina se recunoaște și la întoarcere.
        if (pageFile) pages.push({ id: pageRecordName(doc.recordName, page.id), file: pageFile });
      }
      documents.push({
        id: doc.recordName,
        type,
        issue_date: doc.fields.issue_date,
        expiry_date: doc.fields.expiry_date,
        note: doc.fields.note,
        metadata: doc.fields.metadata
          ? (JSON.parse(doc.fields.metadata) as Record<string, string>)
          : undefined,
        customType,
        file,
        pages,
      });
    }

    const payload: PackagePayload = {
      entity: { type: entityType, id: entityId, fields: bundle.entityFields },
      documents,
    };
    const manifest: PackageManifest = encryption
      ? {
          ...newManifest(),
          encryption: { ...encryption.params, iterations: CODE_KDF_ITERATIONS },
          sealed: await encryptString(JSON.stringify(payload), encryption.key),
        }
      : { ...newManifest(), payload };
    zip.add(PACKAGE_MANIFEST, utf8ToBytes(JSON.stringify(manifest)));
  });

  return { uri, documentCount: bundle.documents.length, missingFiles };
}

export async function clearBuiltPackages(): Promise<void> {
  await FileSystem.deleteAsync(PACKAGE_DIR, { idempotent: true }).catch(() => {});
}

export async function sharePackageFile(uri: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Trimiterea de fișiere nu este disponibilă pe acest telefon.');
  }
  await shareFile(uri, {
    mimeType: 'application/zip',
    dialogTitle: 'Trimite pachetul',
    UTI: 'public.zip-archive',
  });
}
