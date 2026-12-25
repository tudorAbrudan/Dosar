/**
 * Blocarea dosarului medical: la deschiderea lui și după 5 minute în fundal.
 *
 * - Cu App Lock pornit, deblocarea e cea a aplicației (biometrie sau PIN).
 * - Fără App Lock nu există PIN, deci se cere deblocarea telefonului (biometrie sau codul
 *   lui). Un telefon fără nicio blocare n-are cu ce verifica: dosarul rămâne deschis, ca
 *   userul să nu piardă accesul la propriile date.
 */
import { useEffect, useRef, useState, useCallback } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { useAppLock } from './useAppLock';
import type { PinCheck } from '@/services/appLockPin';
import { getMedicalAppLockEnabled } from '@/services/settings';

const MEDICAL_TIMEOUT_MS = 5 * 60 * 1000;

interface MedicalLockState {
  /** Până se citesc setările nu se știe dacă dosarul e blocat: nu se arată conținut. */
  loading: boolean;
  locked: boolean;
  /** Există o deblocare în afară de PIN (biometrie sau codul telefonului). */
  biometricAvailable: boolean;
  unlockWithBiometric(): Promise<boolean>;
  /** `null` când App Lock e oprit: nu există PIN de introdus. */
  unlockWithPin: ((pin: string) => Promise<PinCheck>) | null;
}

export function useMedicalLock(): MedicalLockState {
  const base = useAppLock();
  const [medicalLocked, setMedicalLocked] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [phoneSecured, setPhoneSecured] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const backgroundedAtRef = useRef<number | null>(null);

  useEffect(() => {
    void Promise.all([
      getMedicalAppLockEnabled().then(setEnabled),
      LocalAuthentication.getEnrolledLevelAsync().then(level =>
        setPhoneSecured(level !== LocalAuthentication.SecurityLevel.NONE)
      ),
    ])
      .catch(() => {
        // Setare sau stare necitibilă: rămân valorile inițiale.
      })
      .finally(() => setSettingsLoaded(true));
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (next === 'background' || next === 'inactive') {
        backgroundedAtRef.current = Date.now();
      } else if (next === 'active') {
        const bgAt = backgroundedAtRef.current;
        if (bgAt != null && Date.now() - bgAt > MEDICAL_TIMEOUT_MS) {
          setMedicalLocked(true);
        }
        backgroundedAtRef.current = null;
      }
    });
    return () => sub.remove();
  }, []);

  const { lockEnabled, unlockWithBiometric: unlockApp, unlockWithPin: unlockAppWithPin } = base;

  const unlockWithBiometric = useCallback(async () => {
    const ok = lockEnabled
      ? await unlockApp()
      : (await LocalAuthentication.authenticateAsync({ promptMessage: 'Deschide dosarul medical' }))
          .success;
    if (ok) setMedicalLocked(false);
    return ok;
  }, [lockEnabled, unlockApp]);

  const unlockWithPin = useCallback(
    async (pin: string) => {
      const result = await unlockAppWithPin(pin);
      if (result.ok) setMedicalLocked(false);
      return result;
    },
    [unlockAppWithPin]
  );

  return {
    loading: base.loading || !settingsLoaded,
    locked: enabled && (base.locked || (medicalLocked && (lockEnabled || phoneSecured))),
    biometricAvailable: lockEnabled ? base.biometricAvailable : phoneSecured,
    unlockWithBiometric,
    unlockWithPin: lockEnabled ? unlockWithPin : null,
  };
}
