/**
 * Strat peste TOT ce e pe ecran, inclusiv peste ferestrele native (`<Modal>`, `/cropper`).
 *
 * O vedere absolută din `_layout.tsx` rămâne sub ele: cu o poză deschisă pe tot ecranul,
 * blocarea aplicației exista, dar nu se vedea.
 */
import type { ReactNode } from 'react';
import { BackHandler, Modal, Platform } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

export function TopOverlay({ children }: { children: ReactNode }) {
  // Pe Android un <Modal> deschis ulterior stă deasupra celor existente. Pe iOS un al doilea
  // <Modal> simultan nu apare (lecția ios-double-modal), deci stratul se pune pe fereastră.
  if (Platform.OS === 'ios') return <FullWindowOverlay>{children}</FullWindowOverlay>;
  return (
    <Modal
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => BackHandler.exitApp()}
    >
      {children}
    </Modal>
  );
}
