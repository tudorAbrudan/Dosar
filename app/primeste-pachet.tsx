/**
 * Un pachet primit: arată ce conține și îl importă abia după confirmare. Se ajunge aici
 * din „Partajare" → „Am primit un fișier" sau când trimiți ZIP-ul către Dosar din altă
 * aplicație (parametrul `uri`).
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';

import { useColorScheme } from '@/components/useColorScheme';
import { FormPageScreen } from '@/components/ui/FormPageScreen';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import {
  importEntityPackage,
  openEntityPackage,
  type OpenedPackage,
} from '@/services/entityPackageImport';
import { dark, light, primary, statusColors } from '@/theme/colors';
import { ENTITY_TYPE_EMOJI, ENTITY_TYPE_LABELS } from '@/types';
import { pickDocument } from '@/services/pickers';

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

export default function PrimestePachetScreen() {
  const palette = useColorScheme() === 'dark' ? dark : light;
  const params = useLocalSearchParams<{ uri?: string }>();
  const [uri, setUri] = useState<string | null>(params.uri ?? null);
  const [opened, setOpened] = useState<OpenedPackage | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Entitatea proprie aleasă dintre cele asemănătoare; null = entitate nouă. */
  const [mergeInto, setMergeInto] = useState<string | null>(null);

  const open = useCallback(async (fileUri: string, withCode?: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await openEntityPackage(fileUri, withCode);
      setOpened(result);
      if (result.status === 'ready') setMergeInto(result.preview.similar[0]?.id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Eroare necunoscută');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (params.uri) void open(params.uri);
  }, [params.uri, open]);

  async function pick() {
    try {
      // Fără filtru de tip: aplicațiile de chat trimit ZIP-uri cu tipuri MIME diferite, iar
      // un pachet corect ar apărea gri. Conținutul se verifică la deschidere.
      const result = await pickDocument({ copyToCacheDirectory: true });
      if (result.canceled || !result.assets[0]) return;
      setUri(result.assets[0].uri);
      setOpened(null);
      setCode('');
      await open(result.assets[0].uri);
    } catch (e) {
      Alert.alert('Eroare', e instanceof Error ? e.message : 'Nu s-a putut deschide fișierul');
    }
  }

  async function runImport() {
    if (!uri) return;
    setBusy(true);
    setError(null);
    try {
      const result = await importEntityPackage(uri, {
        code: code || undefined,
        mergeInto: mergeInto ?? undefined,
      });
      const parts = [
        result.addedDocuments > 0 && count(result.addedDocuments, 'document nou', 'documente noi'),
        result.updatedDocuments > 0 &&
          count(result.updatedDocuments, 'document actualizat', 'documente actualizate'),
        result.skippedFiles > 0 &&
          count(
            result.skippedFiles,
            'fișier nu a putut fi salvat',
            'fișiere nu au putut fi salvate'
          ),
      ].filter(Boolean);
      router.replace(`/(tabs)/entitati/${result.entityId}`);
      Alert.alert('Pachet importat', parts.length > 0 ? `${parts.join(', ')}.` : 'Era deja la zi.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Eroare necunoscută');
    } finally {
      setBusy(false);
    }
  }

  const needsCode = opened?.status === 'needsCode';
  const preview = opened?.status === 'ready' ? opened.preview : null;
  const isBackup = opened?.status === 'isBackup';

  const action = preview
    ? { label: 'Importă', run: runImport, disabled: false }
    : needsCode
      ? { label: 'Deschide', run: () => open(uri!, code), disabled: code.trim().length === 0 }
      : isBackup
        ? {
            label: 'Mergi la Setări',
            run: async () => router.replace('/(tabs)/setari'),
            disabled: false,
          }
        : { label: uri ? 'Alege alt fișier' : 'Alege fișierul', run: pick, disabled: false };

  return (
    <FormPageScreen
      title="Pachet primit"
      onSave={() => void action.run()}
      saving={busy}
      saveDisabled={action.disabled}
      saveLabel={action.label}
    >
      {!uri ? (
        <Text style={[styles.intro, { color: palette.text }]}>
          Alege fișierul „Dosar_….zip” pe care l-ai primit. Vezi întâi ce conține, apoi îl adaugi.
        </Text>
      ) : null}

      {busy && !opened ? <ActivityIndicator color={primary} style={styles.loader} /> : null}

      {needsCode ? (
        <SurfaceCard style={styles.card}>
          <Text style={[styles.label, { color: palette.text }]}>Pachet protejat</Text>
          <Text style={[styles.hint, { color: palette.textSecondary }]}>
            Scrie codul primit de la cel care ți l-a trimis.
          </Text>
          <TextInput
            value={code}
            onChangeText={setCode}
            placeholder="xxxx-xxxx-xxxx"
            placeholderTextColor={palette.textSecondary}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            accessibilityLabel="Codul pachetului"
            style={[
              styles.input,
              {
                color: palette.text,
                borderColor: palette.border,
                backgroundColor: palette.background,
              },
            ]}
          />
        </SurfaceCard>
      ) : null}

      {isBackup ? (
        <Text style={[styles.intro, { color: palette.text }]}>
          Fișierul e un backup complet Dosar, nu un pachet. Îl aduci din Setări → „Backup și
          restaurare” → „Importă”.
        </Text>
      ) : null}

      {preview ? (
        <>
          <SurfaceCard style={styles.card}>
            <View style={styles.row}>
              <Text style={styles.emoji}>{ENTITY_TYPE_EMOJI[preview.entityType]}</Text>
              <View style={styles.rowText}>
                <Text style={[styles.name, { color: palette.text }]}>{preview.name}</Text>
                <Text style={[styles.hint, { color: palette.textSecondary }]}>
                  {ENTITY_TYPE_LABELS[preview.entityType]} ·{' '}
                  {count(preview.documentCount, 'document', 'documente')}
                </Text>
              </View>
            </View>
          </SurfaceCard>

          {preview.target ? (
            <Text style={[styles.intro, { color: palette.text }]}>
              Ai deja „{preview.target.name}”.{' '}
              {preview.existingDocuments > 0
                ? `${count(preview.existingDocuments, 'document există', 'documente există')} și pe telefonul tău: datele lor se înlocuiesc cu cele din pachet, iar pozele care diferă se adaugă. `
                : ''}
              Nu se șterge nimic.
            </Text>
          ) : null}

          {preview.similar.length > 0 ? (
            <>
              <Text style={[styles.section, { color: palette.textSecondary }]}>
                PARE CĂ O AI DEJA. UNDE PUNEM DOCUMENTELE?
              </Text>
              <SurfaceCard style={styles.card}>
                {[
                  ...preview.similar.map(s => ({ id: s.id as string | null, label: s.name })),
                  { id: null, label: 'Creează separat' },
                ].map(o => (
                  <Pressable
                    key={o.id ?? 'new'}
                    onPress={() => setMergeInto(o.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: mergeInto === o.id }}
                    accessibilityLabel={o.label}
                    style={styles.option}
                  >
                    <Ionicons
                      name={mergeInto === o.id ? 'radio-button-on' : 'radio-button-off'}
                      size={22}
                      color={mergeInto === o.id ? primary : palette.textSecondary}
                    />
                    <Text style={[styles.optionText, { color: palette.text }]}>{o.label}</Text>
                  </Pressable>
                ))}
              </SurfaceCard>
            </>
          ) : null}
        </>
      ) : null}

      {error ? (
        <Text accessibilityRole="alert" style={[styles.hint, { color: statusColors.critical }]}>
          {error}
        </Text>
      ) : null}
    </FormPageScreen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 32 },
  intro: { fontSize: 15, lineHeight: 22 },
  section: { fontSize: 12, fontWeight: '600', letterSpacing: 0.6, marginBottom: -8 },
  card: { padding: 16, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  rowText: { flex: 1 },
  emoji: { fontSize: 32 },
  name: { fontSize: 18, fontWeight: '600' },
  label: { fontSize: 16, fontWeight: '500' },
  hint: { fontSize: 13, lineHeight: 18 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 48,
    paddingHorizontal: 16,
    fontSize: 18,
    textAlign: 'center',
  },
  option: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 48 },
  optionText: { flex: 1, fontSize: 15 },
});
