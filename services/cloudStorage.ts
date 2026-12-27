import * as FileSystem from 'expo-file-system/legacy';
import { CloudStorage, CloudStorageProvider, CloudStorageScope } from 'react-native-cloud-storage';

import { FEATURES } from '@/constants/platformFeatures';
import { isDriveConnected } from './googleDrive/auth';
import * as drive from './googleDrive/storage';

/**
 * Cloudul în care se face backup-ul: iCloud Documents pe iOS (prin
 * `react-native-cloud-storage`), Google Drive pe Android (`services/googleDrive/`).
 *
 * Toate căile sunt relative la containerul iCloud Documents al aplicației, respectiv la
 * rădăcina Drive-ului (apelantul include prefixul de folder dorit, ex. `Dosar/...`).
 *
 * `exists`, `listDir`, `fileSize` și `deleteFile` aruncă dacă nu pot afla răspunsul: „nu pot
 * citi” luat drept „nu există” a dus la un backup bun suprascris.
 *
 * Suportă encoding `utf8` (text/JSON) și `base64` (binare). Biblioteca nativă
 * acceptă doar string-uri UTF-8 prin `readFile`/`writeFile`, deci pentru base64
 * folosim un fișier temporar local + `uploadFile`/`downloadFile`.
 */

let instance: CloudStorage | null = null;

/**
 * Creat la prima folosire: constructorul aruncă pe o platformă fără iCloud, iar modulul
 * ăsta se încarcă odată cu serviciul de documente — pe Android aplicația n-ar mai porni.
 */
function storage(): CloudStorage {
  instance ??= new CloudStorage(CloudStorageProvider.ICloud, {
    scope: CloudStorageScope.Documents,
  });
  return instance;
}

function tempUri(): string {
  const rand = Math.random().toString(36).slice(2);
  return `${FileSystem.cacheDirectory}cloudStorage-tmp-${Date.now()}-${rand}.bin`;
}

// Native iOS uploadFile/downloadFile așteaptă POSIX path în `localPath`
// (`URL(fileURLWithPath:)`), NU URI cu schemă `file://` cum returnează
// `FileSystem.cacheDirectory` din Expo. Fără strip, `URL(fileURLWithPath:)`
// produce o cale invalidă și `checkFileExists` aruncă `fileNotFound` —
// niciun fișier binar nu ajunge în iCloud.
function uriToNativePath(uri: string): string {
  return uri.startsWith('file://') ? uri.slice('file://'.length) : uri;
}

export async function isAvailable(): Promise<boolean> {
  if (FEATURES.googleDrive) return isDriveConnected();
  try {
    return await storage().isCloudAvailable();
  } catch {
    return false;
  }
}

/** Rulează cu un fișier temporar local, șters la final. */
async function withTemp<T>(run: (uri: string) => Promise<T>): Promise<T> {
  const tmp = tempUri();
  try {
    return await run(tmp);
  } finally {
    await FileSystem.deleteAsync(tmp, { idempotent: true });
  }
}

const encodingOf = (encoding: 'utf8' | 'base64') =>
  encoding === 'utf8' ? FileSystem.EncodingType.UTF8 : FileSystem.EncodingType.Base64;

export async function writeFile(
  remotePath: string,
  data: string,
  encoding: 'utf8' | 'base64' = 'utf8'
): Promise<void> {
  if (FEATURES.googleDrive) {
    await withTemp(async tmp => {
      await FileSystem.writeAsStringAsync(tmp, data, { encoding: encodingOf(encoding) });
      await drive.upload(remotePath, tmp);
    });
    return;
  }
  await ensureParentDir(remotePath);
  if (encoding === 'utf8') {
    await storage().writeFile(remotePath, data);
    return;
  }
  await withTemp(async tmp => {
    await FileSystem.writeAsStringAsync(tmp, data, { encoding: encodingOf(encoding) });
    await storage().uploadFile(remotePath, uriToNativePath(tmp), {
      mimeType: 'application/octet-stream',
    });
  });
}

export async function readFile(
  remotePath: string,
  encoding: 'utf8' | 'base64' = 'utf8'
): Promise<string> {
  if (!FEATURES.googleDrive && encoding === 'utf8') return storage().readFile(remotePath);
  return withTemp(async tmp => {
    if (FEATURES.googleDrive) await drive.download(remotePath, tmp);
    else await storage().downloadFile(remotePath, uriToNativePath(tmp));
    return FileSystem.readAsStringAsync(tmp, { encoding: encodingOf(encoding) });
  });
}

export async function exists(remotePath: string): Promise<boolean> {
  return FEATURES.googleDrive ? drive.exists(remotePath) : storage().exists(remotePath);
}

export async function deleteFile(remotePath: string): Promise<void> {
  if (FEATURES.googleDrive) return drive.deleteFile(remotePath);
  if (!(await exists(remotePath))) return;
  await storage().unlink(remotePath);
}

export async function listDir(remotePath: string): Promise<string[]> {
  if (FEATURES.googleDrive) return drive.listDir(remotePath);
  if (!(await exists(remotePath))) return [];
  return storage().readdir(remotePath);
}

async function ensureParentDir(remotePath: string): Promise<void> {
  // Precondiție: cale relativă, fără `/` la început. Normalizăm trailing `/`
  // ca să nu confundăm directorul însuși cu „părintele unui fișier".
  const normalized = remotePath.endsWith('/') ? remotePath.slice(0, -1) : remotePath;
  const idx = normalized.lastIndexOf('/');
  if (idx <= 0) return;
  const parent = normalized.slice(0, idx);
  if (await storage().exists(parent)) return;
  try {
    await storage().mkdir(parent);
  } catch {
    // Posibil ca un nivel intermediar să lipsească — încearcă recursiv un nivel mai sus.
    await ensureParentDir(parent);
    await storage().mkdir(parent);
  }
}

export async function fileSize(remotePath: string): Promise<number> {
  if (FEATURES.googleDrive) return drive.fileSize(remotePath);
  const stat = await storage().stat(remotePath);
  return stat.size ?? 0;
}

/**
 * ID-ul folderului de backup din Drive; null pe iCloud, unde containerul e mereu același.
 * Alt ID decât data trecută = alt cont sau folder șters: fișierele „urcate” nu mai sunt acolo.
 */
export async function rootFolderId(root: string): Promise<string | null> {
  return FEATURES.googleDrive ? drive.rootFolderId(root) : null;
}
