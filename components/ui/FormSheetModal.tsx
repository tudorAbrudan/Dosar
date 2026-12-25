import { ReactNode } from 'react';
import { Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { KeyboardSafeView } from '@/components/ui/KeyboardSafeView';
import { SheetHeader } from '@/components/ui/SheetHeader';

const Container = Platform.OS === 'android' ? KeyboardSafeView : View;

type Props = {
  visible: boolean;
  title: string;
  onClose: () => void;
  onSave: () => void;
  saving?: boolean;
  saveDisabled?: boolean;
  saveLabel?: string;
  cancelLabel?: string;
  children: ReactNode;
};

export function FormSheetModal({
  visible,
  title,
  onClose,
  onSave,
  saving = false,
  saveDisabled = false,
  saveLabel = 'Salvează',
  cancelLabel = 'Anulează',
  children,
}: Props) {
  const scheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const C = Colors[scheme];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={saving ? () => {} : onClose}
    >
      {/* iOS: coordonatele ferestrei nu se potrivesc cu ale tastaturii într-un `pageSheet`,
          deci ScrollView-ul își ajustează singur inset-ul (`automaticallyAdjustKeyboardInsets`).
          Android: proprietatea nu există, iar foaia e pe tot ecranul, deci măsurarea e corectă. */}
      <Container style={[styles.flex, { backgroundColor: C.background }]}>
        <SheetHeader
          title={title}
          onCancel={onClose}
          onSave={onSave}
          cancelLabel={cancelLabel}
          saveLabel={saveLabel}
          saving={saving}
          saveDisabled={saveDisabled}
        />

        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      </Container>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 16, gap: 16 },
});
