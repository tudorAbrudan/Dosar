/**
 * Fișierele de șters la „Șterge toate datele”: documentele și toate copiile lor de pe
 * telefon (exporturi ZIP, PDF-uri generate, poze decupate, scanări, copii de siguranță).
 *
 * În cache se șterge tot, cu excepția folderelor de sistem: o listă de nume „ale noastre”
 * ar rata orice export adăugat mai târziu. Modelele AI rămân (nu conțin date personale).
 */
import { Directory, File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';

/** Sub `documentDirectory`; `models/` și `SQLite/` rămân. */
const DATA_DIRS = ['documents', 'vehicles', 'shared', 'backups'];

/** Scannerul iOS lasă originalele direct în `documentDirectory`. */
const USER_FILE = /\.(jpe?g|png|heic|webp|pdf|zip|json|part)$/i;

/** Cache-uri deschise de sistem sau de React Native cât rulează aplicația. */
const SYSTEM_CACHE = /^(com\.|org\.|CloudKit|WebView|ExponentAsset-|http-cache|last_crash\.json)/;

async function list(dir: string): Promise<string[]> {
  try {
    return await FileSystem.readDirectoryAsync(dir);
  } catch {
    return []; // folder inexistent
  }
}

/**
 * `deleteAsync` verifică dreptul de scriere pe `<fișier>/..`, ceea ce eșuează mereu pentru
 * un fișier din `tmp/`. API-ul nou verifică fișierul însuși.
 */
async function deleteTemporary(uri: string): Promise<void> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) return;
  (info.isDirectory ? new Directory(uri) : new File(uri)).delete();
}

/** Întoarce câte intrări nu s-au putut șterge. */
export async function deleteLocalUserFiles(): Promise<number> {
  const docs = FileSystem.documentDirectory;
  const cache = FileSystem.cacheDirectory;
  const targets: string[] = [];
  const temporary: string[] = [];
  if (docs) {
    targets.push(...DATA_DIRS.map(d => `${docs}${d}`));
    targets.push(...(await list(docs)).filter(f => USER_FILE.test(f)).map(f => `${docs}${f}`));
  }
  if (cache) {
    targets.push(
      ...(await list(cache)).filter(f => !SYSTEM_CACHE.test(f)).map(f => `${cache}${f}`)
    );
    // Modulele native iOS scriu în `tmp/`, lângă `Library/`; pe Android folosesc cache-ul.
    if (cache.endsWith('/Library/Caches/')) {
      const tmp = cache.replace(/Library\/Caches\/$/, 'tmp/');
      temporary.push(...(await list(tmp)).map(f => `${tmp}${f}`));
    }
  }
  let failed = 0;
  for (const uri of [...targets, ...temporary]) {
    try {
      if (temporary.includes(uri)) await deleteTemporary(uri);
      else await FileSystem.deleteAsync(uri, { idempotent: true });
    } catch (e) {
      failed++;
      console.warn('[wipe] fișier neșters:', e instanceof Error ? e.message : e);
    }
  }
  return failed;
}
