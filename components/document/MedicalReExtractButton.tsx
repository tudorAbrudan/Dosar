/**
 * „Re-extrage AI (medical)" din editarea unui document medical: trimite textul documentului la AI
 * (rezumat, valori de analize, recomandări cu termen). Gate-ul de acord e în `medicalExtractor`.
 */
import { useState } from 'react';
import { Alert, Pressable, StyleSheet } from 'react-native';

import { Text } from '@/components/Themed';
import { showActionMenu } from '@/components/ui/ActionMenu';
import { useColorScheme } from '@/components/useColorScheme';
import {
  addEntityLinkToDocument,
  getDocumentById,
  getDocumentEntityLinks,
  setMedicalRemindersPromptedAt,
} from '@/services/documents';
import type { ExtractionResult } from '@/services/medicalExtractor';
import { dark, light, primary } from '@/theme/colors';

interface Props {
  documentId: string;
  disabled?: boolean;
  /** S-au schimbat textul, rezumatul sau legăturile documentului: ecranul le recitește. */
  onChanged: () => Promise<void>;
}

/** De ce n-a plecat nimic la AI; `null` = textul documentului a fost trimis. */
function notSentReason(result: ExtractionResult): string | null {
  switch (result.status) {
    case 'no_record':
      return 'Documentul nu e legat de niciun dosar medical.';
    case 'no_consent':
      return 'Lipsește acordul pentru AI: se dă în dosarul medical, iar „Asistent AI pe dosarele medicale” din Setări trebuie pornit.';
    case 'unsupported_type':
      return 'Pentru acest tip de document nu există extragere.';
    case 'no_data':
      return result.debug?.ocr_len ? null : 'Din document nu s-a putut citi niciun text.';
    default:
      return null;
  }
}

async function extractAndReport(documentId: string) {
  // Cerută de om: recomandările se propun din nou. Extractorul nu le rescrie cât timp
  // documentul e marcat „deja întrebat".
  await setMedicalRemindersPromptedAt(documentId, null);
  const { extractFromDocument } = await import('@/services/medicalExtractor');
  const result = await extractFromDocument(documentId);
  const reason = notSentReason(result);
  if (reason) {
    Alert.alert('Nu s-a trimis nimic la AI', reason);
    return;
  }
  if (result.status === 'failed') {
    const aiError = result.debug?.llm_response_sample ?? 'Eroare necunoscută la apelul AI.';
    Alert.alert(
      'Extragere AI eșuată',
      `${aiError.slice(0, 300)}\n\nVerifică Setări → Asistent AI dacă ai cheie validă sau limită rămasă.`
    );
    return;
  }
  const updated = await getDocumentById(documentId);
  let itemsCount = 0;
  try {
    itemsCount = JSON.parse(updated?.pending_reminders_json ?? '[]').length;
  } catch {
    // JSON stricat = nicio recomandare de anunțat
  }
  const statusLine =
    result.status === 'ok'
      ? `${result.inserted} ${result.inserted === 1 ? 'valoare numerică extrasă' : 'valori numerice extrase'} (analize)${result.partial ? '. Documentul e lung: s-a citit doar prima parte' : ''}`
      : result.status === 'no_data'
        ? 'AI a citit documentul, dar nu a găsit valori numerice de extras'
        : 'Documentul e prea lung: AI nu l-a putut analiza';
  Alert.alert(
    'Re-extragere AI terminată',
    [
      'Textul documentului a fost trimis la AI pentru analiză.',
      '',
      `• ${statusLine}`,
      updated?.ai_summary
        ? '• Rezumat AI generat (îl vezi în ecranul documentului)'
        : '• Rezumat AI: nu a fost generat',
      itemsCount > 0
        ? `• ${itemsCount} recomandări cu termen: le poți pune în calendar când revii la document`
        : '• Niciun reminder cu termen explicit',
    ].join('\n')
  );
}

export function MedicalReExtractButton({ documentId, disabled = false, onChanged }: Props) {
  const palette = useColorScheme() === 'dark' ? dark : light;
  const [running, setRunning] = useState(false);

  /** Leagă întâi documentul de dosarul ales (dacă e cazul), apoi extrage. */
  async function run(linkToRecordId?: string) {
    setRunning(true);
    try {
      if (linkToRecordId) {
        await addEntityLinkToDocument(documentId, {
          entityType: 'medical_record',
          entityId: linkToRecordId,
        });
      }
      await extractAndReport(documentId);
      await onChanged();
    } catch (e) {
      Alert.alert('Eroare re-extragere', e instanceof Error ? e.message : 'Eroare necunoscută');
    } finally {
      setRunning(false);
    }
  }

  async function handlePress() {
    try {
      const links = await getDocumentEntityLinks(documentId);
      if (links.some(l => l.entityType === 'medical_record')) return await run();

      const { listMedicalRecords } = await import('@/services/medicalRecord');
      const records = await listMedicalRecords();
      if (records.length === 0) {
        Alert.alert(
          'Niciun dosar medical',
          'Documentul nu poate fi extras pentru că nu există niciun dosar medical. Creează unul în Entități → Adaugă → Dosar medical, apoi încearcă din nou.'
        );
        return;
      }
      if (records.length === 1) return await run(records[0].id);

      showActionMenu(
        'Alege dosarul medical',
        `Documentul nu e legat la niciun dosar medical. Există ${records.length} dosare. Alege unul pentru a continua:`,
        [
          { text: 'Anulează', style: 'cancel' },
          ...records.slice(0, 4).map(r => ({ text: r.name, onPress: () => void run(r.id) })),
        ]
      );
    } catch (e) {
      Alert.alert('Eroare re-extragere', e instanceof Error ? e.message : 'Eroare necunoscută');
    }
  }

  return (
    <Pressable
      style={[
        styles.button,
        { borderColor: palette.border, backgroundColor: palette.background },
        (disabled || running) && styles.disabled,
      ]}
      onPress={handlePress}
      disabled={disabled || running}
      accessibilityRole="button"
    >
      <Text style={styles.icon}>{running ? '⏳' : '🔄'}</Text>
      <Text style={[styles.label, { color: primary }]}>
        {running ? 'Re-extragere în curs…' : 'Re-extrage AI (medical)'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    marginBottom: 16,
    paddingVertical: 14,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabled: { opacity: 0.5 },
  icon: { fontSize: 18 },
  label: { fontSize: 13, fontWeight: '600' },
});
