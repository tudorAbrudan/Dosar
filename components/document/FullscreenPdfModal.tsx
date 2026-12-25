/**
 * Modal fullscreen pentru vizualizarea unui PDF (pinch-zoom și scroll multi-pagină,
 * vezi `PdfView`).
 *
 * Counterpart la `FullscreenPhotoModal` — pentru imagini.
 */
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect } from 'react';
import { Modal, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';

import { PdfView } from '@/components/document/PdfView';

interface FullscreenPdfModalProps {
  uri: string | null;
  onClose: () => void;
}

export function FullscreenPdfModal({ uri, onClose }: FullscreenPdfModalProps) {
  useEffect(() => {
    if (!uri) return;
    void ScreenOrientation.unlockAsync();
    return () => {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
    };
  }, [uri]);

  return (
    <Modal
      visible={!!uri}
      transparent
      animationType="fade"
      statusBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <StatusBar hidden />
        {uri && <PdfView uri={uri} style={styles.pdf} />}
        <Pressable style={styles.closeBtn} onPress={onClose}>
          <Text style={styles.closeBtnText}>✕</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // PDF viewer e intenționat dark (theme-neutral overlay).
  // eslint-disable-next-line local-rules/no-hardcoded-hex-colors
  overlay: { flex: 1, backgroundColor: '#000' },
  pdf: { flex: 1 },
  closeBtn: {
    position: 'absolute',
    top: 60,
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    // Buton close peste overlay dark — bg translucent dark, theme-neutral.
    // eslint-disable-next-line local-rules/no-hardcoded-hex-colors
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Text peste fundal dark — alb intenționat.
  // eslint-disable-next-line local-rules/no-hardcoded-hex-colors
  closeBtnText: { color: '#fff', fontSize: 20, fontWeight: '600' },
});
