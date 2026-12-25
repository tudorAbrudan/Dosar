/**
 * O pagină PDF a documentului, cu buton de ecran complet. Folosit în `documente/[id].tsx`
 * pentru fiecare PDF din `allPages`.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { PdfView } from '@/components/document/PdfView';
import Colors from '@/constants/Colors';
import { primary } from '@/theme/colors';

interface DocumentPdfViewerProps {
  pdfUri: string;
  scheme: 'light' | 'dark';
  label: string;
  onFullscreen: () => void;
}

export function DocumentPdfViewer({ pdfUri, scheme, label, onFullscreen }: DocumentPdfViewerProps) {
  const C = Colors[scheme];
  return (
    <View style={[styles.container, { borderColor: C.border }]}>
      <View style={styles.headerRow}>
        <Text style={[styles.sectionLabel, { color: C.textSecondary }]}>{label}</Text>
        <Pressable
          style={styles.fullscreenBtn}
          onPress={onFullscreen}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Deschide pe tot ecranul"
        >
          <Ionicons name="expand-outline" size={18} color={primary} />
        </Pressable>
      </View>
      <PdfView uri={pdfUri} style={styles.pdf} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 12,
    marginVertical: 12,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  fullscreenBtn: { padding: 4 },
  pdf: { height: 480, width: '100%' },
});
