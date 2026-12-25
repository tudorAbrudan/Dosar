/**
 * Pasul BACKUP din OnboardingWizard — text scurt despre backup manual + link
 * la ghidul de suport.
 */
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import Colors from '@/constants/Colors';
import { SUPPORT_URL } from '@/constants/AppLinks';
import { spacing } from '@/theme/layout';

interface BackupStepProps {
  scheme: 'light' | 'dark';
}

export function BackupStep({ scheme }: BackupStepProps) {
  const C = Colors[scheme];
  return (
    <View style={styles.block}>
      <Text style={[styles.body, { color: C.text }]}>
        Din Setări poți exporta toate datele și pozele într-un fișier ZIP, pe care îl deschizi pe
        orice telefon cu Dosar, iPhone sau Android. La dezinstalare, datele dispar de pe telefon.
      </Text>
      <Pressable
        onPress={() => Linking.openURL(SUPPORT_URL)}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1, marginTop: spacing.gap }]}
      >
        <Text style={[styles.link, { color: C.primary }]}>Deschide ghidul și suportul</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 12 },
  body: { fontSize: 15, lineHeight: 22 },
  link: { fontSize: 15, fontWeight: '600' },
});
