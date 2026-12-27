/**
 * Un Google Drive în memorie: aceleași adrese, coduri și reguli ca API-ul v3 folosit de
 * `services/googleDrive/client.ts` (ID-uri, dublura de nume permisă, sesiuni „resumable”).
 */
interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  content: string;
  trashed: boolean;
  createdTime: string;
  modifiedTime: string;
}

export function createFakeDrive() {
  const files = new Map<string, FakeFile>();
  const local = new Map<string, string>();
  const sessions = new Map<string, { id?: string; name?: string; parents?: string[] }>();
  let seq = 0;
  let clock = 0;
  const stamp = () => new Date(Date.UTC(2026, 0, 1) + clock++ * 1000).toISOString();
  /** Răspunsuri forțate pentru următoarele cereri: cod + motiv, sau `offline`. */
  const faults: ({ status: number; reason?: string } | 'offline')[] = [];
  const requests: string[] = [];
  let validToken = 'token-1';

  const json = (status: number, body: unknown, location?: string) => ({
    status,
    text: async () => JSON.stringify(body),
    headers: { get: (k: string) => (k === 'location' ? (location ?? null) : null) },
  });
  const view = (f: FakeFile) => ({ ...f, size: String(f.content.length), content: undefined });
  const failure = (status: number, reason = '') => ({ error: { errors: [{ reason }] }, status });

  function nextFault() {
    const f = faults.shift();
    if (f === 'offline') throw new TypeError('Network request failed');
    return f;
  }

  const fetchMock = jest.fn(
    async (
      url: string,
      init: { method?: string; body?: string; headers?: Record<string, string> } = {}
    ) => {
      const method = init.method ?? 'GET';
      requests.push(`${method} ${url.split('?')[0]}`);
      const fault = nextFault();
      if (fault) return json(fault.status, failure(fault.status, fault.reason));
      if (init.headers?.Authorization !== `Bearer ${validToken}`) return json(401, failure(401));
      const body = init.body ? (JSON.parse(init.body) as Partial<FakeFile>) : {};
      const id = url.match(/\/files\/([^?/]+)/)?.[1];
      if (url.includes('/about')) return json(200, { user: { emailAddress: 'maria@example.com' } });
      if (url.includes('/upload/')) {
        if (id && !files.has(id)) return json(404, failure(404));
        const session = `https://upload.example/${++seq}`;
        sessions.set(session, id ? { id } : { name: body.name, parents: body.parents });
        return json(200, {}, session);
      }
      if (method === 'GET') {
        return json(200, { files: [...files.values()].filter(f => !f.trashed).map(view) });
      }
      if (method === 'POST') {
        const now = stamp();
        const f: FakeFile = {
          id: `id-${++seq}`,
          name: body.name ?? '',
          mimeType: body.mimeType ?? 'application/octet-stream',
          parents: body.parents ?? ['my-drive'],
          content: '',
          trashed: false,
          createdTime: now,
          modifiedTime: now,
        };
        files.set(f.id, f);
        return json(200, view(f));
      }
      const existing = id ? files.get(id) : undefined;
      if (!existing) return json(404, failure(404));
      Object.assign(existing, body);
      return json(200, view(existing));
    }
  );

  const fileSystem = {
    cacheDirectory: 'file:///cache/',
    EncodingType: { UTF8: 'utf8', Base64: 'base64' },
    FileSystemUploadType: { BINARY_CONTENT: 0 },
    writeAsStringAsync: jest.fn(async (uri: string, data: string) => void local.set(uri, data)),
    readAsStringAsync: jest.fn(async (uri: string) => local.get(uri) ?? ''),
    deleteAsync: jest.fn(async (uri: string) => void local.delete(uri)),
    uploadAsync: jest.fn(async (location: string, uri: string) => {
      const fault = nextFault();
      if (fault) {
        const body = JSON.stringify(failure(fault.status, fault.reason));
        return { status: fault.status, body };
      }
      const session = sessions.get(location);
      if (!session) return { status: 404, body: '{}' };
      const now = stamp();
      const id = session.id ?? `id-${++seq}`;
      const f: FakeFile = files.get(id) ?? {
        id,
        name: session.name ?? '',
        mimeType: 'application/octet-stream',
        parents: session.parents ?? ['my-drive'],
        content: '',
        trashed: false,
        createdTime: now,
        modifiedTime: now,
      };
      f.content = local.get(uri) ?? '';
      f.modifiedTime = now;
      files.set(id, f);
      return { status: 200, body: JSON.stringify(view(f)) };
    }),
    downloadAsync: jest.fn(async (url: string, uri: string) => {
      const fault = nextFault();
      const f = files.get(url.match(/\/files\/([^?/]+)/)?.[1] ?? '');
      const status = fault?.status ?? (f ? 200 : 404);
      local.set(uri, status === 200 && f ? f.content : JSON.stringify(failure(status)));
      return { status };
    }),
  };

  return {
    files,
    local,
    faults,
    requests,
    fetchMock,
    fileSystem,
    /** Tokenul curent; schimbarea lui face ca tokenul vechi să primească 401. */
    setToken: (t: string) => {
      validToken = t;
    },
    token: () => validToken,
    named: (name: string) => [...files.values()].filter(f => f.name === name && !f.trashed),
  };
}
