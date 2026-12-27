import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { EntityType, DocumentType, SnapshotFrequency } from '@/types';
import { ALL_ENTITY_TYPES, STANDARD_DOC_TYPES, DEFAULT_VISIBLE_DOC_TYPES } from '@/types';
import { emit } from './events';

const KEY_NOTIF_DAYS = 'settings_notif_days';
const KEY_APP_LOCK_ENABLED = 'app_lock_enabled';
const KEY_APP_LOCK_PIN = 'app_lock_pin';
const KEY_PUSH_ENABLED = 'settings_push_enabled';
const KEY_CLOUD_BACKUP_ENABLED = 'cloud_backup_enabled';
const KEY_CLOUD_IGNORED_UPLOADED_AT = 'cloud_ignored_uploaded_at';
const KEY_CLOUD_SNAPSHOT_FREQUENCY = 'cloud_snapshot_frequency';
const KEY_CLOUD_SNAPSHOT_RETENTION = 'cloud_snapshot_retention';
const KEY_CLOUD_ENCRYPTION_ENABLED = 'cloud_encryption_enabled';
const KEY_CLOUD_FOLDER_ID = 'cloud_folder_id';
const KEY_GOOGLE_DRIVE_ACCOUNT = 'google_drive_account';
const KEY_SHARING_BETA_ENABLED = 'sharing_beta_enabled';

const VALID_FREQUENCIES: readonly SnapshotFrequency[] = [
  'off',
  'daily',
  'every3days',
  'weekly',
  'monthly',
];

export async function getNotificationDays(): Promise<number> {
  const v = await AsyncStorage.getItem(KEY_NOTIF_DAYS);
  if (v == null) return 7;
  const n = parseInt(v, 10);
  return isNaN(n) ? 7 : Math.max(1, Math.min(90, n));
}

export async function setNotificationDays(days: number): Promise<void> {
  const v = Math.max(1, Math.min(90, days));
  await AsyncStorage.setItem(KEY_NOTIF_DAYS, String(v));
}

export async function getPushEnabled(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_PUSH_ENABLED);
  return v !== 'false';
}

export async function setPushEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_PUSH_ENABLED, enabled ? 'true' : 'false');
}

export async function getCloudBackupEnabled(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_CLOUD_BACKUP_ENABLED);
  return v === 'true';
}

export async function setCloudBackupEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_CLOUD_BACKUP_ENABLED, enabled ? 'true' : 'false');
}

/** Adresa contului Google în care se face backup-ul (Android); null = neconectat. */
export async function getGoogleDriveAccount(): Promise<string | null> {
  return AsyncStorage.getItem(KEY_GOOGLE_DRIVE_ACCOUNT);
}

export async function setGoogleDriveAccount(email: string | null): Promise<void> {
  if (email) await AsyncStorage.setItem(KEY_GOOGLE_DRIVE_ACCOUNT, email);
  else await AsyncStorage.removeItem(KEY_GOOGLE_DRIVE_ACCOUNT);
}

/** Folderul din Drive în care au ajuns fișierele marcate ca urcate (Android). */
export async function getCloudFolderId(): Promise<string | null> {
  return AsyncStorage.getItem(KEY_CLOUD_FOLDER_ID);
}

export async function setCloudFolderId(id: string): Promise<void> {
  await AsyncStorage.setItem(KEY_CLOUD_FOLDER_ID, id);
}

/** Feature flag Beta: partajare entități între conturi (CloudKit). Off by default. */
export async function getSharingBetaEnabled(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_SHARING_BETA_ENABLED);
  return v === 'true';
}

export async function setSharingBetaEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_SHARING_BETA_ENABLED, enabled ? 'true' : 'false');
}

export async function getCloudIgnoredUploadedAt(): Promise<number | null> {
  const v = await AsyncStorage.getItem(KEY_CLOUD_IGNORED_UPLOADED_AT);
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function setCloudIgnoredUploadedAt(timestamp: number): Promise<void> {
  await AsyncStorage.setItem(KEY_CLOUD_IGNORED_UPLOADED_AT, String(timestamp));
}

export async function getCloudSnapshotFrequency(): Promise<SnapshotFrequency> {
  const v = await AsyncStorage.getItem(KEY_CLOUD_SNAPSHOT_FREQUENCY);
  return VALID_FREQUENCIES.includes(v as SnapshotFrequency) ? (v as SnapshotFrequency) : 'weekly';
}

export async function setCloudSnapshotFrequency(value: SnapshotFrequency): Promise<void> {
  await AsyncStorage.setItem(KEY_CLOUD_SNAPSHOT_FREQUENCY, value);
}

export async function getCloudSnapshotRetention(): Promise<number> {
  const v = await AsyncStorage.getItem(KEY_CLOUD_SNAPSHOT_RETENTION);
  if (v == null) return 4;
  const n = Number(v);
  if (!Number.isFinite(n)) return 4;
  return Math.max(1, Math.min(20, Math.trunc(n)));
}

export async function setCloudSnapshotRetention(value: number): Promise<void> {
  const clamped = Math.max(1, Math.min(20, Math.trunc(value)));
  await AsyncStorage.setItem(KEY_CLOUD_SNAPSHOT_RETENTION, String(clamped));
}

export async function getCloudEncryptionEnabled(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_CLOUD_ENCRYPTION_ENABLED);
  return v === 'true';
}

export async function setCloudEncryptionEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_CLOUD_ENCRYPTION_ENABLED, enabled ? 'true' : 'false');
}

export async function getAppLockEnabled(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const v = await SecureStore.getItemAsync(KEY_APP_LOCK_ENABLED);
  return v === 'true';
}

export async function setAppLockEnabled(enabled: boolean): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.setItemAsync(KEY_APP_LOCK_ENABLED, enabled ? 'true' : 'false');
  emit('settings:changed');
}

export async function getAppLockPin(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  return await SecureStore.getItemAsync(KEY_APP_LOCK_PIN);
}

export async function setAppLockPin(pin: string): Promise<void> {
  if (Platform.OS === 'web') return;
  if (pin.length < 4) throw new Error('PIN-ul trebuie să aibă cel puțin 4 cifre.');
  await SecureStore.setItemAsync(KEY_APP_LOCK_PIN, pin);
}

export async function clearAppLockPin(): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.deleteItemAsync(KEY_APP_LOCK_PIN);
}

// ── Vizibilitate entități și tipuri de documente ──────────────────────────────

const KEY_VISIBLE_ENTITY_TYPES = 'settings_visible_entity_types';
const KEY_VISIBLE_DOC_TYPES = 'settings_visible_doc_types';
/**
 * Flag versionat: la fiecare wave de tipuri „late-added" bump versiunea (ex
 * `..._v2`) ca să forțeze backfill-ul să ruleze din nou pe utilizatorii care
 * au flag-ul vechi setat. Forma curentă acoperă wave-ul v1 = `medical_record`.
 */
const KEY_LATE_BACKFILL_DONE = 'settings_late_entity_backfill_v1';

/**
 * Tipuri de entități adăugate ÎN APP DUPĂ ce mulți utilizatori au customizat
 * lista de vizibilitate prin Onboarding sau Setări. Aceste tipuri nu pot fi
 * „debifate conștient" — pur și simplu nu existau la momentul customizării.
 *
 * Backfill-ul rulează O SINGURĂ DATĂ per user (gated de KEY_LATE_BACKFILL_DONE).
 * După prima rulare, dacă userul debifează explicit unul, alegerea e respectată
 * la următoarele citiri. Pentru un wave nou de tipuri adăugate târziu, bump
 * versiunea din KEY_LATE_BACKFILL_DONE și adaugă cheia aici.
 *
 * NU adăuga aici tipuri care implică risc de privacy / opt-in explicit
 * (medical_record e OK pentru că dosarul în sine nu conține date — doar pentru
 * documente atașate se cere consent AI separat în onboarding-ul medical).
 */
const LATE_ADDED_ENTITY_TYPES: EntityType[] = ['medical_record'];

export async function getVisibleEntityTypes(): Promise<EntityType[]> {
  const v = await AsyncStorage.getItem(KEY_VISIBLE_ENTITY_TYPES);
  if (!v) {
    // Fresh user — toate vizibile. Marcăm backfill-ul ca rulat ca să nu-l
    // mai aplicăm dacă userul debifează ulterior un tip late-added.
    await AsyncStorage.setItem(KEY_LATE_BACKFILL_DONE, '1');
    return [...ALL_ENTITY_TYPES];
  }
  try {
    const parsed = JSON.parse(v) as EntityType[];
    const stored = parsed.length > 0 ? parsed : [...ALL_ENTITY_TYPES];

    // Backfill ruleaza o singură dată per user.
    const backfillDone = await AsyncStorage.getItem(KEY_LATE_BACKFILL_DONE);
    if (backfillDone) return stored;

    const missing = LATE_ADDED_ENTITY_TYPES.filter(t => !stored.includes(t));
    if (missing.length === 0) {
      // Tipurile sunt deja în stored — marcăm flag-ul ca să sărim verificarea.
      await AsyncStorage.setItem(KEY_LATE_BACKFILL_DONE, '1');
      return stored;
    }
    const merged = [...stored, ...missing];
    await AsyncStorage.setItem(KEY_VISIBLE_ENTITY_TYPES, JSON.stringify(merged));
    await AsyncStorage.setItem(KEY_LATE_BACKFILL_DONE, '1');
    return merged;
  } catch {
    return [...ALL_ENTITY_TYPES];
  }
}

export async function setVisibleEntityTypes(types: EntityType[]): Promise<void> {
  await AsyncStorage.setItem(KEY_VISIBLE_ENTITY_TYPES, JSON.stringify(types));
  // Userul a interactionat conștient cu setarea — orice tip absent reflectă
  // decizie informată. Marcam backfill-ul ca rulat ca să nu re-activăm la
  // următoarea citire.
  await AsyncStorage.setItem(KEY_LATE_BACKFILL_DONE, '1');
  emit('settings:changed');
}

export async function getVisibleDocTypes(): Promise<DocumentType[]> {
  const v = await AsyncStorage.getItem(KEY_VISIBLE_DOC_TYPES);
  if (!v) return [...DEFAULT_VISIBLE_DOC_TYPES];
  try {
    const parsed = JSON.parse(v) as DocumentType[];
    return parsed.length > 0 ? parsed : [...DEFAULT_VISIBLE_DOC_TYPES];
  } catch {
    return [...DEFAULT_VISIBLE_DOC_TYPES];
  }
}

export async function setVisibleDocTypes(types: DocumentType[]): Promise<void> {
  await AsyncStorage.setItem(KEY_VISIBLE_DOC_TYPES, JSON.stringify(types));
  emit('settings:changed');
}

// ── Sugestii pe Acasă ─────────────────────────────────────────────────────────

const KEY_SHOW_ORPHANS_ON_HOME = 'settings_show_orphans_on_home';

export async function getShowOrphansOnHome(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_SHOW_ORPHANS_ON_HOME);
  return v !== 'false';
}

export async function setShowOrphansOnHome(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_SHOW_ORPHANS_ON_HOME, enabled ? 'true' : 'false');
  emit('settings:changed');
}

// ── Onboarding ────────────────────────────────────────────────────────────────

const KEY_ONBOARDING_DONE = 'settings_onboarding_done';

export async function isOnboardingDone(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_ONBOARDING_DONE);
  return v === 'true';
}

export async function setOnboardingDone(): Promise<void> {
  await AsyncStorage.setItem(KEY_ONBOARDING_DONE, 'true');
}

export async function resetOnboarding(): Promise<void> {
  await AsyncStorage.removeItem(KEY_ONBOARDING_DONE);
  await AsyncStorage.setItem(KEY_VISIBLE_DOC_TYPES, JSON.stringify([...DEFAULT_VISIBLE_DOC_TYPES]));
  await AsyncStorage.setItem(KEY_VISIBLE_ENTITY_TYPES, JSON.stringify([...ALL_ENTITY_TYPES]));
}

// ── Medical AI + FTS ─────────────────────────────────────────────────────────

const KEY_AI_MEDICAL_ALLOWED = 'ai_medical_allowed';
const KEY_MEDICAL_FTS_VERSION = 'medical_fts_version';
const KEY_MEDICAL_APP_LOCK_ENABLED = 'medical_app_lock_enabled';

/**
 * Întrerupătorul general „Asistent AI pe dosarele medicale". PORNIT implicit:
 * acordul real (Art. 9 GDPR) se dă pe fiecare dosar; comutatorul doar oprește
 * tot dintr-un loc. Până la 2026-10-13 era OPRIT implicit și bloca tăcut
 * acordurile date în dosare, cu mesajul fals „Ai dezactivat…".
 */
export async function getAiMedicalAllowed(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_AI_MEDICAL_ALLOWED);
  return v !== 'false';
}

export async function setAiMedicalAllowed(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_AI_MEDICAL_ALLOWED, enabled ? 'true' : 'false');
}

export async function getMedicalFtsVersion(): Promise<number> {
  const v = await AsyncStorage.getItem(KEY_MEDICAL_FTS_VERSION);
  return v ? Number.parseInt(v, 10) : 0;
}

export async function setMedicalFtsVersion(version: number): Promise<void> {
  await AsyncStorage.setItem(KEY_MEDICAL_FTS_VERSION, String(version));
}

export async function getMedicalAppLockEnabled(): Promise<boolean> {
  const v = await AsyncStorage.getItem(KEY_MEDICAL_APP_LOCK_ENABLED);
  // Default: true — medical data always requires auth unless explicitly disabled
  return v !== 'false';
}

export async function setMedicalAppLockEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(KEY_MEDICAL_APP_LOCK_ENABLED, enabled ? 'true' : 'false');
}

// ── Temă ──────────────────────────────────────────────────────────────────────

export type ThemePreference = 'light' | 'dark' | 'auto';

const KEY_THEME_PREFERENCE = 'settings_theme_preference';

export async function getThemePreference(): Promise<ThemePreference> {
  const v = await AsyncStorage.getItem(KEY_THEME_PREFERENCE);
  if (v === 'light' || v === 'dark' || v === 'auto') return v;
  return 'auto';
}

export async function setThemePreference(pref: ThemePreference): Promise<void> {
  await AsyncStorage.setItem(KEY_THEME_PREFERENCE, pref);
}

// ── CloudKit sharing — token DB-level (fetchDatabaseChanges) ──────────────────
// Separat de token-ul per-zonă (shared_entities.change_token, SQLite). Increment 2
// folosește doar scope='shared' (participant pull); 'private' rămâne inert până la
// Faza 2 (owner-ul își trage propria zonă pt. push-back).

const KEY_CK_DB_TOKEN_PREFIX = 'cloudkit_db_change_token_';
const KEY_CK_DB_SUBSCRIBED_PREFIX = 'cloudkit_db_subscribed_';

export async function getCloudKitDbChangeToken(
  scope: 'private' | 'shared'
): Promise<string | null> {
  return AsyncStorage.getItem(`${KEY_CK_DB_TOKEN_PREFIX}${scope}`);
}

export async function setCloudKitDbChangeToken(
  scope: 'private' | 'shared',
  token: string | null
): Promise<void> {
  if (token == null) {
    await AsyncStorage.removeItem(`${KEY_CK_DB_TOKEN_PREFIX}${scope}`);
  } else {
    await AsyncStorage.setItem(`${KEY_CK_DB_TOKEN_PREFIX}${scope}`, token);
  }
}

export async function getCloudKitDbSubscribed(scope: 'private' | 'shared'): Promise<boolean> {
  return (await AsyncStorage.getItem(`${KEY_CK_DB_SUBSCRIBED_PREFIX}${scope}`)) === 'true';
}

export async function setCloudKitDbSubscribed(
  scope: 'private' | 'shared',
  subscribed: boolean
): Promise<void> {
  await AsyncStorage.setItem(
    `${KEY_CK_DB_SUBSCRIBED_PREFIX}${scope}`,
    subscribed ? 'true' : 'false'
  );
}
