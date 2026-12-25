/**
 * Randează input-urile pentru câmpurile specifice tipului de document
 * (definite în `types/documentFields.ts`). Folosit identic în add.tsx și
 * edit.tsx — doar callback-urile diferă.
 */
import { StyleSheet, Text, View } from 'react-native';

import { ThemedTextInput } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { vinProblem } from '@/services/vin';
import { statusColors } from '@/theme/colors';
import { DOCUMENT_FIELDS, type FieldDef } from '@/types/documentFields';
import type { DocumentType } from '@/types';

interface DocumentMetadataFieldsProps {
  scheme: 'light' | 'dark';
  type: DocumentType;
  metadata: Record<string, string>;
  editable?: boolean;
  onChange: (key: string, value: string) => void;
}

export function DocumentMetadataFields({
  scheme,
  type,
  metadata,
  editable = true,
  onChange,
}: DocumentMetadataFieldsProps) {
  const C = Colors[scheme];
  const fields = DOCUMENT_FIELDS[type] ?? [];
  if (fields.length === 0) return null;

  return (
    <>
      {fields.map((field: FieldDef) => {
        const problem = field.key === 'vin' ? vinProblem(metadata.vin) : null;
        return (
          <View key={field.key}>
            <Text style={[styles.label, { color: C.text }]}>{field.label}</Text>
            <ThemedTextInput
              style={styles.input}
              autoCapitalize={CODE_FIELDS.has(field.key) ? 'characters' : undefined}
              autoCorrect={CODE_FIELDS.has(field.key) ? false : undefined}
              placeholder={field.placeholder ?? ''}
              value={metadata[field.key] ?? ''}
              onChangeText={v => onChange(field.key, v)}
              keyboardType={field.keyboardType ?? 'default'}
              editable={editable}
            />
            {problem ? (
              <Text accessibilityLiveRegion="polite" style={styles.problem}>
                {problem}
              </Text>
            ) : null}
          </View>
        );
      })}
    </>
  );
}

/** Coduri tipărite cu majuscule, pe care corectorul automat le-ar strica. */
const CODE_FIELDS: ReadonlySet<string> = new Set(['vin', 'plate', 'serie_civ']);

const styles = StyleSheet.create({
  label: { fontSize: 13, opacity: 0.7, marginTop: 14, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  problem: { fontSize: 13, marginTop: 6, color: statusColors.critical },
});
