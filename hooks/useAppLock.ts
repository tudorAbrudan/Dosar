import { useEffect, useState, useCallback } from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { on } from '@/services/events';
import { isExternalActivityRunning } from '@/services/pickers';
import * as settings from '@/services/settings';

const PICKER_GRACE_MS = 2 * 60 * 1000;

export function useAppLock() {
  const [lockEnabled, setLockEnabledState] = useState(false);
  const [locked, setLocked] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  /** Până se citește setarea nu știm dacă aplicația e blocată: nu se arată conținut. */
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    settings
      .getAppLockEnabled()
      .then(enabled => {
        setLockEnabledState(enabled);
        if (enabled) setLocked(true);
      })
      .catch(() => {
        // SecureStore inaccesibil: fără PIN citibil, o blocare n-ar mai putea fi deschisă.
      })
      .finally(() => setLoading(false));
  }, []);

  // Activarea / dezactivarea din Setări se aplică imediat. Altfel blocarea pornea abia
  // după repornirea aplicației, iar după dezactivare (PIN șters) o ieșire din aplicație
  // o bloca fără să existe un PIN bun.
  useEffect(
    () =>
      on('settings:changed', () => {
        settings
          .getAppLockEnabled()
          .then(enabled => {
            setLockEnabledState(enabled);
            if (!enabled) setLocked(false);
          })
          .catch(() => undefined);
      }),
    []
  );

  useEffect(() => {
    if (!lockEnabled) return;
    LocalAuthentication.hasHardwareAsync().then(has => {
      if (has)
        LocalAuthentication.supportedAuthenticationTypesAsync().then(() =>
          setBiometricAvailable(true)
        );
    });
  }, [lockEnabled]);

  useEffect(() => {
    if (!lockEnabled) return;
    // Ieșit într-un selector de poze / fișiere deschis de noi (Android): blocăm la
    // întoarcere doar dacă a durat mult — telefonul putea rămâne nesupravegheat acolo.
    let leftForPickerAt: number | null = null;
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'background') {
        if (Platform.OS === 'android' && isExternalActivityRunning()) leftForPickerAt = Date.now();
        else setLocked(true);
      } else if (nextState === 'active' && leftForPickerAt !== null) {
        if (Date.now() - leftForPickerAt > PICKER_GRACE_MS) setLocked(true);
        leftForPickerAt = null;
      }
    });
    return () => sub.remove();
  }, [lockEnabled]);

  const unlockWithBiometric = useCallback(async (): Promise<boolean> => {
    const { success } = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Deschide aplicația',
    });
    if (success) setLocked(false);
    return success;
  }, []);

  const unlockWithPin = useCallback(async (pin: string): Promise<boolean> => {
    const stored = await settings.getAppLockPin();
    if (stored === pin) {
      setLocked(false);
      return true;
    }
    return false;
  }, []);

  return {
    lockEnabled,
    locked: lockEnabled && locked,
    biometricAvailable,
    unlockWithBiometric,
    unlockWithPin,
    loading,
  };
}
