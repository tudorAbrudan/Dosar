import { getShareExtensionKey } from 'expo-share-intent';

/**
 * Interceptează URL-urile generate de Share Extension (…dataUrl=<cheie>…) și
 * deschide aplicația normal. Fără interceptare, expo-router ar încerca să deschidă
 * path-ul brut → +not-found. Ecranul potrivit (document nou sau pachet primit) îl alege
 * `_layout.tsx`, după ce știe ce fișiere au venit.
 * (Fișier special expo-router: rulează la orice deep link, cold și warm start.)
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    if (path.includes(`dataUrl=${getShareExtensionKey()}`)) {
      return '/';
    }
    return path;
  } catch {
    return '/';
  }
}
