import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { useMedicalLock } from '@/hooks/useMedicalLock';
import * as settings from '@/services/settings';

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  hasHardwareAsync: jest.fn(async () => true),
  supportedAuthenticationTypesAsync: jest.fn(async () => []),
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));

const auth = jest.mocked(LocalAuthentication);

async function open() {
  const view = renderHook(() => useMedicalLock());
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view.result;
}

beforeEach(() => {
  jest.spyOn(settings, 'getAppLockEnabled').mockResolvedValue(false);
  jest.spyOn(settings, 'getMedicalAppLockEnabled').mockResolvedValue(true);
  auth.getEnrolledLevelAsync.mockResolvedValue(3);
  auth.authenticateAsync.mockReset().mockResolvedValue({ success: true });
});

it('fără App Lock, dosarul se deschide abia după deblocarea telefonului', async () => {
  const lock = await open();
  expect(lock.current.locked).toBe(true);
  expect(lock.current.unlockWithPin).toBeNull();

  auth.authenticateAsync.mockResolvedValueOnce({ success: false, error: 'user_cancel' });
  await act(async () => void (await lock.current.unlockWithBiometric()));
  expect(lock.current.locked).toBe(true);

  await act(async () => void (await lock.current.unlockWithBiometric()));
  expect(auth.authenticateAsync).toHaveBeenCalledTimes(2);
  expect(lock.current.locked).toBe(false);
});

it('pe un telefon fără nicio blocare dosarul rămâne accesibil', async () => {
  auth.getEnrolledLevelAsync.mockResolvedValue(0);
  expect((await open()).current.locked).toBe(false);
});

it('oprită din Setări, nu cere nimic', async () => {
  jest.spyOn(settings, 'getMedicalAppLockEnabled').mockResolvedValue(false);
  expect((await open()).current.locked).toBe(false);
});

it('cu App Lock, PIN-ul aplicației deschide și dosarul', async () => {
  jest.spyOn(settings, 'isOnboardingDone').mockResolvedValue(true);
  jest.spyOn(settings, 'getAppLockEnabled').mockResolvedValue(true);
  jest.spyOn(settings, 'getAppLockPin').mockResolvedValue('1234');
  const lock = await open();
  expect(lock.current.locked).toBe(true);
  await act(async () => void (await lock.current.unlockWithPin?.('0000')));
  expect(lock.current.locked).toBe(true);
  await act(async () => void (await lock.current.unlockWithPin?.('1234')));
  expect(lock.current.locked).toBe(false);
});
