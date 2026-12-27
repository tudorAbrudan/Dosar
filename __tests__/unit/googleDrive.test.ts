/* eslint-disable @typescript-eslint/no-var-requires */
import { createFakeDrive } from '../helpers/fakeDrive';

type Fake = ReturnType<typeof createFakeDrive>;
let drive: Fake;
let auth: { authorize: jest.Mock; clearToken: jest.Mock };
let cloud: typeof import('@/services/cloudStorage');
let account: typeof import('@/services/googleDrive/account');
let store: Map<string, string>;

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers({ advanceTimers: 50 });
  drive = createFakeDrive();
  store = new Map([['google_drive_account', 'maria@example.com']]);
  auth = {
    authorize: jest.fn(async () => drive.token()),
    clearToken: jest.fn(async () => undefined),
  };
  global.fetch = drive.fetchMock as unknown as typeof fetch;
  jest.doMock('expo-file-system/legacy', () => drive.fileSystem);
  jest.doMock('@/modules/google-drive-auth/src', () => ({ GoogleDriveAuth: auth }));
  jest.doMock('@/constants/platformFeatures', () => ({
    FEATURES: { googleDrive: true, icloudSharing: false },
    CLOUD_NAME: 'Google Drive',
  }));
  jest.doMock('@/services/pickers', () => ({
    withExternalActivity: (run: () => unknown) => run(),
  }));
  jest.doMock('@/services/settings', () => ({
    getGoogleDriveAccount: async () => store.get('google_drive_account') ?? null,
    setGoogleDriveAccount: async (v: string | null) =>
      void (v ? store.set('google_drive_account', v) : store.delete('google_drive_account')),
  }));
  cloud = require('@/services/cloudStorage');
  account = require('@/services/googleDrive/account');
});

afterEach(() => jest.useRealTimers());

const root = 'Dosar';

describe('backup în Google Drive', () => {
  it('scrie, citește, listează și șterge după cale', async () => {
    await cloud.writeFile(`${root}/manifest.json`, '{"ț":1}');
    await cloud.writeFile(`${root}/files/Dacia/RCA/a.jpg`, 'QUJD', 'base64');
    expect(await cloud.readFile(`${root}/manifest.json`)).toBe('{"ț":1}');
    expect(await cloud.exists(`${root}/files/Dacia/RCA/a.jpg`)).toBe(true);
    expect(await cloud.fileSize(`${root}/files/Dacia/RCA/a.jpg`)).toBe(4);
    expect((await cloud.listDir(root)).sort()).toEqual(['files', 'manifest.json']);
    await cloud.deleteFile(`${root}/manifest.json`);
    expect(await cloud.exists(`${root}/manifest.json`)).toBe(false);
    // În coșul de gunoi, nu șters definitiv.
    expect([...drive.files.values()].find(f => f.name === 'manifest.json')?.trashed).toBe(true);
  });

  it('fișierele urcate în paralel nu dublează folderele', async () => {
    await Promise.all(
      ['a', 'b', 'c', 'd'].map(n =>
        cloud.writeFile(`${root}/files/Ana/Acte/${n}.jpg`, 'QQ==', 'base64')
      )
    );
    for (const folder of [root, 'files', 'Ana', 'Acte']) {
      expect(drive.named(folder)).toHaveLength(1);
    }
    expect(await cloud.listDir(`${root}/files/Ana/Acte`)).toHaveLength(4);
  });

  it('a doua scriere pe aceeași cale actualizează fișierul, chiar simultan', async () => {
    await Promise.all([
      cloud.writeFile(`${root}/manifest.json`, 'vechi'),
      cloud.writeFile(`${root}/manifest.json`, 'nou'),
    ]);
    expect(drive.named('manifest.json')).toHaveLength(1);
    expect(await cloud.readFile(`${root}/manifest.json`)).toBe('nou');
  });

  it('fără internet „există?” aruncă, nu răspunde „nu”', async () => {
    drive.faults.push('offline', 'offline', 'offline', 'offline');
    const check = expect(cloud.exists(`${root}/manifest.json`)).rejects.toThrow('internetul');
    await jest.advanceTimersByTimeAsync(10_000);
    await check;
  });

  it('spațiu plin → CloudQuotaError; limita de viteză → se reîncearcă', async () => {
    const { CloudQuotaError, detectQuotaError } = require('@/services/cloud/errors');
    await cloud.writeFile(`${root}/a.json`, 'x');
    drive.faults.push({ status: 403, reason: 'storageQuotaExceeded' });
    const full = await cloud.writeFile(`${root}/b.json`, 'x').catch((e: unknown) => e);
    expect(full).toBeInstanceOf(CloudQuotaError);
    expect(detectQuotaError(full)).toBe(true);

    drive.faults.push({ status: 403, reason: 'userRateLimitExceeded' });
    const retried = cloud.writeFile(`${root}/b.json`, 'x');
    await jest.advanceTimersByTimeAsync(5_000);
    await retried;
    expect(drive.named('b.json')).toHaveLength(1);
  });

  it('token expirat → ia altul și continuă', async () => {
    await cloud.writeFile(`${root}/a.json`, 'x');
    drive.setToken('token-2');
    await cloud.writeFile(`${root}/a.json`, 'y');
    expect(auth.clearToken).toHaveBeenCalledWith('token-1');
    expect(await cloud.readFile(`${root}/a.json`)).toBe('y');
  });

  it('o încărcare întreruptă nu lasă un manifest gol sau pe jumătate', async () => {
    await cloud.writeFile(`${root}/manifest.json`, 'bun');
    drive.fileSystem.uploadAsync.mockRejectedValue(new Error('conexiune pierdută'));
    const write = expect(cloud.writeFile(`${root}/manifest.json`, 'nou')).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(20_000);
    await write;
    expect(drive.named('manifest.json')[0].content).toBe('bun');
  });

  it('răspunsul de eroare la descărcare nu devine conținut', async () => {
    await cloud.writeFile(`${root}/a.jpg`, 'QUJD', 'base64');
    drive.faults.push({ status: 403, reason: 'forbidden' });
    await expect(cloud.readFile(`${root}/a.jpg`, 'base64')).rejects.toThrow('403');
    expect(drive.local.size).toBe(0);
  });

  it('fișier șters definitiv din Drive → se urcă din nou', async () => {
    await cloud.writeFile(`${root}/a.json`, 'x');
    drive.files.delete(drive.named('a.json')[0].id);
    await cloud.writeFile(`${root}/a.json`, 'y');
    expect(await cloud.readFile(`${root}/a.json`)).toBe('y');
  });

  it('folderul șters din Drive are alt ID la următorul backup', async () => {
    const before = await cloud.rootFolderId(root);
    drive.files.get(before!)!.trashed = true;
    await jest.advanceTimersByTimeAsync(200_000);
    expect(await cloud.rootFolderId(root)).not.toBe(before);
  });

  it('nume dublate: conținutul mai nou și toate fișierele din ambele foldere', () => {
    const { buildPathIndex } = require('@/services/googleDrive/storage');
    const node = (
      id: string,
      name: string,
      parentId: string | null,
      at: string,
      isFolder = false
    ) => ({
      id,
      name,
      parentId,
      isFolder,
      size: 1,
      createdAt: at,
      modifiedAt: at,
    });
    const map = buildPathIndex([
      node('r1', root, 'my-drive', '1', true),
      node('r2', root, 'my-drive', '2', true),
      node('m1', 'manifest.json', 'r1', '3'),
      node('m2', 'manifest.json', 'r2', '4'),
      node('f1', 'a.jpg', 'r2', '5'),
    ]);
    expect(map.get(root).id).toBe('r1');
    expect(map.get(`${root}/manifest.json`).id).toBe('m2');
    expect(map.has(`${root}/a.jpg`)).toBe(true);
  });
});

describe('contul Google', () => {
  it('se conectează, apoi se deconectează', async () => {
    store.clear();
    expect(await cloud.isAvailable()).toBe(false);
    expect(await account.connectDrive()).toBe('maria@example.com');
    expect(auth.authorize).toHaveBeenCalledWith(true);
    expect(await cloud.isAvailable()).toBe(true);
    await account.disconnectDrive();
    expect(drive.requests.some(r => r.includes('oauth2.googleapis.com/revoke'))).toBe(true);
    expect(await cloud.isAvailable()).toBe(false);
  });

  it('acces retras → indisponibil; fără internet → tot disponibil', async () => {
    auth.authorize.mockResolvedValueOnce(null);
    expect(await cloud.isAvailable()).toBe(false);
    auth.authorize.mockRejectedValueOnce(
      Object.assign(new Error('x'), { code: 'ERR_DRIVE_NETWORK' })
    );
    expect(await cloud.isAvailable()).toBe(true);
  });

  it('renunțarea în ecranul Google nu conectează nimic', async () => {
    store.clear();
    auth.authorize.mockRejectedValueOnce(
      Object.assign(new Error('x'), { code: 'ERR_DRIVE_CANCELLED' })
    );
    const e = await account.connectDrive().catch((err: unknown) => err);
    expect(account.isDriveCancelled(e)).toBe(true);
    expect(store.size).toBe(0);
  });
});
