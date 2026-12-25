/**
 * Utilități pentru gestionarea path-urilor fișierelor.
 *
 * Problemă rezolvată: iOS poate schimba UUID-ul containerului aplicației
 * (ex. după update/restore), invalidând path-urile absolute stocate în SQLite.
 *
 * Soluție: stocăm path-uri RELATIVE (ex. "documents/doc_xxx.jpg") în baza de date
 * și le rezolvăm la path-uri absolute la momentul afișării/citirii.
 *
 * Format vechi (backwards compat): path-uri absolute cu sau fără "file://"
 * Format nou: path relativ față de documentDirectory (ex. "documents/doc_xxx.jpg")
 */
import { Directory, File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';

/**
 * Șterge un fișier sau folder temporar. `deleteAsync` verifică dreptul de scriere pe
 * `<fișier>/..`, ceea ce pe iOS eșuează mereu în `tmp/`, unde scriu modulele native: paginile
 * randate din PDF-uri rămâneau pe telefon. API-ul nou verifică fișierul însuși.
 */
export async function deleteTemporary(pathOrUri: string): Promise<void> {
  const uri = toFileUri(pathOrUri);
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) return;
  (info.isDirectory ? new Directory(uri) : new File(uri)).delete();
}

/**
 * Convertește orice path stocat (relativ sau absolut) la un URI file:// valid pentru
 * ImagePicker, expo-file-system, etc.
 */
export function toFileUri(storedPath: string): string {
  if (!storedPath) return '';
  if (storedPath.startsWith('file://')) return storedPath;
  if (storedPath.startsWith('/')) return `file://${storedPath}`;
  // Path relativ → prepend documentDirectory
  return `${FileSystem.documentDirectory ?? ''}${storedPath}`;
}

/**
 * Convertește un path absolut (cu sau fără file://) la path relativ față de documentDirectory.
 * Dacă deja e relativ, îl returnează neschimbat.
 */
export function toRelativePath(absolutePathOrUri: string): string {
  if (!absolutePathOrUri) return absolutePathOrUri;

  // Deja relativ (nu are schemă sau slash inițial)
  if (!absolutePathOrUri.startsWith('file://') && !absolutePathOrUri.startsWith('/')) {
    return absolutePathOrUri;
  }

  const base = FileSystem.documentDirectory ?? '';
  // base este de forma "file:///var/mobile/.../Documents/"

  if (absolutePathOrUri.startsWith(base)) {
    return absolutePathOrUri.slice(base.length);
  }

  // Încearcă fără prefixul file://
  const basePath = base.replace(/^file:\/\//, '');
  const inputPath = absolutePathOrUri.replace(/^file:\/\//, '');
  if (inputPath.startsWith(basePath)) {
    return inputPath.slice(basePath.length);
  }

  // Nu se poate converti (path extern) — returnează ca atare
  return absolutePathOrUri;
}

/** Foldere din documentDirectory pe care aplicația și le administrează singură. */
const RESERVED_ROOTS = new Set(['sqlite', 'models', 'backups']);

/**
 * Calea relativă dintr-un fișier venit din afară (ZIP, manifest), sau null dacă nu e o
 * cale de document. Un ZIP primit de la altcineva putea scrie peste `SQLite/documente.db`
 * sau, prin `..`, oriunde în containerul aplicației; la fel, un `file_path` străin ar fi
 * șters odată cu documentul.
 */
export function safeImportPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Backup-urile vechi au căi absolute din alt container: contează ce e după Documents/.
  const path = toRelativePath(raw).replace(/^(file:\/\/)?\/.*?\/Documents\//, '');
  if (!path || path.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  // `%` poate ascunde un `..` (căile devin URI-uri `file://`).
  if (/[\\%\0]/.test(path)) return null;
  const segments = path.split('/');
  if (segments.some(s => s === '' || s === '.' || s === '..')) return null;
  if (segments[0].startsWith('.') || RESERVED_ROOTS.has(segments[0].toLowerCase())) return null;
  return path;
}
