/**
 * Cloud backup step din OnboardingWizard — variante în funcție de statusul
 * iCloud / Google Drive:
 *   - `checking`   → spinner
 *   - `available`, fără meta → toggle "Activează backup în iCloud" + bullet list
 *   - `available`, cu meta   → "Am găsit un backup" + „Restaurează" / „Încep de la zero"
 *   - `signedOut`            → „Conectează contul Google” (doar Android)
 *   - `unavailable`          → mesaj de fallback (iCloud Drive dezactivat)
 *
 * Extras din OnboardingWizard.tsx (~112 linii).
 */
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import Colors from '@/constants/Colors';
import { CLOUD_ACCOUNT, CLOUD_NAME } from '@/constants/platformFeatures';
import { primary, statusColors, onPrimary } from '@/theme/colors';
import { radius, spacing } from '@/theme/layout';

export type CloudCheckStatus =
  | { status: 'checking' }
  | { status: 'available'; meta: { count: number; date: string; encrypted: boolean } | null }
  | { status: 'signedOut' }
  | { status: 'unavailable' };

interface CloudBackupStepProps {
  scheme: 'light' | 'dark';
  cloudCheck: CloudCheckStatus;
  cloudOptIn: boolean;
  cloudRestoring: boolean;
  onChangeOptIn: (value: boolean) => void;
  onRestore: () => void;
  /** Pornește backup-ul automat peste backup-ul găsit (apelantul cere confirmare). */
  onStartFresh: () => void;
  /** Android: ecranul de conectare Google e deschis. */
  connecting: boolean;
  onConnectGoogle: () => void;
}

/**
 * Ce face „Continuă" cu backup-ul automat: `null` = nu-l atinge. Când există deja un
 * backup în iCloud, „Continuă" nu-l mai pornește — manifestul gol de pe telefonul nou
 * ar înlocui backup-ul la prima ieșire din aplicație. Pornirea peste un backup găsit
 * se face doar explicit, prin „Încep de la zero".
 */
export function autoBackupOnContinue(cloudCheck: CloudCheckStatus, optIn: boolean): boolean | null {
  if (cloudCheck.status !== 'available') return null;
  return cloudCheck.meta ? null : optIn;
}

const BULLETS = [
  'Backup imediat la fiecare document salvat — fără efort.',
  `Restaurare în câteva minute pe un telefon nou, cu același ${CLOUD_ACCOUNT}.`,
  `Datele sunt în ${CLOUD_NAME}-ul tău; nu trec printr-un server al nostru.`,
];

export function CloudBackupStep({
  scheme,
  cloudCheck,
  cloudOptIn,
  cloudRestoring,
  onChangeOptIn,
  onRestore,
  onStartFresh,
  connecting,
  onConnectGoogle,
}: CloudBackupStepProps) {
  const C = Colors[scheme];

  if (cloudCheck.status === 'checking') {
    return (
      <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
        <View style={styles.row}>
          <ActivityIndicator color={C.primary} />
          <Text style={[styles.subtitle, { color: C.textSecondary, marginLeft: 12 }]}>
            Verific {CLOUD_NAME}...
          </Text>
        </View>
      </View>
    );
  }

  if (cloudCheck.status === 'available' && cloudCheck.meta == null) {
    return (
      <View style={styles.block}>
        <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
          <View style={styles.cardRow}>
            <View style={styles.cardRowText}>
              <Text style={[styles.label, { color: C.text }]}>
                Activează backup în {CLOUD_NAME}
              </Text>
              <Text style={[styles.sub, { color: C.textSecondary }]}>
                Salvăm automat copii ale documentelor în {CLOUD_NAME}-ul tău, în folderul „Dosar".
                Poți dezactiva oricând din Setări.
              </Text>
            </View>
            <Switch
              value={cloudOptIn}
              onValueChange={onChangeOptIn}
              trackColor={{ false: C.border, true: primary }}
              thumbColor={onPrimary}
            />
          </View>
        </View>
        {BULLETS.map(line => (
          <View key={line} style={styles.bullet}>
            <Text style={[styles.bulletDot, { color: C.primary }]}>•</Text>
            <Text style={[styles.bulletText, { color: C.text }]}>{line}</Text>
          </View>
        ))}
      </View>
    );
  }

  if (cloudCheck.status === 'available' && cloudCheck.meta != null) {
    const { count, date, encrypted } = cloudCheck.meta;
    return (
      <View style={styles.block}>
        <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
          <Text style={[styles.label, { color: C.text }]}>Am găsit un backup</Text>
          <Text style={[styles.sub, { color: C.textSecondary }]}>
            În {CLOUD_NAME} există un backup din {date} cu {count}{' '}
            {count === 1 ? 'document' : 'documente'}. Vrei să-l restaurezi pe acest telefon?
          </Text>
          {encrypted ? (
            <Text style={[styles.sub, { color: C.textSecondary }]}>
              Backup-ul e criptat: îți vom cere parola de criptare.
            </Text>
          ) : null}
          <Pressable
            style={({ pressed }) => [
              styles.cta,
              { backgroundColor: C.primary, opacity: cloudRestoring || pressed ? 0.85 : 1 },
            ]}
            onPress={onRestore}
            disabled={cloudRestoring}
            accessibilityRole="button"
          >
            <Text style={styles.ctaText}>Restaurează</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.ctaOutline,
              { borderColor: C.primary, opacity: cloudRestoring || pressed ? 0.6 : 1 },
            ]}
            onPress={onStartFresh}
            disabled={cloudRestoring}
            accessibilityRole="button"
          >
            <Text style={[styles.ctaOutlineText, { color: C.primary }]}>Încep de la zero</Text>
          </Pressable>
          <Text style={[styles.sub, { color: C.textSecondary, marginTop: 12 }]}>
            Dacă apeși „Continuă" fără să alegi, backup-ul automat rămâne oprit și backup-ul din{' '}
            {CLOUD_NAME} rămâne neatins. Îl poți restaura mai târziu din Setări → Backup și
            restaurare → {CLOUD_NAME} Backup.
          </Text>
        </View>
      </View>
    );
  }

  if (cloudCheck.status === 'signedOut') {
    return (
      <View style={styles.block}>
        <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
          <Text style={[styles.label, { color: C.text }]}>Backup automat în Google Drive</Text>
          <Text style={[styles.sub, { color: C.textSecondary }]}>
            Conectează contul Google și salvăm singuri copii ale documentelor în folderul „Dosar"
            din Drive-ul tău. Aplicația vede doar fișierele pe care le creează ea. Dacă ai deja un
            backup, îl poți restaura.
          </Text>
          <Pressable
            style={({ pressed }) => [
              styles.cta,
              { backgroundColor: C.primary, opacity: connecting || pressed ? 0.85 : 1 },
            ]}
            onPress={onConnectGoogle}
            disabled={connecting}
            accessibilityRole="button"
          >
            <Text style={styles.ctaText}>Conectează contul Google</Text>
          </Pressable>
        </View>
        <Text style={[styles.sub, { color: C.textSecondary }]}>
          Poți trece mai departe fără cont și îl conectezi mai târziu din Setări → Backup și
          restaurare.
        </Text>
      </View>
    );
  }

  // status === 'unavailable'
  return (
    <View style={styles.block}>
      <View style={[styles.card, { backgroundColor: C.card, borderColor: C.border }]}>
        <View style={styles.row}>
          <Ionicons name="cloud-offline-outline" size={22} color={statusColors.warning} />
          <View style={{ flex: 1, marginLeft: spacing.gap }}>
            <Text style={[styles.title, { color: C.text }]}>iCloud nu este disponibil</Text>
            <Text style={[styles.subtitle, { color: C.textSecondary }]}>
              Pentru backup automat, activează iCloud Drive din Setări iOS și revino în aplicație.
              Între timp, poți folosi backup manual din pasul anterior.
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 12 },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 16,
    ...Platform.select({
      ios: { shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.06, shadowRadius: 4 },
      android: { elevation: 1 },
    }),
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  cardRowText: { flex: 1 },
  title: { fontSize: 15, fontWeight: '600', marginBottom: 4 },
  subtitle: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 16, fontWeight: '600' },
  sub: { fontSize: 13, marginTop: 4, lineHeight: 18 },
  bullet: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  bulletDot: { fontSize: 18, lineHeight: 22, width: 14 },
  bulletText: { flex: 1, fontSize: 15, lineHeight: 22 },
  cta: {
    marginTop: 16,
    borderRadius: radius.pill,
    paddingVertical: 14,
    alignItems: 'center',
  },
  ctaOutline: {
    marginTop: 8,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    paddingVertical: 14,
    alignItems: 'center',
  },
  ctaOutlineText: { fontSize: 15, fontWeight: '700' },
  // Text peste fundal primary (verde) — alb pe ambele teme, theme-neutral.
  // eslint-disable-next-line local-rules/no-hardcoded-hex-colors
  ctaText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
