import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import Colors from '@/constants/Colors';
import { AI_KEY_GUIDE_URL, MISTRAL_KEYS_URL } from '@/services/aiProvider';
import { onPrimary, primary } from '@/theme/colors';

const open = (url: string) => void Linking.openURL(url).catch(() => undefined);

/**
 * Drumul cel mai scurt spre o cheie proprie: URL-ul și modelul sunt deja completate, deci
 * userul ia cheia de la Mistral și o lipește. Același bloc în Setări și în onboarding.
 */
export function MistralKeyHelp({ scheme }: { scheme: 'light' | 'dark' }) {
  const C = Colors[scheme];
  return (
    <View style={[styles.box, { borderColor: C.border, backgroundColor: C.card }]}>
      <Text style={[styles.title, { color: C.text }]}>Cum iei cheia ta gratuită</Text>
      <Text style={[styles.text, { color: C.textSecondary }]}>
        1. Fă-ți cont gratuit la Mistral (cere un număr de telefon, nu card).{'\n'}
        2. Creează cheia și copiaz-o.{'\n'}
        3. Lipește-o mai jos, la „Cheie API". Restul e deja completat.
      </Text>
      <Pressable
        style={[styles.button, { backgroundColor: primary }]}
        onPress={() => open(MISTRAL_KEYS_URL)}
        accessibilityRole="link"
      >
        <Ionicons name="key-outline" size={16} color={onPrimary} />
        <Text style={styles.buttonText}>Ia cheia de la Mistral</Text>
      </Pressable>
      <Pressable onPress={() => open(AI_KEY_GUIDE_URL)} accessibilityRole="link" hitSlop={8}>
        <Text style={[styles.link, { color: primary }]}>Ghid pas cu pas</Text>
      </Pressable>
      <Text style={[styles.note, { color: C.textSecondary }]}>
        Pe planul gratuit, Mistral poate folosi datele trimise ca să-și îmbunătățească modelele.
        Oprești asta din contul Mistral: Admin → Privacy → „Anonymous improvement data".
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 10, padding: 14, gap: 10 },
  title: { fontSize: 14, fontWeight: '700' },
  text: { fontSize: 13, lineHeight: 20 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 10,
    paddingVertical: 11,
  },
  buttonText: { color: onPrimary, fontSize: 14, fontWeight: '600' },
  link: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  note: { fontSize: 12, lineHeight: 17 },
});
