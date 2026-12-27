/**
 * „Trimite ca fișier": pachetul unei entități, pentru orice telefon (iPhone sau Android).
 * Ecran propriu, nu alertă: codul de protecție trebuie să rămână vizibil și după ce
 * fișierul a plecat, ca să poată fi trimis separat.
 */
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';

import { useColorScheme } from '@/components/useColorScheme';
import { FormPageScreen } from '@/components/ui/FormPageScreen';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { useEntities } from '@/hooks/useEntities';
import { buildEntityPackage, sharePackageFile } from '@/services/entityPackage';
import { generatePackageCode } from '@/services/entityPackageFormat';
import { dark, light, primary, onPrimary } from '@/theme/colors';
import type { EntityType } from '@/types';

export default function TrimitePachetScreen() {
  const palette = useColorScheme() === 'dark' ? dark : light;
  const { entityType, entityId } = useLocalSearchParams<{
    entityType: EntityType;
    entityId: string;
  }>();
  const { resolveEntityName } = useEntities();
  const name = resolveEntityName({ entityType, entityId });

  const [isProtected, setProtected] = useState(true);
  const [code] = useState(generatePackageCode);
  const [copied, setCopied] = useState(false);
  const [sending, setSending] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);

  async function send() {
    setSending(true);
    try {
      const built = await buildEntityPackage(entityType, entityId, isProtected ? code : undefined);
      const documents =
        built.documentCount === 1 ? '1 document' : `${built.documentCount} documente`;
      setSummary(
        built.missingFiles > 0
          ? `Pachetul are ${documents}. ${built.missingFiles} fișiere lipsesc de pe telefon și nu au putut fi incluse.`
          : `Pachetul are ${documents}.`
      );
      await sharePackageFile(built.uri);
    } catch (e) {
      Alert.alert(
        'Pachetul nu a putut fi făcut',
        e instanceof Error ? e.message : 'Eroare necunoscută'
      );
    } finally {
      setSending(false);
    }
  }

  async function copyCode() {
    await Clipboard.setStringAsync(code);
    setCopied(true);
  }

  return (
    <FormPageScreen
      title="Trimite ca fișier"
      onSave={() => void send()}
      saving={sending}
      saveLabel="Alege cum trimiți"
    >
      <Text style={[styles.intro, { color: palette.text }]}>
        „{name}” și documentele legate pleacă într-un singur fișier, prin WhatsApp, e-mail sau orice
        altă aplicație. Se deschide în Dosar pe iPhone și pe Android.
      </Text>

      <SurfaceCard style={styles.card}>
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={[styles.label, { color: palette.text }]}>Protejează cu cod</Text>
            <Text style={[styles.hint, { color: palette.textSecondary }]}>
              {isProtected
                ? 'Fără cod, fișierul nu poate fi citit de nimeni.'
                : 'Oricine primește fișierul poate deschide actele, și fără Dosar.'}
            </Text>
          </View>
          <Switch
            value={isProtected}
            onValueChange={setProtected}
            disabled={sending}
            trackColor={{ false: palette.border, true: primary }}
            thumbColor={onPrimary}
            accessibilityLabel="Protejează cu cod"
          />
        </View>
        {isProtected ? (
          <View style={[styles.codeBox, { borderTopColor: palette.border }]}>
            <Text
              selectable
              accessibilityLabel={`Codul pachetului: ${code.split('').join(' ')}`}
              style={[styles.code, { color: palette.text }]}
            >
              {code}
            </Text>
            <Pressable
              onPress={() => void copyCode()}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Copiază codul"
              style={styles.copy}
            >
              <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={18} color={primary} />
              <Text style={[styles.copyText, { color: primary }]}>
                {copied ? 'Copiat' : 'Copiază'}
              </Text>
            </Pressable>
            <Text style={[styles.hint, { color: palette.textSecondary }]}>
              Trimite codul separat, de exemplu prin SMS sau la telefon. Dosar nu îl păstrează: dacă
              ieși din ecran, următorul pachet are alt cod.
            </Text>
          </View>
        ) : null}
      </SurfaceCard>

      {summary ? <Text style={[styles.hint, { color: palette.text }]}>{summary}</Text> : null}

      <View style={styles.privacy}>
        <Ionicons name="lock-closed-outline" size={16} color={palette.textSecondary} />
        <Text style={[styles.hint, styles.rowText, { color: palette.textSecondary }]}>
          Documentele medicale, notele private și cardurile nu se includ. Alimentările, mentenanța
          și furnizorii rămân doar la tine. Pachetul e o copie de acum: dacă schimbi ceva, trimite-l
          din nou și se actualizează la celălalt.
        </Text>
      </View>
    </FormPageScreen>
  );
}

const styles = StyleSheet.create({
  intro: { fontSize: 15, lineHeight: 22 },
  card: { padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  rowText: { flex: 1 },
  label: { fontSize: 16, fontWeight: '500' },
  hint: { fontSize: 13, lineHeight: 18 },
  codeBox: {
    marginTop: 16,
    paddingTop: 16,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  code: { fontSize: 24, fontWeight: '600', letterSpacing: 1, textAlign: 'center' },
  copy: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 40,
  },
  copyText: { fontSize: 15, fontWeight: '600' },
  privacy: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
});
