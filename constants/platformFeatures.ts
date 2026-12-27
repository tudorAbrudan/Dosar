/**
 * Singurul loc unde o funcție are voie să existe doar pe o platformă.
 *
 * Aplicația se livrează la fel pe iOS și Android, din același cod și cu aceeași versiune.
 * Ce nu se poate face la fel (iCloud nu există pe Android) se declară aici, cu
 * alternativa de pe cealaltă platformă; restul codului întreabă `FEATURES`, nu
 * `Platform.OS`. Păzit de `scripts/platform-parity-audit.js`.
 */
import { Platform } from 'react-native';

const ios = Platform.OS === 'ios';

export const FEATURES = {
  /**
   * Partajare live între conturi (CloudKit). Doar iOS.
   * Pe Android, și între platforme: pachetul de entitate (`services/entityPackage.ts`).
   */
  icloudSharing: ios,
  /**
   * Backup-ul automat merge în Google Drive, cu un cont conectat din aplicație. Doar Android.
   * Pe iOS: iCloud Drive, cu contul telefonului (`services/cloudStorage.ts` alege).
   */
  googleDrive: Platform.OS === 'android',
} as const;

/** Unde ajunge backup-ul automat, pentru texte: „în iCloud”, „Google Drive-ul tău”. */
export const CLOUD_NAME = ios ? 'iCloud' : 'Google Drive';

/** Contul de care depinde backup-ul, pentru texte: „cu același Apple ID”. */
export const CLOUD_ACCOUNT = ios ? 'Apple ID' : 'cont Google';

/** Magazinul din care s-a instalat aplicația, pentru texte. */
export const STORE_NAME = ios ? 'App Store' : 'Google Play';

/** Cum numește telefonul deblocarea biometrică, pentru texte. */
export const BIOMETRIC_NAME = ios ? 'Face ID / Touch ID' : 'amprentă / față';
