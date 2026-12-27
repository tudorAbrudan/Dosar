/**
 * Apelurile către Google Drive v3 folosite de backup.
 *
 * Scris aici, nu prin `react-native-cloud-storage`: providerul ei caută fiecare fișier folder cu
 * folder (zeci de cereri), creează fișierul gol înainte de conținut (o întrerupere lasă un
 * manifest gol) și nu verifică răspunsul la încărcare și descărcare.
 */
import * as FileSystem from 'expo-file-system/legacy';

import { CloudQuotaError } from '../cloud/errors';
import { DriveAccessError, forgetAccessToken, getAccessToken } from './auth';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,mimeType,parents,size,createdTime,modifiedTime';
const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;

export interface DriveNode {
  id: string;
  name: string;
  isFolder: boolean;
  parentId: string | null;
  size: number;
  createdAt: string;
  modifiedAt: string;
}

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
}

/** Fișierul nu mai există (șters din Drive între timp). */
export class DriveNotFoundError extends Error {
  constructor() {
    super('Fișierul nu mai există în Google Drive.');
    this.name = 'DriveNotFoundError';
  }
}

function toNode(f: DriveFile): DriveNode {
  return {
    id: f.id,
    name: f.name,
    isFolder: f.mimeType === FOLDER_MIME,
    parentId: f.parents?.[0] ?? null,
    size: Number(f.size ?? 0),
    createdAt: f.createdTime ?? '',
    modifiedAt: f.modifiedTime ?? '',
  };
}

interface DriveResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

function errorReason(body: string): string {
  try {
    const { error } = JSON.parse(body) as { error?: { errors?: { reason?: string }[] } };
    return error?.errors?.[0]?.reason ?? '';
  } catch {
    return '';
  }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * Trimite o cerere cu token valid; reîncearcă la limitele de viteză și la erorile trecătoare.
 * „Prea multe cereri” și „fără spațiu” vin amândouă ca 403: doar a doua e a utilizatorului.
 */
async function send(
  request: (token: string) => Promise<DriveResponse>,
  retries = MAX_RETRIES
): Promise<DriveResponse> {
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    const token = await getAccessToken();
    let res: DriveResponse;
    try {
      res = await request(token);
    } catch {
      if (attempt >= retries) {
        throw new Error('Nu s-a putut contacta Google Drive. Verifică internetul.');
      }
      await wait(500 * 2 ** attempt);
      continue;
    }
    if (res.status >= 200 && res.status < 300) return res;
    if (res.status === 401 && !refreshed) {
      refreshed = true;
      await forgetAccessToken(token);
      continue;
    }
    if (res.status === 404) throw new DriveNotFoundError();
    const reason = errorReason(res.body);
    if (reason === 'storageQuotaExceeded') throw new CloudQuotaError();
    const transient = res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason);
    if (!transient || attempt >= retries) {
      throw new Error(`Google Drive a răspuns cu o eroare (${res.status}). Încearcă mai târziu.`);
    }
    await wait(1000 * 2 ** attempt);
  }
}

function fetchDrive(url: string, init: { method?: string; json?: unknown } = {}) {
  return send(async token => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: init.method ?? 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.json ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}),
        },
        body: init.json ? JSON.stringify(init.json) : undefined,
        signal: abort.signal,
      });
      const location = res.headers.get('location');
      return {
        status: res.status,
        body: await res.text(),
        headers: (location ? { location } : {}) as Record<string, string>,
      };
    } finally {
      clearTimeout(timer);
    }
  });
}

/** Adresa contului conectat. */
export async function fetchAccountEmail(): Promise<string> {
  const res = await fetchDrive(`${API}/about?fields=user(emailAddress)`);
  const { user } = JSON.parse(res.body) as { user?: { emailAddress?: string } };
  return user?.emailAddress ?? 'cont Google';
}

/** Toate fișierele și folderele create de Dosar, fără cele din coșul de gunoi. */
export async function listAppFiles(): Promise<DriveNode[]> {
  const nodes: DriveNode[] = [];
  let pageToken: string | undefined;
  do {
    const query = [
      `q=${encodeURIComponent('trashed = false')}`,
      'pageSize=1000',
      `fields=${encodeURIComponent(`nextPageToken,files(${FIELDS})`)}`,
      ...(pageToken ? [`pageToken=${encodeURIComponent(pageToken)}`] : []),
    ].join('&');
    const res = await fetchDrive(`${API}/files?${query}`);
    const page = JSON.parse(res.body) as { files?: DriveFile[]; nextPageToken?: string };
    nodes.push(...(page.files ?? []).map(toNode));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return nodes;
}

export async function createFolder(name: string, parentId: string | null): Promise<DriveNode> {
  const res = await fetchDrive(`${API}/files?fields=${encodeURIComponent(FIELDS)}`, {
    method: 'POST',
    json: { name, mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}) },
  });
  return toNode(JSON.parse(res.body) as DriveFile);
}

type UploadTarget = { id: string } | { name: string; parentId: string };

/**
 * Urcă un fișier local: nou (`parentId`) sau peste unul existent (`id`). Prin sesiune
 * „resumable”: conținutul vechi rămâne valabil, iar un fișier nou nu apare, până la ultimul octet.
 */
export async function uploadFile(localUri: string, target: UploadTarget): Promise<DriveNode> {
  // O sesiune întreruptă la mijloc nu primește încă o dată tot conținutul: se ia alta.
  for (let attempt = 0; ; attempt++) {
    try {
      return await uploadOnce(localUri, target);
    } catch (e) {
      const final =
        e instanceof CloudQuotaError ||
        e instanceof DriveNotFoundError ||
        e instanceof DriveAccessError;
      if (final || attempt >= 2) throw e;
      await wait(1000 * 2 ** attempt);
    }
  }
}

async function uploadOnce(localUri: string, target: UploadTarget): Promise<DriveNode> {
  const existing = 'id' in target;
  const session = await fetchDrive(
    `${UPLOAD}/files${existing ? `/${target.id}` : ''}?uploadType=resumable&fields=${encodeURIComponent(FIELDS)}`,
    {
      method: existing ? 'PATCH' : 'POST',
      json: existing ? {} : { name: target.name, parents: [target.parentId] },
    }
  );
  const { location } = session.headers;
  if (!location) throw new Error('Google Drive nu a acceptat fișierul. Încearcă mai târziu.');
  const res = await send(async () => {
    const up = await FileSystem.uploadAsync(location, localUri, {
      httpMethod: 'PUT',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: { 'Content-Type': 'application/octet-stream' },
    });
    return { status: up.status, body: up.body, headers: {} };
  }, 0);
  return toNode(JSON.parse(res.body) as DriveFile);
}

/** Descarcă un fișier la `localUri`. Răspunsul de eroare nu ajunge pe disc drept conținut. */
export async function downloadFile(id: string, localUri: string): Promise<void> {
  try {
    await send(async token => {
      const res = await FileSystem.downloadAsync(`${API}/files/${id}?alt=media`, localUri, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const ok = res.status >= 200 && res.status < 300;
      const body = ok ? '' : await FileSystem.readAsStringAsync(localUri).catch(() => '');
      return { status: res.status, body, headers: {} };
    });
  } catch (e) {
    await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => undefined);
    throw e;
  }
}

/** În coșul de gunoi, nu definitiv: utilizatorul îl mai poate recupera 30 de zile. */
export async function trashFile(id: string): Promise<void> {
  try {
    await fetchDrive(`${API}/files/${id}?fields=id`, { method: 'PATCH', json: { trashed: true } });
  } catch (e) {
    if (!(e instanceof DriveNotFoundError)) throw e;
  }
}
