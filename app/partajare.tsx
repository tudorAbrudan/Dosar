import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  InteractionManager,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';

import { useColorScheme } from '@/components/useColorScheme';
import { FEATURES } from '@/constants/platformFeatures';
import { friendlyCloudKitMessage } from '@/services/cloudShare';
import { dark, light, onPrimary, primary, statusColors } from '@/theme/colors';
import { useEntities } from '@/hooks/useEntities';
import { useSharing } from '@/hooks/useSharing';
import { OrphanedSharesCard } from '@/components/sharing/OrphanedSharesCard';
import { ClosingSharesCard } from '@/components/sharing/ClosingSharesCard';
import { SHARE_CLOSE_GRACE_DAYS, shareCloseKind } from '@/services/shareClosing';
import { ENTITY_TYPE_EMOJI, ENTITY_TYPE_LABELS } from '@/types';
import type { EntityType } from '@/types';
import type { SharedEntity, SharePermission } from '@/services/sharing';

const PERMISSION_LABELS: Record<SharePermission, string> = {
  read: 'Doar citire',
  readwrite: 'Poate edita',
};

interface ShareableRow {
  type: EntityType;
  id: string;
  name: string;
}

function formatRelativeTime(isoString: string): string {
  const diff = Math.max(0, Date.now() - new Date(isoString).getTime());
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'acum';
  if (minutes < 60) return `acum ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `acum ${hours}h`;
  const days = Math.floor(hours / 24);
  return `acum ${days} ${days === 1 ? 'zi' : 'zile'}`;
}

export default function PartajareScreen() {
  const scheme = useColorScheme();
  const palette = scheme === 'dark' ? dark : light;

  const {
    persons,
    vehicles,
    properties,
    animals,
    companies,
    loading: entitiesLoading,
    error: entitiesError,
  } = useEntities();
  const {
    shares,
    closings,
    available,
    diagnostics,
    loading,
    error,
    share,
    revoke,
    leave,
    closeNow,
    sync,
    acceptByURL,
  } = useSharing();
  // Cheia rândului aflat momentan într-un apel CloudKit (createSharedZone +
  // pushRecords + shareZone durează câteva secunde) — arată un spinner cât
  // timp userul altfel n-ar avea niciun semn că s-a întâmplat ceva.
  const [sharingKey, setSharingKey] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);

  const zoneDiagnostic = (type: EntityType, id: string) =>
    diagnostics.zones.find(z => z.entityType === type && z.entityId === id);

  const shareable = useMemo<ShareableRow[]>(
    () => [
      ...vehicles.map(v => ({ type: 'vehicle' as EntityType, id: v.id, name: v.name })),
      ...persons.map(p => ({ type: 'person' as EntityType, id: p.id, name: p.name })),
      ...properties.map(p => ({ type: 'property' as EntityType, id: p.id, name: p.name })),
      ...animals.map(a => ({ type: 'animal' as EntityType, id: a.id, name: a.name })),
      ...companies.map(c => ({ type: 'company' as EntityType, id: c.id, name: c.name })),
    ],
    [persons, vehicles, properties, animals, companies]
  );

  const ownedShares = useMemo(() => shares.filter(s => s.role === 'owner'), [shares]);
  const receivedShares = useMemo(() => shares.filter(s => s.role === 'participant'), [shares]);

  // Numele real al entității primite — odată sincronizată, apare în `shareable`
  // (aceleași liste locale). Înainte de primul sync reușit, cade pe eticheta de tip.
  const entityNameByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of shareable) map.set(`${row.type}:${row.id}`, row.name);
    return map;
  }, [shareable]);

  // Partajări proprii a căror entitate nu mai e pe telefon: nu apar în „Entitățile
  // mele" (lista vine din entitățile locale), dar sunt încă active în iCloud. Doar cu
  // listele încărcate cu succes: o eroare de încărcare le lasă goale și ar propune
  // „Revocă" pe partajări ale căror entități există.
  const orphanedShares = useMemo(
    () =>
      entitiesLoading || entitiesError
        ? []
        : ownedShares.filter(s => !entityNameByKey.has(`${s.entity_type}:${s.entity_id}`)),
    [entitiesLoading, entitiesError, ownedShares, entityNameByKey]
  );

  const findOwnedShare = (type: EntityType, id: string) =>
    ownedShares.find(s => s.entity_type === type && s.entity_id === id);
  const isShared = (type: EntityType, id: string) => !!findOwnedShare(type, id);

  const onSendFile = (row: ShareableRow) =>
    router.push({
      pathname: '/trimite-pachet',
      params: { entityType: row.type, entityId: row.id },
    });

  const onShare = (row: ShareableRow) => {
    if (!available) {
      onSendFile(row);
      return;
    }
    Alert.alert(
      'Partajează',
      `„${row.name}": live prin iCloud, dacă celălalt are iPhone, sau ca fișier, pe orice telefon.`,
      [
        { text: 'Anulează', style: 'cancel' },
        // Din callback-ul alertei, următoarea alertă / navigare așteaptă închiderea ei.
        {
          text: 'Live prin iCloud',
          onPress: () => InteractionManager.runAfterInteractions(() => onShareLive(row)),
        },
        {
          text: 'Trimite ca fișier',
          onPress: () => InteractionManager.runAfterInteractions(() => onSendFile(row)),
        },
      ]
    );
  };

  const onShareLive = (row: ShareableRow) => {
    const rowKey = `${row.type}-${row.id}`;
    const doShare = (permission: SharePermission) => {
      setSharingKey(rowKey);
      return share(row.type, row.id, permission)
        .catch(e => {
          // Cauza reală, nu un „reîncearcă" generic: aici ajung erorile CloudKit
          // care altfel lăsau un share creat peste o zonă goală.
          Alert.alert('Partajare', friendlyCloudKitMessage(e));
        })
        .finally(() => setSharingKey(null));
    };
    Alert.alert('Partajează', `Ce acces are persoana cu care partajezi „${row.name}"?`, [
      { text: 'Anulează', style: 'cancel' },
      { text: 'Doar citire', onPress: () => void doShare('read') },
      { text: 'Poate edita', onPress: () => void doShare('readwrite') },
    ]);
  };

  const onAcceptByURL = () => {
    Alert.prompt(
      'Am un link de partajare',
      'Lipește link-ul de partajare primit (ex. WhatsApp).',
      [
        { text: 'Anulează', style: 'cancel' },
        {
          text: 'Acceptă',
          onPress: (url?: string) => {
            if (!url) return;
            setAccepting(true);
            void acceptByURL(url.trim())
              .catch(() => {
                Alert.alert('Partajare', 'Nu s-a putut accepta link-ul. Verifică-l și reîncearcă.');
              })
              .finally(() => setAccepting(false));
          },
        },
      ],
      'plain-text'
    );
  };

  const onRevoke = (row: ShareableRow) => {
    Alert.alert(
      'Revocă accesul',
      `Oprești partajarea „${row.name}"? Ceilalți păstrează ce au primit și văd un mesaj că ai oprit-o. Partajarea se închide după ce confirmă toți, cel târziu în ${SHARE_CLOSE_GRACE_DAYS} de zile.`,
      [
        { text: 'Anulează', style: 'cancel' },
        { text: 'Revocă', style: 'destructive', onPress: () => void revoke(row.type, row.id) },
      ]
    );
  };

  const onCloseNow = (s: SharedEntity, name: string) => {
    Alert.alert(
      'Oprești partajarea acum?',
      shareCloseKind(s) === 'delete'
        ? `Cine n-a confirmat încă păstrează „${name}" pe telefon.`
        : `Cine n-a confirmat încă păstrează copia, fără mesajul că ai oprit partajarea.`,
      [
        { text: 'Anulează', style: 'cancel' },
        {
          text: 'Oprește',
          style: 'destructive',
          onPress: () =>
            void closeNow(s.zone_name).catch(e => {
              Alert.alert('Partajare', friendlyCloudKitMessage(e));
            }),
        },
      ]
    );
  };

  const onLeave = (s: SharedEntity) => {
    const name =
      entityNameByKey.get(`${s.entity_type}:${s.entity_id}`) ??
      s.share_title ??
      ENTITY_TYPE_LABELS[s.entity_type];
    Alert.alert(
      'Renunță la partajare',
      `Nu mai primești actualizări pentru „${name}"? Ce ai văzut deja rămâne la tine.`,
      [
        { text: 'Anulează', style: 'cancel' },
        {
          text: 'Renunță',
          style: 'destructive',
          onPress: () => void leave(s.entity_type, s.entity_id),
        },
      ]
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: palette.background }]}>
      <Stack.Screen options={{ title: 'Partajare' }} />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Partajarea live există doar pe iPhone; pachetul merge peste tot. */}
        {FEATURES.icloudSharing ? (
          <View
            style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}
          >
            <View style={styles.statusRow}>
              <Ionicons
                name={available ? 'cloud-done' : 'cloud-offline'}
                size={22}
                color={available ? statusColors.ok : statusColors.warning}
              />
              <Text style={[styles.statusText, { color: palette.text }]}>
                {available ? 'iCloud disponibil' : 'iCloud indisponibil'}
              </Text>
              <TouchableOpacity onPress={() => void sync()} style={styles.syncBtn}>
                <Ionicons name="refresh" size={20} color={primary} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.hint, { color: palette.textSecondary }]}>
              Live prin iCloud: modificările ajung singure la celălalt iPhone. Documentele medicale,
              notele private și cardurile rămân doar la tine.
            </Text>
            {!available ? (
              <Text style={[styles.hint, { color: statusColors.warning, marginTop: 4 }]}>
                Telefonul nu e conectat la un cont iCloud (Setări → [numele tău] → iCloud). Poți
                trimite entitățile ca fișier.
              </Text>
            ) : null}
            {diagnostics.pendingPushCount > 0 ? (
              <Text style={[styles.hint, { color: statusColors.warning, marginTop: 4 }]}>
                {diagnostics.pendingPushCount}{' '}
                {diagnostics.pendingPushCount === 1 ? 'modificare' : 'modificări'} în așteptare de
                sincronizare.
              </Text>
            ) : null}
            {diagnostics.stuckCount > 0 ? (
              <Text style={[styles.hint, { color: statusColors.critical, marginTop: 4 }]}>
                {diagnostics.stuckCount}{' '}
                {diagnostics.stuckCount === 1 ? 'modificare blocată' : 'modificări blocate'} — au
                eșuat repetat. Verifică iCloud și conexiunea, apoi apasă „Reîmprospătează".
              </Text>
            ) : null}
          </View>
        ) : (
          <Text style={[styles.hint, styles.lead, { color: palette.textSecondary }]}>
            Trimiți o entitate cu documentele ei într-un fișier, prin orice aplicație. Se deschide
            în Dosar pe Android și pe iPhone. Documentele medicale, notele private și cardurile
            rămân doar la tine.
          </Text>
        )}

        <TouchableOpacity
          onPress={() => router.push('/primeste-pachet')}
          accessibilityRole="button"
          style={[
            styles.card,
            styles.receive,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}
        >
          <Ionicons name="download-outline" size={22} color={primary} />
          <View style={styles.rowText}>
            <Text style={[styles.rowName, { color: palette.text }]}>Am primit un fișier</Text>
            <Text style={[styles.rowSub, { color: palette.textSecondary }]}>
              Deschide un pachet „Dosar_….zip”
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={palette.textSecondary} />
        </TouchableOpacity>

        {error ? (
          <Text style={[styles.error, { color: statusColors.critical }]}>{error}</Text>
        ) : null}

        {/* Entitățile mele */}
        <Text style={[styles.section, { color: palette.textSecondary }]}>ENTITĂȚILE MELE</Text>
        <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
          {shareable.length === 0 ? (
            <Text style={[styles.empty, { color: palette.textSecondary }]}>
              {loading ? 'Se încarcă…' : 'Nu ai entități de partajat.'}
            </Text>
          ) : (
            shareable.map((row, idx) => {
              const ownedShare = findOwnedShare(row.type, row.id);
              const shared = !!ownedShare;
              const diag = shared ? zoneDiagnostic(row.type, row.id) : undefined;
              const isSharing = sharingKey === `${row.type}-${row.id}`;
              return (
                <View
                  key={`${row.type}-${row.id}`}
                  style={[
                    styles.row,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: palette.border,
                    },
                  ]}
                >
                  <Text style={styles.emoji}>{ENTITY_TYPE_EMOJI[row.type]}</Text>
                  <View style={styles.rowText}>
                    <Text style={[styles.rowName, { color: palette.text }]} numberOfLines={1}>
                      {row.name}
                    </Text>
                    <Text style={[styles.rowSub, { color: palette.textSecondary }]}>
                      {ENTITY_TYPE_LABELS[row.type]}
                      {ownedShare ? ` • ${PERMISSION_LABELS[ownedShare.permission]}` : ''}
                    </Text>
                    {diag?.lastSyncError ? (
                      <Text
                        style={[styles.rowDiagnostic, { color: statusColors.critical }]}
                        numberOfLines={1}
                      >
                        Eroare sincronizare: {diag.lastSyncError}
                      </Text>
                    ) : diag?.lastSyncedAt ? (
                      <Text style={[styles.rowDiagnostic, { color: palette.textSecondary }]}>
                        Sincronizat {formatRelativeTime(diag.lastSyncedAt)}
                      </Text>
                    ) : null}
                  </View>
                  {shared ? (
                    <TouchableOpacity onPress={() => onRevoke(row)} style={styles.action}>
                      <Text style={[styles.actionText, { color: statusColors.critical }]}>
                        Revocă
                      </Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      onPress={() => onShare(row)}
                      style={[styles.actionPrimary, { backgroundColor: primary }]}
                      disabled={isSharing}
                    >
                      {isSharing ? (
                        <ActivityIndicator size="small" color={onPrimary} />
                      ) : (
                        <Ionicons name="share-outline" size={16} color={onPrimary} />
                      )}
                      <Text style={styles.actionPrimaryText}>
                        {isSharing ? 'Se partajează…' : available ? 'Partajează' : 'Trimite'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              );
            })
          )}
        </View>

        {FEATURES.icloudSharing ? (
          <>
            <OrphanedSharesCard
              shares={orphanedShares}
              onRevoke={(s, name) => onRevoke({ type: s.entity_type, id: s.entity_id, name })}
            />

            <ClosingSharesCard shares={closings} onCloseNow={onCloseNow} />

            {/* Partajat cu mine */}
            <View style={styles.sectionRow}>
              <Text style={[styles.section, styles.sectionInRow, { color: palette.textSecondary }]}>
                PARTAJAT CU MINE
              </Text>
              <TouchableOpacity onPress={onAcceptByURL} disabled={accepting}>
                {accepting ? (
                  <ActivityIndicator size="small" color={primary} />
                ) : (
                  <Text style={[styles.sectionAction, { color: primary }]}>+ Am un link</Text>
                )}
              </TouchableOpacity>
            </View>
            <View
              style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}
            >
              {receivedShares.length === 0 ? (
                <Text style={[styles.empty, { color: palette.textSecondary }]}>
                  Nimic încă. Când cineva îți partajează o entitate, apare aici.
                </Text>
              ) : (
                receivedShares.map((s, idx) => {
                  const diag = diagnostics.zones.find(z => z.zoneName === s.zone_name);
                  // Entitatea a ajuns efectiv local? (numele se resolvă din listele
                  // locale). Dacă nu, rândul nu e „gata" — spune-o explicit, în loc să
                  // arate un share aparent normal care nu duce nicăieri.
                  const arrived = entityNameByKey.has(`${s.entity_type}:${s.entity_id}`);
                  return (
                    <View
                      key={s.id}
                      style={[
                        styles.row,
                        idx > 0 && {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: palette.border,
                        },
                      ]}
                    >
                      <Text style={styles.emoji}>{ENTITY_TYPE_EMOJI[s.entity_type]}</Text>
                      <View style={styles.rowText}>
                        <Text style={[styles.rowName, { color: palette.text }]} numberOfLines={1}>
                          {entityNameByKey.get(`${s.entity_type}:${s.entity_id}`) ??
                            s.share_title ??
                            ENTITY_TYPE_LABELS[s.entity_type]}
                        </Text>
                        <Text style={[styles.rowSub, { color: palette.textSecondary }]}>
                          {/* owner_name e identificatorul opac CloudKit (`_a1b2…`) — a-l
                              afișa e mai rău decât inutil. */}
                          {s.owner_display_name ?? 'partajat de cineva'} •{' '}
                          {PERMISSION_LABELS[s.permission]}
                        </Text>
                        {diag?.lastSyncError ? (
                          <Text
                            style={[styles.rowDiagnostic, { color: statusColors.critical }]}
                            numberOfLines={2}
                          >
                            Eroare sincronizare: {diag.lastSyncError}
                          </Text>
                        ) : !arrived ? (
                          <Text style={[styles.rowDiagnostic, { color: statusColors.warning }]}>
                            Datele nu au ajuns încă — apasă ⟳ sus. Dacă rămâne așa, cel care a
                            partajat trebuie să reîncerce.
                          </Text>
                        ) : diag?.lastSyncedAt ? (
                          <Text style={[styles.rowDiagnostic, { color: palette.textSecondary }]}>
                            Sincronizat {formatRelativeTime(diag.lastSyncedAt)}
                          </Text>
                        ) : null}
                      </View>
                      <TouchableOpacity onPress={() => onLeave(s)} style={styles.action}>
                        <Text style={[styles.actionText, { color: statusColors.critical }]}>
                          Renunță
                        </Text>
                      </TouchableOpacity>
                    </View>
                  );
                })
              )}
            </View>

            <Text style={[styles.beta, { color: palette.textSecondary }]}>
              Funcție în Beta. Sincronizarea live între conturi se validează la testarea pe două
              dispozitive.
            </Text>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14, marginBottom: 8 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  statusText: { fontSize: 16, fontWeight: '600', flex: 1 },
  syncBtn: { padding: 4 },
  hint: { fontSize: 13, marginTop: 8, lineHeight: 18 },
  lead: { marginTop: 0, marginBottom: 16, paddingHorizontal: 4 },
  receive: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 8 },
  error: { fontSize: 13, marginBottom: 8 },
  section: { fontSize: 12, fontWeight: '600', marginTop: 16, marginBottom: 6, marginLeft: 4 },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  sectionInRow: { marginTop: 0, marginBottom: 0, marginLeft: 0 },
  sectionAction: { fontSize: 12, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  emoji: { fontSize: 22 },
  rowText: { flex: 1 },
  rowName: { fontSize: 15, fontWeight: '500' },
  rowSub: { fontSize: 12, marginTop: 2 },
  rowDiagnostic: { fontSize: 11, marginTop: 2 },
  action: { paddingHorizontal: 10, paddingVertical: 6 },
  actionText: { fontSize: 14, fontWeight: '600' },
  actionPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  actionPrimaryText: { color: onPrimary, fontSize: 14, fontWeight: '600' },
  empty: { fontSize: 14, paddingVertical: 8, textAlign: 'center' },
  beta: { fontSize: 12, marginTop: 20, textAlign: 'center', lineHeight: 17 },
});
