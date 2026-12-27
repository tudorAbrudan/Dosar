import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/** Durata animației de închidere a unui `<Modal>` pe Android, cu rezervă. */
const ANDROID_DISMISS_MS = 350;

/**
 * Valoarea pentru `onDismiss` a unui `<Modal>`, valabilă pe ambele platforme.
 *
 * React Native cheamă `onDismiss` doar pe iOS. Un pas care îl așteaptă (Alert sau alt modal după
 * parolă) nu mai venea niciodată pe Android; acolo îl pornim noi, după închidere.
 */
export function useModalDismissed(
  visible: boolean,
  onDismissed: (() => void) | undefined
): (() => void) | undefined {
  const callback = useRef(onDismissed);
  callback.current = onDismissed;
  const wasVisible = useRef(visible);

  useEffect(() => {
    const closed = wasVisible.current && !visible;
    wasVisible.current = visible;
    if (Platform.OS !== 'android' || !closed) return;
    const timer = setTimeout(() => callback.current?.(), ANDROID_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  return onDismissed;
}
