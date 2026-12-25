/**
 * Meniu cu oricâte opțiuni, pe ambele platforme.
 *
 * `Alert.alert` pe Android afișează cel mult 3 butoane și le aruncă tăcut pe celelalte:
 * „Adaugă atașament" pierdea exact „Adaugă PDF" și „Anulează". Pe iOS meniul rămâne alerta
 * de sistem; pe Android e o foaie proprie, randată de `ActionMenuHost` din `_layout.tsx`.
 *
 * Orice meniu cu mai mult de 3 opțiuni, sau cu un număr variabil, trece pe aici
 * (`scripts/platform-parity-audit.js`).
 */
import { useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type AlertButton,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColorScheme } from '@/components/useColorScheme';
import { dark, light, primary, statusColors } from '@/theme/colors';
import { radius } from '@/theme/layout';

interface Menu {
  title: string;
  message?: string;
  buttons: AlertButton[];
}

let present: ((menu: Menu) => void) | null = null;

export function showActionMenu(
  title: string,
  message: string | undefined,
  buttons: AlertButton[]
): void {
  if (Platform.OS === 'android' && present) present({ title, message, buttons });
  else Alert.alert(title, message, buttons);
}

/** Montat o singură dată, în `RootLayoutNav`. Pe iOS nu randează nimic. */
export function ActionMenuHost() {
  const palette = useColorScheme() === 'dark' ? dark : light;
  const insets = useSafeAreaInsets();
  const [menu, setMenu] = useState<Menu | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    present = setMenu;
    return () => {
      present = null;
    };
  }, []);

  if (!menu) return null;
  const cancel = menu.buttons.find(b => b.style === 'cancel');
  const options = menu.buttons.filter(b => b !== cancel);

  const choose = (button: AlertButton | undefined) => {
    setMenu(null);
    void button?.onPress?.();
  };

  return (
    // Tasta „Înapoi" și atingerea fundalului = „Anulează", inclusiv callback-ul lui:
    // unele meniuri așteaptă un răspuns (Promise).
    <Modal visible transparent animationType="fade" onRequestClose={() => choose(cancel)}>
      <Pressable
        style={[styles.backdrop, { backgroundColor: `${dark.background}99` }]}
        onPress={() => choose(cancel)}
        accessibilityLabel="Închide meniul"
      >
        <View
          onStartShouldSetResponder={() => true}
          style={[
            styles.sheet,
            { backgroundColor: palette.card, paddingBottom: insets.bottom + 8 },
          ]}
        >
          <Text style={[styles.title, { color: palette.text }]}>{menu.title}</Text>
          {menu.message ? (
            <Text style={[styles.message, { color: palette.textSecondary }]}>{menu.message}</Text>
          ) : null}
          <ScrollView style={styles.options} bounces={false}>
            {[...options, ...(cancel ? [cancel] : [])].map((b, i) => (
              <Pressable
                key={`${i}-${b.text}`}
                onPress={() => choose(b)}
                accessibilityRole="button"
                android_ripple={{ color: `${palette.textSecondary}33` }}
                style={[styles.option, i > 0 && { borderTopColor: palette.border }]}
              >
                <Text
                  style={[
                    styles.optionText,
                    {
                      color:
                        b.style === 'destructive'
                          ? statusColors.critical
                          : b === cancel
                            ? palette.textSecondary
                            : primary,
                    },
                  ]}
                >
                  {b.text}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingTop: 24,
    maxHeight: '80%',
  },
  title: { fontSize: 18, fontWeight: '600', paddingHorizontal: 24 },
  message: { fontSize: 14, lineHeight: 20, marginTop: 8, paddingHorizontal: 24 },
  options: { marginTop: 16, flexGrow: 0 },
  option: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'transparent',
  },
  optionText: { fontSize: 16, fontWeight: '500' },
});
