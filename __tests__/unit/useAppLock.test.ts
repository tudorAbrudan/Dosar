import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useAppLock } from '@/hooks/useAppLock';
import { db } from '@/services/db';
import * as settings from '@/services/settings';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: jest.fn(async () => false),
  getEnrolledLevelAsync: jest.fn(async () => 0),
  SecurityLevel: { NONE: 0 },
  supportedAuthenticationTypesAsync: jest.fn(async () => []),
  authenticateAsync: jest.fn(),
}));

let background: () => void;
let activate: () => void;

beforeEach(() => {
  mockStore.clear();
  jest.spyOn(settings, 'isOnboardingDone').mockResolvedValue(true);
  const handlers = new Set<(s: string) => void>();
  background = () => handlers.forEach(h => h('background'));
  activate = () => [...handlers].forEach(h => h('active'));
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, h) => {
    handlers.add(h as (s: string) => void);
    return { remove: () => handlers.delete(h as (s: string) => void) } as never;
  });
});

async function mount() {
  const hook = renderHook(() => useAppLock());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

it('blocarea activată din Setări funcționează la prima ieșire, fără repornire', async () => {
  const { result } = await mount();
  await act(async () => {
    await settings.setAppLockPin('1234');
    await settings.setAppLockEnabled(true);
  });
  expect(result.current.locked).toBe(false);
  act(() => background());
  expect(result.current.locked).toBe(true);
  await act(async () => void (await result.current.unlockWithPin('1234')));
  expect(result.current.locked).toBe(false);
});

it('după dezactivare nu mai blochează (PIN-ul nu mai există)', async () => {
  mockStore.set('app_lock_enabled', 'true');
  const { result } = await mount();
  expect(result.current.locked).toBe(true);
  await act(async () => {
    await settings.setAppLockEnabled(false);
    await settings.clearAppLockPin();
  });
  act(() => background());
  expect(result.current.locked).toBe(false);
});

describe('PIN greșit', () => {
  const wrong = async (hook: Awaited<ReturnType<typeof mount>>) => {
    let result = { ok: true, waitSeconds: 0 };
    await act(async () => {
      result = await hook.result.current.unlockWithPin('0000');
    });
    return result;
  };
  beforeEach(() => {
    mockStore.set('app_lock_enabled', 'true').set('app_lock_pin', '1234');
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000_000);
  });
  afterEach(() => jest.mocked(Date.now).mockRestore());

  it('după 5 greșeli cere o pauză, care rămâne și după repornire', async () => {
    const hook = await mount();
    for (let i = 0; i < 4; i++) expect((await wrong(hook)).waitSeconds).toBe(0);
    expect((await wrong(hook)).waitSeconds).toBe(30);

    const restarted = await mount();
    jest.mocked(Date.now).mockReturnValue(1_000_010_000);
    await act(async () => {
      // PIN-ul bun nu se verifică în pauză: altfel ghicirea ar continua.
      expect(await restarted.result.current.unlockWithPin('1234')).toEqual({
        ok: false,
        waitSeconds: 20,
      });
    });
    expect(restarted.result.current.locked).toBe(true);

    jest.mocked(Date.now).mockReturnValue(1_000_031_000);
    expect((await wrong(restarted)).waitSeconds).toBe(60);
    jest.mocked(Date.now).mockReturnValue(1_000_092_000);
    await act(async () => void (await restarted.result.current.unlockWithPin('1234')));
    expect(restarted.result.current.locked).toBe(false);
    expect((await wrong(restarted)).waitSeconds).toBe(0); // contorul a pornit de la zero
  });

  it('ceasul dat înapoi nu blochează la nesfârșit', async () => {
    const hook = await mount();
    for (let i = 0; i < 5; i++) await wrong(hook);
    jest.mocked(Date.now).mockReturnValue(1_000);
    expect((await wrong(hook)).waitSeconds).toBe(30);
    jest.mocked(Date.now).mockReturnValue(32_000);
    await act(async () => void (await hook.result.current.unlockWithPin('1234')));
    expect(hook.result.current.locked).toBe(false);
  });
});

it('pornită cu telefonul blocat, recitește setarea la deschidere', async () => {
  mockStore.set('app_lock_enabled', 'true');
  jest.spyOn(settings, 'getAppLockEnabled').mockRejectedValueOnce(new Error('interaction'));
  const { result } = renderHook(() => useAppLock());
  await act(async () => undefined);
  expect(result.current.loading).toBe(true); // nu se arată conținut până nu se știe

  await act(async () => activate());
  await waitFor(() => expect(result.current.locked).toBe(true));
});

it('PIN-ul rămas în Keychain după reinstalare nu blochează o aplicație goală', async () => {
  mockStore.set('app_lock_enabled', 'true').set('app_lock_pin', '1234');
  jest.mocked(settings.isOnboardingDone).mockResolvedValue(false);
  const getFirst = jest.spyOn(db, 'getFirstAsync');

  getFirst.mockResolvedValue({ has_data: 1 });
  expect((await mount()).result.current.locked).toBe(true);

  getFirst.mockResolvedValue({ has_data: 0 });
  expect((await mount()).result.current.locked).toBe(false);
  expect(mockStore.has('app_lock_pin')).toBe(false);
  getFirst.mockRestore();
});
