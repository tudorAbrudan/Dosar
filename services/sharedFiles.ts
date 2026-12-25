/**
 * Fișierele primite prin partajarea CloudKit, sub `shared/<zonă>/`.
 *
 * CKAsset-ul descărcat n-are nume, iar până la 3.19.0 copia locală se salva fără
 * extensie: un PDF primit nu era recunoscut (`isPdfFile`) și apărea ca poză goală.
 * Extensia vine acum din conținut, iar fișierele deja primite sunt redenumite.
 */
import * as FileSystem from 'expo-file-system/legacy';

import { db } from './db';
import { emit } from './events';
import { sniffFileExtensionAt } from './fileType';
import { toFileUri } from './fileUtils';

const SHARED_DIR = 'shared/';

/**
 * Copiază un asset descărcat (tmp) în DocumentsDirectory; întoarce calea relativă.
 *
 * @throws când copierea eșuează (ex. spațiu insuficient): zona rămâne marcată cu
 *   eroare și se reîncearcă, în loc să rămână un document spre un fișier inexistent.
 */
export async function storeSharedAsset(
  zoneName: string,
  recordName: string,
  asset: { key: string; path: string }
): Promise<string> {
  const from = toFileUri(asset.path);
  const ext = await sniffFileExtensionAt(from);
  const rel = `${SHARED_DIR}${zoneName}/${recordName}_${asset.key}${ext ? `.${ext}` : ''}`;
  await FileSystem.makeDirectoryAsync(toFileUri(`${SHARED_DIR}${zoneName}`), {
    intermediates: true,
  }).catch(() => {});
  await FileSystem.copyAsync({ from, to: toFileUri(rel) });
  return rel;
}

/**
 * Calea veche a unui record a cărui copie s-a mutat, sau null dacă nu e nimic de
 * șters. Fișierele proprii ale utilizatorului (în afara `shared/`) nu se ating.
 */
export function replacedSharedFile(
  previousPath: string | null | undefined,
  currentPath: string | null
): string | null {
  if (!previousPath || previousPath === currentPath) return null;
  return previousPath.startsWith(SHARED_DIR) ? previousPath : null;
}

export async function removeSharedFiles(paths: string[]): Promise<void> {
  for (const path of paths) {
    await FileSystem.deleteAsync(toFileUri(path), { idempotent: true }).catch(() => {});
  }
}

/**
 * Pune extensia pe fișierele primite de versiunile vechi. Idempotentă și ieftină când
 * nu mai e nimic de reparat. Un fișier de tip necunoscut sau lipsă rămâne cum e.
 */
export async function repairSharedFileExtensions(): Promise<number> {
  let repaired = 0;
  for (const table of ['documents', 'document_pages'] as const) {
    const rows = await db.getAllAsync<{ id: string; file_path: string }>(
      `SELECT id, file_path FROM ${table}
       WHERE file_path LIKE 'shared/%' AND file_path NOT LIKE '%.%'`
    );
    for (const row of rows) {
      const ext = await sniffFileExtensionAt(toFileUri(row.file_path));
      if (!ext) continue;
      const renamed = `${row.file_path}.${ext}`;
      try {
        // Copiere, apoi ștergere: o întrerupere între pași lasă rândul valid.
        await FileSystem.copyAsync({ from: toFileUri(row.file_path), to: toFileUri(renamed) });
        await db.runAsync(`UPDATE ${table} SET file_path = ? WHERE id = ?`, [renamed, row.id]);
        await FileSystem.deleteAsync(toFileUri(row.file_path), { idempotent: true }).catch(
          () => {}
        );
        repaired++;
      } catch (e) {
        console.warn('[sharedFiles] redenumire eșuată:', e instanceof Error ? e.message : e);
      }
    }
  }
  if (repaired > 0) emit('documents:changed');
  return repaired;
}
