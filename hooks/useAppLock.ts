import { useEffect, useState, useCallback } from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { on } from '@/services/events';
import {
  checkAppLockPin,
  clearPinFailures,
  dropLockFromPreviousInstall,
  type PinCheck,
} from '@/services/appLockPin';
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
    let retry: { remove(): void } | null = null;
    let cancelled = false;
    const read = async () => {
      try {
        const enabled =
          (await settings.getAppLockEnabled()) &&
          !(await dropLockFromPreviousInstall().catch(() => false));
        if (cancelled) return;
        setLockEnabledState(enabled);
        if (enabled) setLocked(true);
      } catch {
        // Pornită în fundal (o notificare iCloud) cu telefonul blocat, aplicația nu poate
        // citi SecureStore. Setarea se recitește când userul o deschide; altfel blocarea
        // rămânea oprită până la următoarea pornire.
        if (!cancelled && AppState.currentState !== 'active') {
          retry ??= AppState.addEventListener('change', s => {
            if (s === 'active') void read();
          });
          return;
        }
        // Inaccesibil și cu aplicația deschisă: fără PIN citibil, o blocare n-ar mai putea
        // fi deschisă.
      }
      retry?.remove();
      retry = null;
      if (!cancelled) setLoading(false);
    };
    void read();
    return () => {
      cancelled = true;
      retry?.remove();
    };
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
    // Nu doar senzorul: fără amprentă, față sau cod setate pe telefon, promptul eșuează
    // imediat, iar ecranul de blocare arăta „Autentificare eșuată” la fiecare deschidere.
    Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.getEnrolledLevelAsync(),
    ])
      .then(([hasHardware, level]) =>
        setBiometricAvailable(hasHardware && level !== LocalAuthentication.SecurityLevel.NONE)
      )
      .catch(() => undefined);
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
    if (success) {
      setLocked(false);
      void clearPinFailures().catch(() => undefined);
    }
    return success;
  }, []);

  const unlockWithPin = useCallback(async (pin: string): Promise<PinCheck> => {
    const result = await checkAppLockPin(pin);
    if (result.ok) setLocked(false);
    return result;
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
