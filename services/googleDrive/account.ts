/** Conectarea și deconectarea contului Google în care se face backup-ul pe Android. */
import { emit } from '../events';
import { getGoogleDriveAccount, setGoogleDriveAccount } from '../settings';
import { forgetAccessToken, getAccessToken, requestDriveAccess } from './auth';
import { fetchAccountEmail } from './client';
import { forgetDriveIndex } from './storage';

export { isDriveCancelled } from './auth';

/** Adresa contului conectat; null = niciun cont. */
export function getDriveAccount(): Promise<string | null> {
  return getGoogleDriveAccount();
}

/**
 * Cere accesul la Drive și reține contul. Întoarce adresa lui.
 *
 * @throws când utilizatorul renunță (vezi `isDriveCancelled`), Google refuză sau nu e internet.
 */
export async function connectDrive(): Promise<string> {
  await requestDriveAccess();
  forgetDriveIndex();
  const email = await fetchAccountEmail();
  await setGoogleDriveAccount(email);
  emit('cloud:account');
  return email;
}

/**
 * Retrage accesul aplicației și uită contul; fișierele din Drive rămân ale utilizatorului.
 * Fără internet contul e uitat doar aici, iar accesul se poate retrage din contul Google.
 */
export async function disconnectDrive(): Promise<void> {
  try {
    const token = await getAccessToken();
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    await forgetAccessToken(token);
  } catch {
    // contul se uită oricum
  }
  forgetDriveIndex();
  await setGoogleDriveAccount(null);
  emit('cloud:account');
}
