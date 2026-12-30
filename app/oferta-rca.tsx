/**
 * „Compară oferte RCA": arată exact ce date pleacă spre asigra.ro și le trimite doar la
 * apăsarea butonului. Proprietarul e opțional și nu e ales dinainte: aplicația nu știe pe
 * numele cui e mașina.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';

import { useColorScheme } from '@/components/useColorScheme';
import { FormPageScreen } from '@/components/ui/FormPageScreen';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { AppButton } from '@/components/ui/AppButton';
import { dark, light, primary } from '@/theme/colors';
import {
  canHandOff,
  loadOwnerOptions,
  loadVehicleHandoff,
  missingFields,
  missingOwnerFields,
  ownerFields,
  sendRcaHandoff,
  vehicleFields,
  type HandoffField,
  type HandoffOwnerOption,
  type RcaHandoffData,
} from '@/services/insuranceHandoff';
import { getInsuranceOfferUrl, toInsuranceOfferPlacement } from '@/services/insuranceOffers';

type Loaded = { name: string | null; data: RcaHandoffData; owners: HandoffOwnerOption[] };

export default function OfertaRcaScreen() {
  const scheme = useColorScheme();
  const palette = scheme === 'dark' ? dark : light;
  const params = useLocalSearchParams<{
    vehicleId?: string;
    documentId?: string;
    placement?: string;
  }>();
  const placement = toInsuranceOfferPlacement(params.placement);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ownerKey, setOwnerKey] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const mounted = useRef(true);
  const request = useRef<AbortController | null>(null);

  // „Înapoi" cât se trimite = renunțare: oprim cererea și nu mai deschidem browserul.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadVehicleHandoff({ vehicleId: params.vehicleId, documentId: params.documentId }),
      loadOwnerOptions(),
    ])
      .then(([vehicle, owners]) => {
        if (active) setLoaded({ ...vehicle, owners });
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : 'Eroare necunoscută');
      });
    return () => {
      active = false;
    };
  }, [params.vehicleId, params.documentId]);

  const openEmptyForm = useCallback(() => {
    const url = getInsuranceOfferUrl('rca', placement);
    if (!url) return;
    Linking.openURL(url)
      .then(() => router.back())
      .catch(() => Alert.alert('Eroare', 'Nu am putut deschide browserul.'));
  }, [placement]);

  const owner = loaded?.owners.find(o => o.key === ownerKey)?.owner ?? null;
  const ready = loaded !== null && canHandOff(loaded.data);
  const missing = loaded ? missingFields(loaded.data) : [];
  const missingOwner = owner ? missingOwnerFields(owner) : [];

  async function send() {
    if (!loaded || sending) return;
    setSending(true);
    request.current = new AbortController();
    try {
      const url = await sendRcaHandoff(loaded.data, owner, placement, request.current);
      if (!mounted.current) return;
      await Linking.openURL(url);
      router.back();
    } catch {
      if (!mounted.current) return;
      Alert.alert(
        'Datele nu au ajuns pe asigra.ro',
        'Verifică internetul și încearcă din nou peste un minut sau deschide formularul necompletat.',
        [
          { text: 'Închide', style: 'cancel' },
          { text: 'Deschide necompletat', onPress: openEmptyForm },
        ]
      );
    } finally {
      if (mounted.current) setSending(false);
    }
  }

  const renderFields = (rows: HandoffField[]) =>
    rows.map(f => (
      <View key={f.label} style={[styles.field, { borderBottomColor: palette.border }]}>
        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>{f.label}</Text>
        <Text selectable style={[styles.fieldValue, { color: palette.text }]}>
          {f.value}
        </Text>
      </View>
    ));

  const renderMissing = (rows: HandoffField[]) => (
    <>
      <Text style={[styles.section, { color: palette.textSecondary }]}>NU LE AVEM ÎN DOSAR</Text>
      <SurfaceCard style={styles.card}>
        {rows.map(f => (
          <View key={f.label} style={styles.missing}>
            <Text style={[styles.optionName, { color: palette.text }]}>{f.label}</Text>
            <Text style={[styles.hint, { color: palette.textSecondary }]}>{f.value}</Text>
          </View>
        ))}
        <Text style={[styles.hint, styles.missing, { color: palette.textSecondary }]}>
          Le poți completa și direct pe asigra.ro.
        </Text>
      </SurfaceCard>
    </>
  );

  return (
    <FormPageScreen
      title="Oferte RCA"
      onSave={ready ? send : openEmptyForm}
      saving={sending}
      saveDisabled={loaded === null && error === null}
      saveLabel={ready ? 'Trimite și vezi ofertele' : 'Deschide asigra.ro'}
    >
      {error !== null ? (
        <Text style={[styles.intro, { color: palette.text }]}>
          Nu am putut citi datele mașinii: {error}
        </Text>
      ) : loaded === null ? (
        <ActivityIndicator color={primary} style={styles.loader} />
      ) : !ready ? (
        <Text style={[styles.intro, { color: palette.text }]}>
          Mașina nu are încă număr de înmatriculare sau serie de șasiu în aplicație. Adaugă talonul
          ca să completăm formularul sau deschide asigra.ro și completează datele acolo.
        </Text>
      ) : (
        <>
          <Text style={[styles.intro, { color: palette.text }]}>
            Trimitem datele de mai jos pe asigra.ro, ca formularul de ofertă să se deschidă
            completat. Le verifici acolo înainte să le salvezi.
          </Text>

          <Text style={[styles.section, { color: palette.textSecondary }]}>
            MAȘINA{loaded.name ? ` · ${loaded.name}` : ''}
          </Text>
          <SurfaceCard style={styles.card}>{renderFields(vehicleFields(loaded.data))}</SurfaceCard>

          {missing.length > 0 ? renderMissing(missing) : null}

          <Text style={[styles.section, { color: palette.textSecondary }]}>
            PROPRIETARUL DIN TALON (OPȚIONAL)
          </Text>
          <SurfaceCard style={styles.card}>
            {[{ key: null, name: 'Completez eu pe asigra.ro' }, ...loaded.owners].map(o => {
              const selected = o.key === ownerKey;
              const incomplete = 'owner' in o && o.owner === null;
              return (
                <Pressable
                  key={o.key ?? 'none'}
                  disabled={incomplete}
                  onPress={() => setOwnerKey(o.key)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: incomplete }}
                  accessibilityLabel={o.name}
                  style={[styles.option, incomplete && styles.disabled]}
                >
                  <Ionicons
                    name={selected ? 'radio-button-on' : 'radio-button-off'}
                    size={22}
                    color={selected ? primary : palette.textSecondary}
                  />
                  <View style={styles.optionText}>
                    <Text style={[styles.optionName, { color: palette.text }]}>{o.name}</Text>
                    {incomplete ? (
                      <Text style={[styles.hint, { color: palette.textSecondary }]}>
                        {o.key?.startsWith('company:')
                          ? 'Adaugă CUI-ul firmei ca să o poți alege'
                          : 'Adaugă buletinul ca să o poți alege'}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            {owner ? renderFields(ownerFields(owner)) : null}
          </SurfaceCard>
          {missingOwner.length > 0 ? renderMissing(missingOwner) : null}

          <View style={styles.privacy}>
            <Ionicons name="lock-closed-outline" size={16} color={palette.textSecondary} />
            <Text style={[styles.hint, styles.optionText, { color: palette.textSecondary }]}>
              Datele pleacă criptat, doar când apeși butonul. Linkul merge o singură dată, 10
              minute. Pozele, notele și celelalte documente rămân pe telefon.
            </Text>
          </View>
          <AppButton
            title="Deschide fără să trimiți date"
            variant="outline"
            onPress={openEmptyForm}
            disabled={sending}
          />
        </>
      )}
    </FormPageScreen>
  );
}

const styles = StyleSheet.create({
  loader: { marginTop: 32 },
  intro: { fontSize: 15, lineHeight: 22 },
  section: { fontSize: 12, fontWeight: '600', letterSpacing: 0.6, marginBottom: -8 },
  card: { paddingHorizontal: 16, paddingVertical: 8 },
  field: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fieldLabel: { fontSize: 14, flexShrink: 0, maxWidth: '50%' },
  fieldValue: { fontSize: 14, fontWeight: '600', flex: 1, textAlign: 'right' },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingVertical: 8,
  },
  missing: { paddingVertical: 8, gap: 2 },
  optionText: { flex: 1 },
  optionName: { fontSize: 15 },
  hint: { fontSize: 13, lineHeight: 18 },
  disabled: { opacity: 0.5 },
  privacy: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
});
