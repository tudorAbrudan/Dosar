/**
 * Un PDF afișat în aplicație, cu derulare și zoom.
 *
 * iOS: WKWebView randează PDF-ul singur. WebView-ul Android nu știe PDF, așa că paginile
 * se randează cu modulul nativ `pdf-renderer` și se arată ca imagini, în același WebView
 * (care are zoom cu două degete). Poza paginii stă în cache cât e deschis vizualizatorul.
 */
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import WebView from 'react-native-webview';

import { useColorScheme } from '@/components/useColorScheme';
import { zoomablePagesHtml } from '@/components/document/zoomableHtml';
import { getPdfPageCount, renderPdfPage } from '@/modules/pdf-renderer/src';
import { toFileUri } from '@/services/fileUtils';
import { dark, light, primary } from '@/theme/colors';

/** Suficient pentru citit la zoom 3×, fără să umple memoria pe un PDF lung. */
const PAGE_SCALE = 2;
const MAX_PAGES = 60;

interface PdfViewProps {
  uri: string;
  style?: StyleProp<ViewStyle>;
}

export function PdfView({ uri, style }: PdfViewProps) {
  const fileUri = toFileUri(uri);
  if (Platform.OS === 'android') return <PdfPages uri={fileUri} style={style} />;
  return (
    <WebView
      source={{ uri: fileUri }}
      style={style}
      originWhitelist={['file://*', '*']}
      allowFileAccess
      allowFileAccessFromFileURLs
      allowUniversalAccessFromFileURLs
      allowingReadAccessToURL={FileSystem.documentDirectory ?? undefined}
      scrollEnabled
    />
  );
}

function PdfPages({ uri, style }: { uri: string; style?: StyleProp<ViewStyle> }) {
  const palette = useColorScheme() === 'dark' ? dark : light;
  const [pages, setPages] = useState<string[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const rendered: string[] = [];
    const discard = (page: string) =>
      void FileSystem.deleteAsync(page, { idempotent: true }).catch(() => {});
    setPages([]);
    setTotal(null);
    setFailed(false);
    (async () => {
      const count = await getPdfPageCount(uri);
      if (active) setTotal(count);
      for (let i = 0; i < Math.min(count, MAX_PAGES) && active; i++) {
        const page = await renderPdfPage(uri, i, PAGE_SCALE);
        if (!active) {
          // Închis cât se randa: curățarea de mai jos a trecut deja.
          discard(page);
          return;
        }
        rendered.push(page);
        // Prima pagină apare imediat; restul la final, ca WebView-ul să nu se reîncarce
        // (și să piardă poziția) la fiecare pagină.
        if (i === 0) setPages([...rendered]);
      }
      if (active && rendered.length > 1) setPages([...rendered]);
    })().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      rendered.forEach(discard);
    };
  }, [uri]);

  if (failed || pages.length === 0) {
    return (
      <View style={[style, styles.center]}>
        {failed ? (
          <Text style={[styles.message, { color: palette.textSecondary }]}>
            PDF-ul nu poate fi afișat. Poate e protejat cu parolă sau deteriorat; îl poți deschide
            în altă aplicație cu „Distribuie”.
          </Text>
        ) : (
          <ActivityIndicator color={primary} />
        )}
      </View>
    );
  }
  return (
    <View style={style}>
      <WebView
        source={{ html: zoomablePagesHtml(pages, palette.background), baseUrl: 'file:///' }}
        style={styles.fill}
        originWhitelist={['file://*', 'about:*']}
        allowFileAccess
        javaScriptEnabled={false}
        setBuiltInZoomControls
        setDisplayZoomControls={false}
        nestedScrollEnabled
      />
      {total !== null && total > MAX_PAGES ? (
        <Text style={[styles.message, { color: palette.textSecondary }]}>
          Se afișează primele {MAX_PAGES} din {total} pagini.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: 'transparent' },
  center: { alignItems: 'center', justifyContent: 'center' },
  message: { fontSize: 14, lineHeight: 20, textAlign: 'center', padding: 16 },
});
