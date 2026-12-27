/**
 * Contul Google în care se salvează backup-ul (doar Android). Pe iPhone contul e cel al
 * telefonului, deci nu există nimic de conectat.
 */
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import Colors from '@/constants/Colors';
import { onPrimary, primary } from '@/theme/colors';
import { radius } from '@/theme/layout';

interface GoogleAccountCardProps {
  scheme: 'light' | 'dark';
  account: string | null;
  /** Contul e reținut, dar accesul a fost retras (din contul Google sau după o reinstalare). */
  accessLost: boolean;
  busy: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
}

export function GoogleAccountCard({
  scheme,
  account,
  accessLost,
  busy,
  onConnect,
  onDisconnect,
}: GoogleAccountCardProps) {
  const C = Colors[scheme];
  const connected = account !== null && !accessLost;
  return (
    <View style={[styles.card, { backgroundColor: C.card, shadowColor: C.cardShadow }]}>
      <View style={styles.row}>
        <Ionicons name="logo-google" size={20} color={C.textSecondary} />
        <View style={styles.text}>
          <Text style={[styles.label, { color: C.text }]}>Cont Google</Text>
          <Text style={[styles.sub, { color: C.textSecondary }]}>
            {connected
              ? account
              : 'Backup-ul se salvează în Google Drive-ul tău, în folderul „Dosar”. Aplicația vede doar fișierele pe care le creează ea.'}
          </Text>
        </View>
        {connected ? (
          <Pressable
            onPress={onDisconnect}
            disabled={busy}
            hitSlop={8}
            accessibilityRole="button"
            style={({ pressed }) => (pressed || busy) && styles.dimmed}
          >
            <Text style={[styles.disconnect, { color: primary }]}>Deconectează</Text>
          </Pressable>
        ) : null}
      </View>
      {connected ? null : (
        <Pressable
          onPress={onConnect}
          disabled={busy}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.btn,
            { backgroundColor: primary },
            (pressed || busy) && styles.dimmed,
          ]}
        >
          {busy ? <ActivityIndicator size="small" color={onPrimary} /> : null}
          <Text style={[styles.btnText, { color: onPrimary }]}>
            {account ? 'Reconectează contul Google' : 'Conectează contul Google'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    padding: 16,
    marginBottom: 12,
    elevation: 1,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
  label: { fontSize: 16, fontWeight: '600' },
  sub: { fontSize: 13, marginTop: 2, lineHeight: 18 },
  disconnect: { fontSize: 14, fontWeight: '600' },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: radius.pill,
    paddingVertical: 13,
    marginTop: 14,
  },
  btnText: { fontSize: 15, fontWeight: '700' },
  dimmed: { opacity: 0.6 },
});
