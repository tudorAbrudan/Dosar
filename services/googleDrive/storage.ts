/**
 * Backup-ul din Google Drive văzut ca un sistem de fișiere cu căi (`Dosar/manifest.json`), ca
 * iCloud Documents. Drive nu are căi, ci ID-uri, iar în același folder pot exista două fișiere cu
 * același nume; aici se face corespondența.
 *
 * Aplicația vede doar fișierele create de ea, deci lista completă vine în una-două cereri și ține
 * loc de zeci de căutări folder cu folder.
 */
import * as FileSystem from 'expo-file-system/legacy';

import {
  DriveNotFoundError,
  createFolder,
  downloadFile,
  listAppFiles,
  trashFile,
  uploadFile,
  type DriveNode,
} from './client';

/** Cât ținem lista: destul pentru un backup sau o restaurare, puțin pentru alt telefon. */
const INDEX_TTL_MS = 30_000;
/** Un fișier abia creat poate lipsi din prima listare; îl ținem minte cât să nu-l dublăm. */
const RECENT_MS = 120_000;

let index: { byPath: Map<string, DriveNode>; at: number } | null = null;
let loading: Promise<Map<string, DriveNode>> | null = null;
let generation = 0;
const recent = new Map<string, { node: DriveNode; at: number }>();
const folderJobs = new Map<string, Promise<DriveNode>>();
const pathJobs = new Map<string, Promise<unknown>>();

/** Alt cont sau cont deconectat: nimic din ce știam nu mai e valabil. */
export function forgetDriveIndex(): void {
  generation++;
  index = null;
  loading = null;
  recent.clear();
  folderJobs.clear();
}

/** Calea fiecărui fișier, din numele folderelor părinte. Exportat pentru teste. */
export function buildPathIndex(nodes: DriveNode[]): Map<string, DriveNode> {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const pathOf = (node: DriveNode): string => {
    const parts = [node.name];
    const seen = new Set([node.id]);
    let parent = node.parentId ? byId.get(node.parentId) : undefined;
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      parts.unshift(parent.name);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    return parts.join('/');
  };
  const byPath = new Map<string, DriveNode>();
  for (const node of nodes) {
    const path = pathOf(node);
    const other = byPath.get(path);
    // Dublură (două telefoane au creat același nume): folderul cel mai vechi, fișierul cel mai nou.
    const wins =
      !other ||
      (node.isFolder ? node.createdAt < other.createdAt : node.modifiedAt > other.modifiedAt);
    if (wins) byPath.set(path, node);
  }
  return byPath;
}

async function load(): Promise<Map<string, DriveNode>> {
  const startedIn = generation;
  const nodes = await listAppFiles();
  const known = new Set(nodes.map(n => n.id));
  const now = Date.now();
  for (const [id, { node, at }] of recent) {
    if (now - at > RECENT_MS) recent.delete(id);
    else if (!known.has(id)) nodes.push(node);
  }
  const byPath = buildPathIndex(nodes);
  if (startedIn === generation) index = { byPath, at: now };
  return byPath;
}

/** @throws fără internet sau fără acces: „nu pot citi” nu înseamnă „nu există”. */
async function paths(): Promise<Map<string, DriveNode>> {
  if (index && Date.now() - index.at < INDEX_TTL_MS) return index.byPath;
  loading ??= load().finally(() => {
    loading = null;
  });
  return loading;
}

function normalize(path: string): string {
  return path.replace(/^\/+|\/+$/g, '');
}

function remember(path: string, node: DriveNode): void {
  recent.set(node.id, { node, at: Date.now() });
  index?.byPath.set(path, node);
}

function split(path: string): { parent: string; name: string } {
  const cut = path.lastIndexOf('/');
  return { parent: cut < 0 ? '' : path.slice(0, cut), name: path.slice(cut + 1) };
}

/** Folderul de la cale, creat la nevoie. Cererile simultane așteaptă aceeași creare. */
async function ensureFolder(path: string): Promise<DriveNode> {
  const existing = (await paths()).get(path);
  if (existing) return existing;
  const running = folderJobs.get(path);
  if (running) return running;
  const { parent, name } = split(path);
  const job = (async () => {
    const parentNode = parent ? await ensureFolder(parent) : null;
    const node = await createFolder(name, parentNode?.id ?? null);
    remember(path, node);
    return node;
  })().finally(() => folderJobs.delete(path));
  folderJobs.set(path, job);
  return job;
}

/** Scrierile pe aceeași cale merg pe rând, altfel două ar crea două fișiere cu același nume. */
async function inOrder<T>(path: string, run: () => Promise<T>): Promise<T> {
  const previous = pathJobs.get(path) ?? Promise.resolve();
  const job = previous.catch(() => undefined).then(run);
  pathJobs.set(path, job);
  try {
    return await job;
  } finally {
    if (pathJobs.get(path) === job) pathJobs.delete(path);
  }
}

/** ID-ul folderului rădăcină al backup-ului; altul = alt cont sau folder șters din Drive. */
export async function rootFolderId(root: string): Promise<string> {
  return (await ensureFolder(normalize(root))).id;
}

export async function exists(path: string): Promise<boolean> {
  return (await paths()).has(normalize(path));
}

export async function fileSize(path: string): Promise<number> {
  return (await paths()).get(normalize(path))?.size ?? 0;
}

export async function listDir(path: string): Promise<string[]> {
  const prefix = `${normalize(path)}/`;
  return [...(await paths()).keys()]
    .filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
    .map(p => p.slice(prefix.length));
}

export async function deleteFile(path: string): Promise<void> {
  const key = normalize(path);
  await inOrder(key, async () => {
    const node = (await paths()).get(key);
    if (!node) return;
    await trashFile(node.id);
    recent.delete(node.id);
    index?.byPath.delete(key);
  });
}

/** Urcă fișierul local la cale, peste cel existent dacă e cazul. */
export async function upload(path: string, localUri: string): Promise<void> {
  const key = normalize(path);
  await inOrder(key, async () => {
    const { parent, name } = split(key);
    const existing = (await paths()).get(key);
    if (existing) {
      try {
        remember(key, { ...(await uploadFile(localUri, { id: existing.id })), id: existing.id });
        return;
      } catch (e) {
        if (!(e instanceof DriveNotFoundError)) throw e;
        // Șters definitiv din Drive între timp: îl creăm din nou.
        forgetDriveIndex();
      }
    }
    const folder = await ensureFolder(parent);
    remember(key, await uploadFile(localUri, { name, parentId: folder.id }));
  });
}

export async function download(path: string, localUri: string): Promise<void> {
  const node = (await paths()).get(normalize(path));
  if (!node) throw new DriveNotFoundError();
  try {
    await downloadFile(node.id, localUri);
  } catch (e) {
    if (e instanceof DriveNotFoundError) forgetDriveIndex();
    await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => undefined);
    throw e;
  }
}
