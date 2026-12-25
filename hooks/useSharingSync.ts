import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, InteractionManager, type AppStateStatus } from 'react-native';
import { router } from 'expo-router';

import { FEATURES } from '@/constants/platformFeatures';
import { syncSharedEntities, takeReceivedShareNotices } from '@/services/cloudShare';
import { on } from '@/services/events';
import {
  acknowledgeOwnerDeletion,
  acknowledgeOwnerStop,
  getUnseenOwnerStops,
  hasLocalEntity,
} from '@/services/shareClosing';
import { getUnseenOwnerDeletions } from '@/services/shareDeletion';
import { ENTITY_TYPE_LABELS } from '@/types';

/**
 * Hook global pentru sincronizarea live a partajării CloudKit. Mount-at o
 * singură dată în `RootLayoutNav` (lângă `useCloudBackup()`).
 *
 * Trigger-e (silent push = accelerator, NU garanție — throttling iOS, Low
 * Power Mode, force-quit; garanția de liveness e `AppState → active`):
 * - la mount (cold start)
 * - `AppState → active`
 * - `onRemoteChange` (silent push CloudKit / accept share / cont schimbat,
 *   emise de modulul nativ — vezi `ExpoCloudKitShareAppDelegate`)
 * - `cloud:restored` (după o restaurare din iCloud zonele primite au pierdut
 *   token-ul și trebuie re-descărcate)
 *
 * Import lazy al modulului nativ (poate lipsi pre-prebuild, la fel ca în
 * `cloudShare.ts`'s `native()`). Nu aruncă niciodată — eșecurile sunt expuse
 * prin `error`.
 */
/**
 * Anunță entitățile primite în sincronizarea curentă. Rulează DUPĂ pull, deci
 * `arrived` spune dacă navigarea are ce afișa. Fără acest pas, acceptarea unui
 * link (tap sau „Am un link") nu producea niciun semn în aplicație.
 */
async function announceReceivedShares(): Promise<void> {
  const notices = await takeReceivedShareNotices();
  for (const n of notices) {
    const name = n.title ?? ENTITY_TYPE_LABELS[n.entityType];
    // Navigarea din callback de Alert trece prin runAfterInteractions — altfel
    // iOS prinde snapshot în mijlocul dismiss-ului și ecranul rămâne alb
    // (.claude/lessons/2026-04-20-navigation-from-alert.md).
    const go = (href: string) => () =>
      InteractionManager.runAfterInteractions(() => router.push(href as never));
    if (n.arrived) {
      Alert.alert('Entitate primită', `„${name}" a fost partajată cu tine.`, [
        { text: 'Mai târziu', style: 'cancel' },
        { text: 'Vezi', onPress: go(`/(tabs)/entitati/${n.entityId}`) },
      ]);
    } else {
      Alert.alert(
        'Invitație primită',
        `Ai acces la „${name}", dar datele nu au ajuns încă. Verifică în Setări → Partajare.`,
        [
          { text: 'Mai târziu', style: 'cancel' },
          { text: 'Deschide', onPress: go('/partajare') },
        ]
      );
    }
  }
}

// Zonele al căror mesaj de ștergere / oprire e deja pe ecran: un sync nou (revenire
// din fundal, silent push) nu-l mai afișează a doua oară până nu apasă userul OK.
const closingNoticesOnScreen = new Set<string>();

/**
 * Anunță entitățile primite pe care owner-ul le-a șters „și la ei". Copia e deja
 * curățată la sync; OK-ul confirmă că userul a văzut mesajul și abia atunci aplicația
 * iese din partajare. Mesajul rămâne în așteptare până la OK, inclusiv după repornire.
 */
async function announceOwnerDeletions(): Promise<void> {
  for (const s of await getUnseenOwnerDeletions()) {
    if (closingNoticesOnScreen.has(s.zone_name)) continue;
    closingNoticesOnScreen.add(s.zone_name);
    const name = s.share_title ?? ENTITY_TYPE_LABELS[s.entity_type];
    const who = s.owner_display_name ?? 'Persoana care a partajat-o';
    Alert.alert(
      `„${name}" a fost ștearsă`,
      `${who} a șters-o, așa că a dispărut și de pe telefonul tău, împreună cu documentele primite prin partajare.`,
      [
        {
          text: 'OK',
          onPress: () => {
            void acknowledgeOwnerDeletion(s.zone_name)
              .catch(() => {})
              .finally(() => closingNoticesOnScreen.delete(s.zone_name));
          },
        },
      ],
      { cancelable: false }
    );
  }
}

/**
 * Anunță partajările primite pe care owner-ul le-a oprit. Copia rămâne, dar nu se mai
 * actualizează; OK-ul scoate userul din partajare, iar owner-ul vede asta drept
 * confirmare. Mesajul rămâne în așteptare până la OK, inclusiv după repornire.
 */
async function announceOwnerStops(): Promise<void> {
  for (const s of await getUnseenOwnerStops()) {
    if (closingNoticesOnScreen.has(s.zone_name)) continue;
    closingNoticesOnScreen.add(s.zone_name);
    const name = s.share_title ?? ENTITY_TYPE_LABELS[s.entity_type];
    const who = s.owner_display_name ?? 'Persoana care a partajat-o';
    const body = (await hasLocalEntity(s))
      ? `${who} a oprit partajarea. Copia rămâne la tine, dar nu se mai actualizează.`
      : `${who} a oprit partajarea înainte să primești datele.`;
    Alert.alert(
      `„${name}": partajarea s-a oprit`,
      body,
      [
        {
          text: 'OK',
          onPress: () => {
            void acknowledgeOwnerStop(s.zone_name)
              .catch(() => {})
              .finally(() => closingNoticesOnScreen.delete(s.zone_name));
          },
        },
      ],
      { cancelable: false }
    );
  }
}

export function useSharingSync() {
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (mountedRef.current) setLoading(true);
    try {
      await syncSharedEntities();
      await announceReceivedShares();
      await announceOwnerDeletions();
      await announceOwnerStops();
      if (mountedRef.current) setError(null);
    } catch (e) {
      if (mountedRef.current) setError(e instanceof Error ? e.message : 'Eroare necunoscută');
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!FEATURES.icloudSharing) return;
    mountedRef.current = true;
    void refresh();

    const appStateSub = AppState.addEventListener('change', (s: AppStateStatus) => {
      if (s === 'active') void refresh();
    });
    const offRestored = on('cloud:restored', () => void refresh());

    let remoteChangeSub: { remove(): void } | null = null;
    import('@/modules/expo-cloudkit-share/src')
      .then(m => {
        if (!mountedRef.current) return;
        remoteChangeSub = m.addRemoteChangeListener(() => void refresh());
      })
      .catch(() => {
        // modulul nu e (încă) linkat — pre-prebuild, safe pe simulator.
      });

    return () => {
      mountedRef.current = false;
      appStateSub.remove();
      offRestored();
      remoteChangeSub?.remove();
    };
  }, [refresh]);

  return { loading, error, refresh };
}
