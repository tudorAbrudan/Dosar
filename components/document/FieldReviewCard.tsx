import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import { displayValue, type FieldConflict } from '@/services/fieldReview';
import { dark, light, onPrimary, primary } from '@/theme/colors';

interface FieldReviewCardProps {
  conflicts: FieldConflict[];
  onUseRead: () => void;
  onKeepCurrent: () => void;
}

/** Valorile citite de pe document care diferă de cele din fișă, cu alegerea lăsată omului. */
export function FieldReviewCard({ conflicts, onUseRead, onKeepCurrent }: FieldReviewCardProps) {
  const palette = useColorScheme() === 'dark' ? dark : light;
  if (conflicts.length === 0) return null;

  return (
    <View
      style={[styles.card, { backgroundColor: palette.card, borderColor: primary }]}
      accessibilityLiveRegion="polite"
    >
      <Text style={[styles.title, { color: palette.text }]}>Pe document se citește altceva</Text>
      {conflicts.map(({ key, label, current, read }) => (
        <View key={key} style={styles.row}>
          <Text style={[styles.label, { color: palette.textSecondary }]}>{label}</Text>
          <Text style={[styles.value, { color: palette.textSecondary }]}>
            În fișă: {displayValue(current)}
          </Text>
          <Text style={[styles.value, styles.read, { color: palette.text }]}>
            Citit: {displayValue(read)}
          </Text>
        </View>
      ))}
      <Pressable
        onPress={onUseRead}
        accessibilityRole="button"
        style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
      >
        <Text style={styles.primaryText}>Folosește ce s-a citit</Text>
      </Pressable>
      <Pressable
        onPress={onKeepCurrent}
        accessibilityRole="button"
        style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
      >
        <Text style={styles.secondaryText}>Păstrează ce e în fișă</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 16, marginTop: 8, marginBottom: 16, gap: 8 },
  title: { fontSize: 16, fontWeight: '700' },
  row: { gap: 2 },
  label: { fontSize: 12 },
  value: { fontSize: 14 },
  read: { fontWeight: '600' },
  primaryBtn: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  primaryText: { color: onPrimary, fontSize: 15, fontWeight: '600' },
  secondaryBtn: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: primary, fontSize: 15, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
