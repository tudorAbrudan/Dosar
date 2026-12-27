import { useState, useEffect, useRef, useCallback } from 'react';
import {
  StyleSheet,
  View,
  Text,
  Pressable,
  TextInput,
  KeyboardAvoidingView,
  AppState,
  Keyboard,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import { BIOMETRIC_NAME } from '@/constants/platformFeatures';
import type { PinCheck } from '@/services/appLockPin';
import { primary, dark, statusColors } from '@/theme/colors';

interface AppLockScreenProps {
  biometricAvailable: boolean;
  onUnlockBiometric: () => Promise<boolean>;
  /** `null` = nu există PIN; rămâne doar deblocarea telefonului. */
  onUnlockPin: ((pin: string) => Promise<PinCheck>) | null;
  title?: string;
}

function formatWait(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} min`;
}

export default function AppLockScreen({
  biometricAvailable,
  onUnlockBiometric,
  onUnlockPin,
  title = 'Aplicația e blocată',
}: AppLockScreenProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  /** Secunde rămase din pauza de după prea multe PIN-uri greșite. */
  const [waitLeft, setWaitLeft] = useState(0);
  const loadingRef = useRef(false);

  // Tastatura unui formular deschis dedesubt ar rămâne peste ecranul de blocare.
  useEffect(() => Keyboard.dismiss(), []);

  const waiting = waitLeft > 0;
  useEffect(() => {
    if (!waiting) return;
    const until = Date.now() + waitLeft * 1000;
    const timer = setInterval(
      () => setWaitLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))),
      1000
    );
    return () => clearInterval(timer);
    // Pornește o dată per pauză; `waitLeft` se schimbă la fiecare secundă.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  const handleBiometric = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setError('');
    setLoading(true);
    try {
      const ok = await onUnlockBiometric();
      if (!ok) setError('Autentificare eșuată.');
    } catch {
      setError('Biometria nu este disponibilă.');
    } finally {
      setLoading(false);
      loadingRef.current = false;
    }
  }, [onUnlockBiometric]);

  // Auto-trigger doar când app-ul e vizibil (active), nu din fundal
  useEffect(() => {
    if (biometricAvailable && AppState.currentState === 'active') {
      handleBiometric();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [biometricAvailable]);

  // Auto-trigger când aplicația revine din fundal, cu delay pentru a lăsa
  // iOS să termine Face ID-ul de deblocare a telefonului înainte să cerem al nostru.
  // Nu la orice „active”: și închiderea promptului Face ID trece prin inactiv → activ, iar
  // „Cancel” îl redeschidea la nesfârșit, fără să se mai ajungă la câmpul de PIN.
  const fromBackgroundRef = useRef(AppState.currentState !== 'active');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') fromBackgroundRef.current = true;
      if (state !== 'active' || !fromBackgroundRef.current) return;
      fromBackgroundRef.current = false;
      if (biometricAvailable) timer = setTimeout(handleBiometric, 300);
    });
    return () => {
      sub.remove();
      if (timer) clearTimeout(timer);
    };
  }, [biometricAvailable, handleBiometric]);

  const handlePinSubmit = async () => {
    if (!onUnlockPin || !pin.trim()) return;
    setError('');
    setLoading(true);
    try {
      const { ok, waitSeconds } = await onUnlockPin(pin.trim());
      setPin('');
      setWaitLeft(waitSeconds);
      if (!ok && waitSeconds === 0) setError('PIN incorect.');
    } catch {
      setError('PIN-ul nu a putut fi verificat. Încearcă din nou.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior="padding">
      {/* Ecranul e închis la culoare în ambele teme. */}
      <StatusBar style="light" />
      <View style={styles.inner}>
        <Text style={styles.title}>{title}</Text>
        {biometricAvailable && (
          <Pressable style={styles.bioBtn} onPress={handleBiometric} disabled={loading}>
            <SymbolView
              name={{ ios: 'faceid', android: 'fingerprint', web: 'lock' }}
              tintColor={dark.text}
              size={48}
            />
            <Text style={styles.bioBtnText}>
              {onUnlockPin ? `Deschide cu ${BIOMETRIC_NAME}` : 'Deblochează'}
            </Text>
          </Pressable>
        )}
        {onUnlockPin && (
          <View style={styles.pinSection}>
            <Text style={styles.pinLabel}>
              {biometricAvailable ? 'sau introdu PIN-ul' : 'Introdu PIN-ul'}
            </Text>
            <TextInput
              style={styles.pinInput}
              value={pin}
              onChangeText={t => {
                setPin(t.replace(/\D/g, '').slice(0, 8));
                setError('');
              }}
              placeholder="PIN"
              placeholderTextColor={dark.textSecondary}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={8}
              editable={!loading && !waiting}
              onSubmitEditing={handlePinSubmit}
            />
            <Pressable
              style={[styles.pinBtn, (loading || waiting) && styles.pinBtnDisabled]}
              onPress={handlePinSubmit}
              disabled={loading || waiting || pin.length < 4}
            >
              <Text style={styles.pinBtnText}>Deschide</Text>
            </Pressable>
          </View>
        )}
        {waiting ? (
          <Text style={styles.error}>
            Prea multe încercări greșite. Încearcă din nou peste {formatWait(waitLeft)}.
          </Text>
        ) : error ? (
          <Text style={styles.error}>{error}</Text>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: dark.background,
    justifyContent: 'center',
    zIndex: 9999,
  },
  inner: { padding: 32, alignItems: 'center' },
  title: { fontSize: 20, fontWeight: '600', color: dark.text, marginBottom: 32 },
  bioBtn: {
    backgroundColor: primary,
    paddingVertical: 20,
    paddingHorizontal: 32,
    borderRadius: 16,
    alignItems: 'center',
    marginBottom: 28,
  },
  bioBtnText: { color: dark.text, fontSize: 16, marginTop: 12 },
  pinSection: { width: '100%', maxWidth: 280 },
  pinLabel: { color: dark.textSecondary, fontSize: 14, marginBottom: 8 },
  pinInput: {
    borderWidth: 1,
    borderColor: dark.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 18,
    color: dark.text,
    textAlign: 'center',
    marginBottom: 12,
  },
  pinBtn: {
    backgroundColor: primary,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  pinBtnDisabled: { opacity: 0.6 },
  pinBtnText: { color: dark.text, fontSize: 16, fontWeight: '600' },
  error: { color: statusColors.critical, marginTop: 16, fontSize: 14, textAlign: 'center' },
});
