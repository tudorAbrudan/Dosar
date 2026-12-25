/**
 * Verificarea PIN-ului aplicației, cu pauze după încercări greșite.
 *
 * Un PIN de 4 cifre are 10.000 de variante. După {@link FREE_ATTEMPTS} greșeli fiecare
 * încercare cere o pauză tot mai lungă. Contorul stă în SecureStore, nu în memorie: altfel
 * închiderea aplicației l-ar reseta.
 */
import * as SecureStore from 'expo-secure-store';

import { db } from './db';
import { clearAppLockPin, getAppLockPin, isOnboardingDone, setAppLockEnabled } from './settings';

const KEY_FAILURES = 'app_lock_pin_failures';

export const FREE_ATTEMPTS = 5;
/** Pauza după a 5-a greșeală, a 6-a, …; ultima se repetă. */
const WAIT_SECONDS = [30, 60, 5 * 60, 15 * 60, 60 * 60];

export interface PinCheck {
  ok: boolean;
  /** Secunde până la următoarea încercare; 0 = se poate încerca imediat. */
  waitSeconds: number;
}

interface Failures {
  count: number;
  lastAt: number;
}

function waitAfter(count: number): number {
  if (count < FREE_ATTEMPTS) return 0;
  return WAIT_SECONDS[Math.min(count - FREE_ATTEMPTS, WAIT_SECONDS.length - 1)];
}

async function readFailures(): Promise<Failures> {
  try {
    const raw = await SecureStore.getItemAsync(KEY_FAILURES);
    const parsed = raw ? (JSON.parse(raw) as Partial<Failures>) : null;
    if (typeof parsed?.count === 'number' && typeof parsed.lastAt === 'number') {
      return { count: parsed.count, lastAt: parsed.lastAt };
    }
  } catch {
    // Contor ilizibil: se pornește de la zero, ca userul să nu rămână blocat afară.
  }
  return { count: 0, lastAt: 0 };
}

async function saveFailures(failures: Failures): Promise<void> {
  await SecureStore.setItemAsync(KEY_FAILURES, JSON.stringify(failures));
}

export async function clearPinFailures(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY_FAILURES);
}

/**
 * Pe iOS SecureStore supraviețuiește dezinstalării. Cine reinstala fiindcă a uitat PIN-ul
 * (sfatul din Setări → Securitate) rămânea blocat definitiv, într-o aplicație goală. O
 * instalare nouă, fără nicio dată, n-are ce proteja: blocarea veche se șterge.
 */
export async function dropLockFromPreviousInstall(): Promise<boolean> {
  if (await isOnboardingDone()) return false;
  const row = await db.getFirstAsync<{ has_data: number }>(
    `SELECT EXISTS(SELECT 1 FROM documents) OR EXISTS(SELECT 1 FROM persons)
         OR EXISTS(SELECT 1 FROM vehicles) OR EXISTS(SELECT 1 FROM properties)
         OR EXISTS(SELECT 1 FROM cards) OR EXISTS(SELECT 1 FROM animals)
         OR EXISTS(SELECT 1 FROM companies) AS has_data`
  );
  if (!row || row.has_data) return false;
  await setAppLockEnabled(false);
  await clearAppLockPin();
  await clearPinFailures();
  return true;
}

export async function checkAppLockPin(pin: string): Promise<PinCheck> {
  const now = Date.now();
  const failures = await readFailures();
  // Ceasul dat înapoi n-are voie nici să scurteze pauza, nici s-o lungească la nesfârșit.
  if (failures.lastAt > now) {
    failures.lastAt = now;
    await saveFailures(failures);
  }
  const left = waitAfter(failures.count) - Math.floor((now - failures.lastAt) / 1000);
  if (left > 0) return { ok: false, waitSeconds: left };

  if ((await getAppLockPin()) === pin) {
    if (failures.count > 0) await clearPinFailures();
    return { ok: true, waitSeconds: 0 };
  }
  const count = failures.count + 1;
  await saveFailures({ count, lastAt: now });
  return { ok: false, waitSeconds: waitAfter(count) };
}
