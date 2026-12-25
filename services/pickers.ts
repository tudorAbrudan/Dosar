/**
 * Selectoarele de sistem (galerie, fișiere) și trimiterea către alte aplicații.
 *
 * Pe Android fiecare e altă activitate, deci aplicația „iese" în fundal: fără marcajul de
 * aici, blocarea cu PIN ar porni după fiecare poză aleasă. Ecranele nu cheamă direct
 * `expo-image-picker` / `expo-document-picker` / `expo-sharing` / `Share`
 * (`scripts/platform-parity-audit.js`).
 */
import { Platform, Share, type ShareAction, type ShareContent } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';

let running = 0;

/** O activitate externă pornită de noi e pe ecran. */
export function isExternalActivityRunning(): boolean {
  return running > 0;
}

export async function withExternalActivity<T>(run: () => Promise<T>): Promise<T> {
  running++;
  try {
    return await run();
  } finally {
    // Rezultatul poate sosi înaintea evenimentului de revenire în prim-plan.
    setTimeout(() => {
      running--;
    }, 1000);
  }
}

/**
 * Pe Android selectorul de poze al sistemului nu cere permisiune, iar Google Play respinge
 * cererea de acces la toată galeria pentru o alegere ocazională.
 */
export async function ensurePhotoLibraryAccess(): Promise<boolean> {
  if (Platform.OS === 'android') return true;
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  return status === 'granted';
}

export function pickImages(
  options: ImagePicker.ImagePickerOptions
): Promise<ImagePicker.ImagePickerResult> {
  return withExternalActivity(() => ImagePicker.launchImageLibraryAsync(options));
}

export function pickDocument(
  options: DocumentPicker.DocumentPickerOptions
): Promise<DocumentPicker.DocumentPickerResult> {
  return withExternalActivity(() => DocumentPicker.getDocumentAsync(options));
}

export function shareFile(uri: string, options: Sharing.SharingOptions): Promise<void> {
  return withExternalActivity(() => Sharing.shareAsync(uri, options));
}

export function shareText(content: ShareContent): Promise<ShareAction> {
  return withExternalActivity(() => Share.share(content));
}
