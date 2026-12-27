import { requireOptionalNativeModule } from 'expo-modules-core';

export type DriveAuthErrorCode =
  | 'ERR_DRIVE_NETWORK'
  | 'ERR_DRIVE_CANCELLED'
  | 'ERR_DRIVE_CONFIG'
  | 'ERR_DRIVE_BUSY'
  | 'ERR_DRIVE_AUTH';

interface GoogleDriveAuthModule {
  /** Token de acces; `null` = utilizatorul nu a dat (sau a retras) accesul la Drive. */
  authorize(interactive: boolean): Promise<string | null>;
  clearToken(token: string): Promise<void>;
}

/** `null` pe iOS: acolo backup-ul merge în iCloud, cu contul telefonului. */
export const GoogleDriveAuth =
  requireOptionalNativeModule<GoogleDriveAuthModule>('GoogleDriveAuth');
