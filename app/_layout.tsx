import { ThemeProvider } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import { Stack, usePathname, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Linking,
  DeviceEventEmitter,
  StyleSheet,
  View,
  useColorScheme as useColorSchemeNative,
} from 'react-native';
import 'react-native-reanimated';
import { ShareIntentProvider, useShareIntentContext } from 'expo-share-intent';

import AppLockScreen from '@/components/AppLockScreen';
import { ActionMenuHost } from '@/components/ui/ActionMenu';
import { TopOverlay } from '@/components/ui/TopOverlay';
import OnboardingWizard from '@/components/OnboardingWizard';
import ReviewSentimentModal from '@/components/ReviewSentimentModal';
import { UpdateBanner } from '@/components/UpdateBanner';
import { UpdateBlocker } from '@/components/UpdateBlocker';
import { checkForUpdate, dismissUpdate } from '@/services/updateCheck';
import type { UpdateInfo } from '@/services/updateCheck';
import { AppLightTheme, AppDarkTheme } from '@/constants/Theme';
import { ThemePreferenceContext } from '@/hooks/useThemeScheme';
import type { ThemePreference } from '@/hooks/useThemeScheme';
import { useAppLock } from '@/hooks/useAppLock';
import { useReviewPrompt } from '@/hooks/useReviewPrompt';
import { useCloudBackup } from '@/hooks/useCloudBackup';
import { useSharingSync } from '@/hooks/useSharingSync';
import { releaseModelForBackground } from '@/services/localModel';
import { pullPendingShareIntent } from '@/services/shareIntentFallback';
import { findPackageFile, toFileUri } from '@/services/shareIntentIngest';
import { db } from '@/services/db';
import * as settings from '@/services/settings';

export const ONBOARDING_RESET_EVENT = 'onboarding_reset';

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = {
  initialRouteName: '(tabs)',
};

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  });

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return (
    // Fără `resetOnBackground`: promptul Face ID trece aplicația în „inactiv”, iar
    // biblioteca uita fișierul primit înainte să apuce userul să deblocheze.
    <ShareIntentProvider options={{ resetOnBackground: false }}>
      <RootLayoutNav />
    </ShareIntentProvider>
  );
}

function parseDeepLink(url: string): string | null {
  const match = url.match(/documente\/([a-zA-Z0-9\-]+)/);
  return match?.[1] ?? null;
}

function RootLayoutNav() {
  const systemScheme = useColorSchemeNative();
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>('auto');
  const appLock = useAppLock();
  const router = useRouter();
  const pathname = usePathname();
  const {
    isReady: shareReady,
    hasShareIntent,
    shareIntent,
    resetShareIntent,
  } = useShareIntentContext();
  const openedPackageRef = useRef<string | null>(null);
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const reviewPrompt = useReviewPrompt();
  useCloudBackup(); // global AppState wiring; result is unused at root.
  useSharingSync(); // AppState-active + onRemoteChange pentru CloudKit sharing (Increment 2)

  const showReviewModal =
    reviewPrompt.visible && onboardingDone === true && !appLock.locked && !updateInfo;

  // Share din alte aplicații: iOS 27 nu mai livrează URL-ul cu cheia (vezi
  // shareIntentFallback) → cerem datele extensiei direct la pornire și la fiecare
  // revenire în prim-plan.
  useEffect(() => {
    if (!shareReady) return;
    void pullPendingShareIntent();
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') void pullPendingShareIntent();
    });
    return () => sub.remove();
  }, [shareReady]);

  // Share primit → ecranul „Adaugă document" (preia fișierele și resetează intentul). Un ZIP
  // e un pachet Dosar trimis de altcineva și are ecranul lui.
  // Așteaptă onboarding-ul și deblocarea aplicației.
  useEffect(() => {
    if (!hasShareIntent || onboardingDone !== true || appLock.loading || appLock.locked) return;
    const packageFile = findPackageFile(shareIntent.files ?? []);
    if (packageFile) {
      resetShareIntent();
      // Modulul poate anunța același fișier de două ori (vezi pullPendingShareIntent).
      if (pathname === '/primeste-pachet' && openedPackageRef.current === packageFile.path) return;
      openedPackageRef.current = packageFile.path;
      // cross-tab-back-audit-ignore: share din altă aplicație, fără ecran sursă
      router.push({ pathname: '/primeste-pachet', params: { uri: toFileUri(packageFile.path) } });
      return;
    }
    if (pathname.endsWith('/documente/add')) return;
    // cross-tab-back-audit-ignore: share din altă aplicație, fără ecran sursă
    router.push('/(tabs)/documente/add');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasShareIntent, onboardingDone, appLock.loading, appLock.locked, pathname]);

  // Deep link handler: acte:///documente/{id} → deschide documentul
  useEffect(() => {
    const handleURL = (url: string) => {
      const docId = parseDeepLink(url);
      // cross-tab-back-audit-ignore: deep link, fără ecran sursă
      if (docId) router.push(`/(tabs)/documente/${docId}`);
    };

    // App pornită din deep link (cold start)
    Linking.getInitialURL().then(url => {
      if (url) handleURL(url);
    });

    // App deja pornită, primește deep link
    const sub = Linking.addEventListener('url', ({ url }) => handleURL(url));
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    settings.getThemePreference().then(setThemePreferenceState);
  }, []);

  function setPreference(p: ThemePreference) {
    setThemePreferenceState(p);
    void settings.setThemePreference(p);
  }

  const effectiveScheme: 'light' | 'dark' =
    themePreference === 'auto' ? (systemScheme === 'dark' ? 'dark' : 'light') : themePreference;

  useEffect(() => {
    async function checkOnboarding() {
      const done = await settings.isOnboardingDone();
      if (done) {
        setOnboardingDone(true);
        return;
      }
      // Utilizatori existenți care nu au trecut prin onboarding
      const result = db.getFirstSync<{ cnt: number }>('SELECT COUNT(*) as cnt FROM persons');
      const hasData = (result?.cnt ?? 0) > 0;
      if (hasData) {
        await settings.setOnboardingDone();
        setOnboardingDone(true);
      } else {
        setOnboardingDone(false);
      }
    }
    checkOnboarding();
  }, []);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(ONBOARDING_RESET_EVENT, () => {
      setOnboardingDone(false);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    checkForUpdate().then(info => {
      if (info) setUpdateInfo(info);
    });
  }, []);

  // App-ul rămâne portrait la nivel global; doar vizualizările fullscreen de
  // document (FullscreenPhotoModal / FullscreenPdfModal) deblochează rotirea.
  useEffect(() => {
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP);
  }, []);

  // La trecerea în background, eliberează modelul AI local (câțiva GB rezidenți)
  // ca să nu fie omorât de jetsam-ul iOS — cauza pentru „app-ul se închide
  // instant când îl readuc din fundal". Re-init lazy la următoarea inferență.
  // Doar pe 'background' (real leave), nu 'inactive' (tranzient: app switcher,
  // notification center) — altfel s-ar reîncărca modelul inutil.
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') {
        void releaseModelForBackground();
      }
    });
    return () => sub.remove();
  }, []);

  return (
    <ThemePreferenceContext.Provider value={{ preference: themePreference, setPreference }}>
      <ThemeProvider value={effectiveScheme === 'dark' ? AppDarkTheme : AppLightTheme}>
        {/* După tema aleasă în aplicație, nu a telefonului; pe Android, fără ea, ora și
            bateria erau albe pe fundal alb. */}
        <StatusBar style={effectiveScheme === 'dark' ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="cloud-backup"
            options={{ headerShown: true, headerBackTitle: 'Înapoi' }}
          />
          <Stack.Screen
            name="partajare"
            options={{ headerShown: true, headerBackTitle: 'Înapoi' }}
          />
          <Stack.Screen
            name="trimite-pachet"
            options={{ headerShown: true, headerBackTitle: 'Înapoi' }}
          />
          <Stack.Screen
            name="primeste-pachet"
            options={{ headerShown: true, headerBackTitle: 'Înapoi' }}
          />
          <Stack.Screen
            name="oferta-rca"
            options={{ headerShown: true, headerBackTitle: 'Înapoi' }}
          />
          <Stack.Screen
            name="cropper"
            options={{ presentation: 'fullScreenModal', headerShown: false }}
          />
        </Stack>
        {updateInfo && onboardingDone === true && updateInfo.mandatory && (
          <UpdateBlocker version={updateInfo.version} />
        )}
        {updateInfo && !appLock.locked && onboardingDone === true && !updateInfo.mandatory && (
          <UpdateBanner
            version={updateInfo.version}
            onDismiss={() => {
              dismissUpdate(updateInfo.version);
              setUpdateInfo(null);
            }}
          />
        )}
        {appLock.loading && (
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: (effectiveScheme === 'dark' ? AppDarkTheme : AppLightTheme).colors
                  .background,
              },
            ]}
          />
        )}
        {appLock.locked && (
          <TopOverlay>
            <AppLockScreen
              biometricAvailable={appLock.biometricAvailable}
              onUnlockBiometric={appLock.unlockWithBiometric}
              onUnlockPin={appLock.unlockWithPin}
            />
          </TopOverlay>
        )}
        {onboardingDone === false && (
          <OnboardingWizard onComplete={() => setOnboardingDone(true)} />
        )}
        <ActionMenuHost />
        <ReviewSentimentModal visible={showReviewModal} onDismiss={reviewPrompt.dismiss} />
      </ThemeProvider>
    </ThemePreferenceContext.Provider>
  );
}
