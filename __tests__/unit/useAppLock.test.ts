import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { useAppLock } from '@/hooks/useAppLock';
import * as settings from '@/services/settings';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: jest.fn(async () => false),
  supportedAuthenticationTypesAsync: jest.fn(async () => []),
  authenticateAsync: jest.fn(),
}));

let background: () => void;

beforeEach(() => {
  mockStore.clear();
  const handlers = new Set<(s: string) => void>();
  background = () => handlers.forEach(h => h('background'));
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
