import { Pressable, StyleSheet, Text, View } from 'react-native';
import Colors from '@/constants/Colors';
import { DAILY_AI_LIMIT } from '@/services/aiProvider';
import { primary } from '@/theme/colors';

interface AiBuiltinDescriptionProps {
  scheme: 'light' | 'dark';
  /** Cereri Dosar AI folosite azi (contorul zilnic). */
  usedToday: number;
  onUseOwnKey: () => void;
}

/**
 * Card readonly afișat când provider-ul AI selectat e `builtin` —
 * explică că serviciul e inclus și nu necesită cheie API.
 */
export function AiBuiltinDescription({
  scheme,
  usedToday,
  onUseOwnKey,
}: AiBuiltinDescriptionProps) {
  const C = Colors[scheme];
  return (
    <View style={[styles.box, { borderColor: C.border, backgroundColor: C.background }]}>
      <Text style={[styles.text, { color: C.textSecondary }]}>
        Serviciul AI inclus în aplicație, fără cheie API. Azi ai folosit {usedToday} din{' '}
        {DAILY_AI_LIMIT} cereri; contorul se resetează la miezul nopții. Serviciul e comun tuturor
        utilizatorilor, deci poate fi uneori ocupat.
      </Text>
      <Pressable
        style={[styles.button, { borderColor: primary }]}
        onPress={onUseOwnKey}
        accessibilityRole="button"
      >
        <Text style={[styles.buttonText, { color: primary }]}>
          Pune cheia ta gratuită, fără limita asta
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  button: { borderWidth: 1.5, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  buttonText: { fontSize: 14, fontWeight: '600' },
  text: {
    fontSize: 13,
    lineHeight: 20,
  },
});
