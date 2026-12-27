/**
 * Accesul la Google Drive pe Android: tokenul și erorile lui.
 *
 * Accesul e `drive.file`: aplicația vede doar fișierele pe care le-a creat ea. Tokenul vine de la
 * serviciile Google ale telefonului și trăiește doar în memorie; pe disc rămâne numai adresa
 * contului (vezi `account.ts`).
 */
import { GoogleDriveAuth } from '@/modules/google-drive-auth/src';
import { withExternalActivity } from '../pickers';
import { getGoogleDriveAccount } from '../settings';

/** Tokenul Google e valabil o oră; îl recerem mai des, din memoria serviciilor Google. */
const TOKEN_TTL_MS = 10 * 60 * 1000;

let cached: { token: string; at: number } | null = null;

function errorCode(e: unknown): string | null {
  return e instanceof Error && 'code' in e && typeof e.code === 'string' ? e.code : null;
}

/** Utilizatorul a închis ecranul Google: nu e o eroare de afișat. */
export function isDriveCancelled(e: unknown): boolean {
  return errorCode(e) === 'ERR_DRIVE_CANCELLED';
}

function describeAuthError(e: unknown): Error {
  switch (errorCode(e)) {
    case 'ERR_DRIVE_NETWORK':
      return new Error('Nu s-a putut contacta Google. Verifică internetul.');
    case 'ERR_DRIVE_CONFIG':
      return new Error('Google nu recunoaște această versiune a aplicației.');
    default:
      return new Error('Conectarea la contul Google nu a reușit. Încearcă din nou.');
  }
}

/** Accesul la Drive lipsește sau a fost retras: utilizatorul trebuie să reconecteze contul. */
export class DriveAccessError extends Error {
  constructor() {
    super('Contul Google nu mai e conectat. Reconectează-l din Setări → Google Drive Backup.');
    this.name = 'DriveAccessError';
  }
}

export async function getAccessToken(): Promise<string> {
  if (cached && Date.now() - cached.at < TOKEN_TTL_MS) return cached.token;
  let token: string | null = null;
  try {
    token = (await GoogleDriveAuth?.authorize(false)) ?? null;
  } catch (e) {
    throw describeAuthError(e);
  }
  if (!token) throw new DriveAccessError();
  cached = { token, at: Date.now() };
  return token;
}

/** Serverul a refuzat tokenul: următoarea cerere ia altul. */
export async function forgetAccessToken(token: string): Promise<void> {
  if (cached?.token === token) cached = null;
  await GoogleDriveAuth?.clearToken(token).catch(() => undefined);
}

/**
 * Contul e conectat și accesul n-a fost retras. Fără internet răspunde tot „da”: backup-ul e
 * doar întârziat, iar un avertisment „nu funcționează” ar fi fals.
 */
export async function isDriveConnected(): Promise<boolean> {
  if (!GoogleDriveAuth || !(await getGoogleDriveAccount())) return false;
  try {
    await getAccessToken();
    return true;
  } catch (e) {
    return !(e instanceof DriveAccessError);
  }
}

/**
 * Deschide ecranul Google și cere accesul la Drive.
 *
 * @throws când utilizatorul renunță (vezi `isDriveCancelled`) sau Google refuză.
 */
export async function requestDriveAccess(): Promise<void> {
  const auth = GoogleDriveAuth;
  if (!auth) throw new Error('Google Drive nu e disponibil pe acest telefon.');
  let token: string | null;
  try {
    token = await withExternalActivity(() => auth.authorize(true));
  } catch (e) {
    throw isDriveCancelled(e) ? e : describeAuthError(e);
  }
  if (!token) {
    throw new Error('Dosar are nevoie de accesul la Google Drive ca să poată salva backup-ul.');
  }
  cached = { token, at: Date.now() };
}
