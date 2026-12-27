import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useGoogleDriveAccount } from '@/hooks/useGoogleDriveAccount';
import AppLockPinModal from '@/components/AppLockPinModal';
import { OnboardingHeader } from '@/components/onboarding/OnboardingHeader';
import { OnboardingFooter } from '@/components/onboarding/OnboardingFooter';
import { AiStep } from '@/components/onboarding/AiStep';
import { AppearanceStep } from '@/components/onboarding/AppearanceStep';
import { BackupStep } from '@/components/onboarding/BackupStep';
import {
  CloudBackupStep,
  autoBackupOnContinue,
  type CloudCheckStatus,
} from '@/components/onboarding/CloudBackupStep';
import { CloudPasswordModal } from '@/components/CloudPasswordModal';
import { DocsStep } from '@/components/onboarding/DocsStep';
import { EntitiesStep } from '@/components/onboarding/EntitiesStep';
import { MedicalAiStep } from '@/components/onboarding/MedicalAiStep';
import { NotificationsStep } from '@/components/onboarding/NotificationsStep';
import { SecurityStep } from '@/components/onboarding/SecurityStep';
import { SummaryStep } from '@/components/onboarding/SummaryStep';
import { VehicleMgmtStep } from '@/components/onboarding/VehicleMgmtStep';
import { WelcomeStep } from '@/components/onboarding/WelcomeStep';
import { ALL_ENTITY_TYPES, DEFAULT_VISIBLE_DOC_TYPES, ENTITY_DOCUMENT_TYPES } from '@/types';
import type { EntityType, DocumentType } from '@/types';
import { CLOUD_NAME, FEATURES } from '@/constants/platformFeatures';
import * as settings from '@/services/settings';
import * as aiProvider from '@/services/aiProvider';
import type { AiProviderType } from '@/services/aiProvider';
import { AI_CONSENT_KEY } from '@/services/aiProvider';
import {
  getNotificationPermission,
  requestNotificationPermission,
  scheduleExpirationReminders,
} from '@/services/notifications';
import * as cloudStorage from '@/services/cloudStorage';
import * as cloudSync from '@/services/cloudSync';
import type { RestoreProgress } from '@/services/cloudSync';
import { describeIncompleteRestore } from '@/services/cloud/restoreMessage';
import { CloudRestoreProgress } from '@/components/CloudRestoreProgress';
import { useThemePreference } from '@/hooks/useThemeScheme';

const WELCOME = 0;
const APPEARANCE = 1;
const SECURITY = 2;
const ENTITIES = 3;
const VEHICLE_MGMT = 4;
const DOCS = 5;
const NOTIFICATIONS = 6;
const BACKUP = 7;
const CLOUD_BACKUP = 8;
const AI_STEP = 9;
const MEDICAL = 10;
const SUMMARY = 11;

interface Props {
  onComplete: () => void;
}

function stepTitle(step: number): string {
  switch (step) {
    case WELCOME:
      return 'Bun venit';
    case APPEARANCE:
      return 'Aspect';
    case SECURITY:
      return 'Securitate';
    case ENTITIES:
      return 'Ce vei gestiona?';
    case VEHICLE_MGMT:
      return 'Gestiune auto';
    case DOCS:
      return 'Ce documente te interesează?';
    case NOTIFICATIONS:
      return 'Notificări expirări';
    case BACKUP:
      return 'Backup';
    case CLOUD_BACKUP:
      return 'Backup automat';
    case AI_STEP:
      return 'Asistent AI';
    case MEDICAL:
      return 'Dosar medical';
    case SUMMARY:
      return 'Rezumat';
    default:
      return '';
  }
}

function stepSubtitle(step: number): string {
  switch (step) {
    case WELCOME:
      return 'Iată ce trebuie să știi înainte să începi.';
    case APPEARANCE:
      return 'Alege cum arată aplicația. Poți schimba oricând din Setări.';
    case SECURITY:
      return 'Câteva recomandări pentru datele tale sensibile.';
    case ENTITIES:
      return 'Alege tipurile de entități pe care le vei folosi. Poți schimba oricând din Setări.';
    case VEHICLE_MGMT:
      return 'Talon, RCA, ITP, alimentări, statistici de consum — într-un singur loc.';
    case DOCS:
      return 'Am preselectat documentele aferente entităților alese. Aici alegi doar lista globală — când adaugi un document direct pe o entitate, toate tipurile relevante apar oricum.';
    case NOTIFICATIONS:
      return 'Primești remindere locale pe telefon — fără server, fără cont online.';
    case BACKUP:
      return 'Exportul periodic (fișier ZIP) îți protejează datele la schimbare de telefon sau reinstalare.';
    case CLOUD_BACKUP:
      return FEATURES.googleDrive
        ? 'Salvare automată în Google Drive-ul tău. Datele rămân la tine, în contul tău Google.'
        : 'Salvare automată în iCloud-ul tău. Datele rămân la tine — Apple le păstrează în contul tău.';
    case AI_STEP:
      return 'Complet opțional. Datele tale rămân pe dispozitiv — AI-ul e activat doar când îl folosești.';
    case MEDICAL:
      return 'Vrei să folosești Dosar și pentru documente medicale (opțional)?';
    case SUMMARY:
      return 'Verifică setările. Poți modifica totul din Setări oricând.';
    default:
      return '';
  }
}

export default function OnboardingWizard({ onComplete }: Props) {
  const scheme = (useColorScheme() ?? 'light') as 'light' | 'dark';
  const C = Colors[scheme];
  const insets = useSafeAreaInsets();
  const google = useGoogleDriveAccount();
  const unmountedRef = useRef(false);

  const { preference: themePref, setPreference: setThemePref } = useThemePreference();

  const [step, setStep] = useState(WELCOME);
  const [selectedEntities, setSelectedEntities] = useState<EntityType[]>([...ALL_ENTITY_TYPES]);
  const [selectedDocTypes, setSelectedDocTypes] = useState<DocumentType[]>([
    ...DEFAULT_VISIBLE_DOC_TYPES,
  ]);
  const [pushEnabled, setPushEnabled] = useState(true);
  const [notifDays, setNotifDays] = useState(7);
  const [notifPermStatus, setNotifPermStatus] = useState<'undetermined' | 'granted' | 'denied'>(
    'undetermined'
  );
  const [lockEnabled, setLockEnabled] = useState(false);
  const [pinModalVisible, setPinModalVisible] = useState(false);
  const [aiProviderChoice, setAiProviderChoice] = useState<AiProviderType>('builtin');
  const [aiExternalUrl, setAiExternalUrl] = useState<string>(aiProvider.OWN_KEY_DEFAULTS.url);
  const [aiExternalApiKey, setAiExternalApiKey] = useState('');
  const [aiExternalModel, setAiExternalModel] = useState<string>(aiProvider.OWN_KEY_DEFAULTS.model);
  const [aiConsentChecked, setAiConsentChecked] = useState(false);

  const [cloudCheck, setCloudCheck] = useState<CloudCheckStatus>({ status: 'checking' });
  const [cloudOptIn, setCloudOptIn] = useState(true);
  const [cloudRestoring, setCloudRestoring] = useState(false);
  const [cloudRestoreProgress, setCloudRestoreProgress] = useState<RestoreProgress | null>(null);
  // Backup criptat: parola se cere înainte de restaurare. Cheia verificată așteaptă
  // aici până dispare modalul de parolă, apoi pornește restaurarea (alt <Modal>).
  const [cloudPasswordVisible, setCloudPasswordVisible] = useState(false);
  const restoreKeyAfterPasswordRef = useRef<Uint8Array | null>(null);

  // Lista de pași activi (VEHICLE_MGMT apare doar dacă utilizatorul a ales vehicul).
  const activeSteps: number[] = [
    WELCOME,
    APPEARANCE,
    SECURITY,
    ENTITIES,
    ...(selectedEntities.includes('vehicle') ? [VEHICLE_MGMT] : []),
    DOCS,
    NOTIFICATIONS,
    BACKUP,
    CLOUD_BACKUP,
    AI_STEP,
    MEDICAL,
    SUMMARY,
  ];
  const currentIdx = Math.max(0, activeSteps.indexOf(step));
  const totalActive = activeSteps.length;

  useEffect(() => {
    settings.getPushEnabled().then(setPushEnabled);
    settings.getNotificationDays().then(d => {
      setNotifDays(d === 7 || d === 14 || d === 30 ? d : 7);
    });
    settings.getAppLockEnabled().then(setLockEnabled);
    void checkCloud();
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  async function checkCloud() {
    const show = (next: CloudCheckStatus) => {
      if (!unmountedRef.current) setCloudCheck(next);
    };
    try {
      if (!(await cloudStorage.isAvailable())) {
        show({ status: FEATURES.googleDrive ? 'signedOut' : 'unavailable' });
        return;
      }
      // Pe Drive „nu pot citi” nu înseamnă „nu există”: contul rămâne de verificat din nou.
      const meta = FEATURES.googleDrive
        ? await cloudSync.readCloudMetaForRestore()
        : await cloudSync.readCloudMeta();
      show({
        status: 'available',
        meta: meta
          ? {
              count: meta.documentCount,
              date: new Date(meta.uploadedAt).toLocaleDateString('ro-RO'),
              encrypted: meta.encrypted,
            }
          : null,
      });
    } catch {
      show({ status: FEATURES.googleDrive ? 'signedOut' : 'unavailable' });
    }
  }

  async function handleConnectGoogle() {
    try {
      if (!(await google.connect())) return;
      setCloudCheck({ status: 'checking' });
      await checkCloud();
    } catch (e) {
      Alert.alert('Google Drive', e instanceof Error ? e.message : 'Eroare necunoscută');
    }
  }

  // Citită la intrarea pe pas și la revenirea în aplicație: întrebarea sistemului apare peste
  // onboarding, iar răspunsul (sau pornirea din Setările telefonului) vine după montare.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const read = () => void getNotificationPermission().then(setNotifPermStatus);
    read();
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') read();
    });
    return () => sub.remove();
  }, [step]);

  function toggleEntity(entityType: EntityType) {
    setSelectedEntities(prev => {
      const isSelected = prev.includes(entityType);
      if (isSelected && prev.length <= 1) return prev;
      return isSelected ? prev.filter(e => e !== entityType) : [...prev, entityType];
    });
  }

  function toggleDocType(docType: DocumentType) {
    setSelectedDocTypes(prev => {
      const isSelected = prev.includes(docType);
      if (isSelected && prev.length <= 1) return prev;
      return isSelected ? prev.filter(d => d !== docType) : [...prev, docType];
    });
  }

  async function handlePushSwitchToggle(value: boolean) {
    if (!value) {
      setPushEnabled(false);
      return;
    }
    if (notifPermStatus === 'granted') {
      setPushEnabled(true);
      return;
    }
    if (notifPermStatus === 'denied') {
      Alert.alert(
        'Notificări blocate',
        'Ai refuzat anterior permisiunea. Activează notificările din Setări sistem.',
        [
          { text: 'Nu acum', style: 'cancel' },
          { text: 'Deschide Setări', onPress: () => Linking.openSettings() },
        ]
      );
      return;
    }
    const granted = await requestNotificationPermission();
    if (granted) {
      setNotifPermStatus('granted');
      setPushEnabled(true);
    } else {
      setNotifPermStatus('denied');
    }
  }

  async function goNextFromNotifications() {
    await settings.setPushEnabled(pushEnabled);
    await settings.setNotificationDays(notifDays);
    await scheduleExpirationReminders();
    gotoNextActive();
  }

  async function goNextFromCloudBackup() {
    const enable = autoBackupOnContinue(cloudCheck, cloudOptIn);
    if (enable !== null) await settings.setCloudBackupEnabled(enable);
    gotoNextActive();
  }

  function confirmStartFresh() {
    if (cloudCheck.status !== 'available' || !cloudCheck.meta) return;
    const { count, date } = cloudCheck.meta;
    Alert.alert(
      'Începi de la zero?',
      `Backup-ul automat pornește cu datele de pe acest telefon și înlocuiește backup-ul din ${CLOUD_NAME} din ${date} (${count} ${count === 1 ? 'document' : 'documente'}). Dacă vrei datele din el, alege „Restaurează".`,
      [
        { text: 'Anulează', style: 'cancel' },
        {
          text: 'Încep de la zero',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              await settings.setCloudBackupEnabled(true);
              gotoNextActive();
            })();
          },
        },
      ]
    );
  }

  function requestCloudRestore() {
    if (cloudCheck.status !== 'available' || !cloudCheck.meta) return;
    if (cloudCheck.meta.encrypted) {
      setCloudPasswordVisible(true);
      return;
    }
    void handleCloudRestore();
  }

  async function handleCloudPasswordSubmit(password: string) {
    // Verificată cu parametrii din meta-ul iCloud — pe un telefon nou nu există setup local.
    restoreKeyAfterPasswordRef.current = await cloudSync.unlockCloudBackupKey(password);
    setCloudPasswordVisible(false);
  }

  function handleCloudPasswordCancel() {
    restoreKeyAfterPasswordRef.current = null;
    setCloudPasswordVisible(false);
  }

  function handleCloudPasswordDismissed() {
    const key = restoreKeyAfterPasswordRef.current;
    restoreKeyAfterPasswordRef.current = null;
    if (key) void handleCloudRestore(key);
  }

  async function handleCloudRestore(key?: Uint8Array) {
    if (cloudCheck.status !== 'available' || !cloudCheck.meta) return;
    setCloudRestoring(true);
    setCloudRestoreProgress({
      phase: 'manifest',
      current: 0,
      total: 0,
      bytesDone: 0,
      bytesTotal: 0,
    });
    try {
      const result = await cloudSync.restoreFromCloud(p => setCloudRestoreProgress(p), key);
      // Abia după o restaurare reușită: pornit înainte, un restore eșuat lăsa backup-ul
      // activ, iar starea goală de pe telefon înlocuia backup-ul la ieșirea din aplicație.
      await settings.setCloudBackupEnabled(true);
      setCloudRestoring(false);
      setCloudRestoreProgress(null);
      gotoNextActive();
      const incomplete = describeIncompleteRestore(result);
      if (incomplete) Alert.alert('Restaurare incompletă', incomplete);
    } catch (e) {
      setCloudRestoring(false);
      setCloudRestoreProgress(null);
      Alert.alert('Eroare la restaurare', e instanceof Error ? e.message : 'Eroare necunoscută');
    }
  }

  async function handleComplete() {
    await settings.setVisibleEntityTypes(selectedEntities);
    await settings.setVisibleDocTypes(selectedDocTypes);
    await settings.setPushEnabled(pushEnabled);
    await settings.setNotificationDays(notifDays);
    await scheduleExpirationReminders();

    const isRemote = aiProviderChoice === 'builtin' || aiProviderChoice === 'external';
    // Local: fără transmitere externă, acord implicit; none: fără AI
    const consentValue =
      (isRemote && aiConsentChecked) || aiProviderChoice === 'local' ? 'true' : 'false';
    await AsyncStorage.setItem(AI_CONSENT_KEY, consentValue);
    const ownModelReadsImages =
      aiProviderChoice === 'external' &&
      aiProvider.isOwnKeyDefaultModel(aiExternalUrl, aiExternalModel);
    await aiProvider.saveAiConfig({
      type: aiProviderChoice,
      url:
        aiProviderChoice === 'external'
          ? aiExternalUrl
          : (aiProvider.PROVIDER_DEFAULTS[aiProviderChoice]?.url ?? ''),
      model:
        aiProviderChoice === 'external'
          ? aiExternalModel
          : (aiProvider.PROVIDER_DEFAULTS[aiProviderChoice]?.model ?? ''),
      // Onboarding nu cere provider OCR separat — userul îl poate configura din
      // Setări → AI după onboarding. Toate goale = fallback la provider-ul de chat
      // pentru cereri vision.
      visionUrl: '',
      visionModel: '',
      // Pentru alt model decât cel precompletat nu știm dacă citește poze; se verifică
      // ulterior cu „Testează”, în Setări → Asistent AI.
      chatModelSupportsVision: ownModelReadsImages,
    });
    if (aiProviderChoice === 'external') {
      await aiProvider.saveAiApiKey(aiExternalApiKey);
      // Persist snapshot „Cheie proprie" ca să reziste comutărilor ulterioare
      // de provider din Setări. Vezi services/aiProvider.ts pentru context.
      await aiProvider.saveExternalChatSnapshot({
        url: aiExternalUrl,
        model: aiExternalModel,
        visionUrl: '',
        visionModel: '',
        chatModelSupportsVision: ownModelReadsImages,
      });
    }
    await settings.setOnboardingDone();
    onComplete();
  }

  const canProceedFromAiStep = (): boolean => {
    if (step !== AI_STEP) return true;
    const isRemote = aiProviderChoice === 'builtin' || aiProviderChoice === 'external';
    if (isRemote && !aiConsentChecked) return false;
    if (
      aiProviderChoice === 'external' &&
      (!aiExternalUrl.trim() || !aiExternalApiKey.trim() || !aiExternalModel.trim())
    )
      return false;
    return true;
  };

  function gotoNextActive() {
    const idx = activeSteps.indexOf(step);
    if (idx < 0 || idx >= activeSteps.length - 1) return;
    setStep(activeSteps[idx + 1]);
  }

  function handleFooterPrimary() {
    if (step === SUMMARY) {
      void handleComplete();
      return;
    }
    if (step === ENTITIES) {
      // Pre-selectează tipuri documente pe baza entităților alese,
      // apoi sare la pasul următor activ (VEHICLE_MGMT dacă e ales vehicul, altfel DOCS).
      const entityDocs = new Set<DocumentType>();
      selectedEntities.forEach(entity => {
        ENTITY_DOCUMENT_TYPES[entity].forEach(doc => entityDocs.add(doc));
      });
      const preselected = DEFAULT_VISIBLE_DOC_TYPES.filter(doc => entityDocs.has(doc));
      setSelectedDocTypes(preselected.length > 0 ? preselected : [...DEFAULT_VISIBLE_DOC_TYPES]);
      gotoNextActive();
      return;
    }
    if (step === NOTIFICATIONS) {
      void goNextFromNotifications();
      return;
    }
    if (step === CLOUD_BACKUP) {
      void goNextFromCloudBackup();
      return;
    }
    gotoNextActive();
  }

  function handleBack() {
    const idx = activeSteps.indexOf(step);
    if (idx > 0) setStep(activeSteps[idx - 1]);
  }

  const isNextDisabled =
    !canProceedFromAiStep() ||
    (step === CLOUD_BACKUP && (cloudCheck.status === 'checking' || cloudRestoring));

  return (
    <View style={[styles.overlay, { backgroundColor: C.background }]}>
      <OnboardingHeader
        scheme={scheme}
        paddingTop={insets.top}
        currentIdx={currentIdx}
        totalActive={totalActive}
        title={stepTitle(step)}
        subtitle={stepSubtitle(step)}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {step === WELCOME && <WelcomeStep scheme={scheme} />}

        {step === APPEARANCE && (
          <AppearanceStep scheme={scheme} value={themePref} onChange={setThemePref} />
        )}

        {step === SECURITY && (
          <SecurityStep scheme={scheme} onActivatePin={() => setPinModalVisible(true)} />
        )}

        {step === ENTITIES && (
          <EntitiesStep
            scheme={scheme}
            selectedEntities={selectedEntities}
            onToggle={toggleEntity}
          />
        )}

        {step === VEHICLE_MGMT && <VehicleMgmtStep scheme={scheme} />}

        {step === DOCS && (
          <DocsStep scheme={scheme} selectedDocTypes={selectedDocTypes} onToggle={toggleDocType} />
        )}

        {step === NOTIFICATIONS && (
          <NotificationsStep
            scheme={scheme}
            pushEnabled={pushEnabled}
            notifDays={notifDays}
            notifPermStatus={notifPermStatus}
            onTogglePush={handlePushSwitchToggle}
            onChangeDays={setNotifDays}
          />
        )}

        {step === BACKUP && <BackupStep scheme={scheme} />}

        {step === CLOUD_BACKUP && (
          <CloudBackupStep
            scheme={scheme}
            cloudCheck={cloudCheck}
            cloudOptIn={cloudOptIn}
            cloudRestoring={cloudRestoring}
            onChangeOptIn={setCloudOptIn}
            onRestore={requestCloudRestore}
            connecting={google.busy}
            onConnectGoogle={() => void handleConnectGoogle()}
            onStartFresh={confirmStartFresh}
          />
        )}

        {step === AI_STEP && (
          <AiStep
            scheme={scheme}
            aiProviderChoice={aiProviderChoice}
            aiExternalUrl={aiExternalUrl}
            aiExternalApiKey={aiExternalApiKey}
            aiExternalModel={aiExternalModel}
            aiConsentChecked={aiConsentChecked}
            onChangeProvider={value => {
              setAiProviderChoice(value);
              setAiConsentChecked(false);
            }}
            onChangeUrl={setAiExternalUrl}
            onChangeApiKey={setAiExternalApiKey}
            onChangeModel={setAiExternalModel}
            onToggleConsent={() => setAiConsentChecked(v => !v)}
          />
        )}

        {step === MEDICAL && <MedicalAiStep onNext={gotoNextActive} />}

        {step === SUMMARY && (
          <SummaryStep
            scheme={scheme}
            themePref={themePref}
            selectedEntities={selectedEntities}
            selectedDocTypes={selectedDocTypes}
            pushEnabled={pushEnabled}
            notifDays={notifDays}
            lockEnabled={lockEnabled}
            aiProviderChoice={aiProviderChoice}
          />
        )}
      </ScrollView>

      <OnboardingFooter
        scheme={scheme}
        paddingBottom={insets.bottom}
        showBack={step > WELCOME}
        showSkip={step < SUMMARY && step !== AI_STEP}
        isLastStep={step === SUMMARY}
        isSingleButton={step === WELCOME}
        nextDisabled={isNextDisabled}
        skipDisabled={cloudRestoring}
        onBack={handleBack}
        onNext={handleFooterPrimary}
        onSkip={() => void handleComplete()}
      />

      <AppLockPinModal
        visible={pinModalVisible}
        onDismiss={() => setPinModalVisible(false)}
        showSuccessAlert={false}
        onPinSaved={() => setLockEnabled(true)}
      />

      <CloudPasswordModal
        visible={cloudPasswordVisible}
        mode="unlock"
        onSubmit={handleCloudPasswordSubmit}
        onCancel={handleCloudPasswordCancel}
        onDismissed={handleCloudPasswordDismissed}
      />

      <Modal
        visible={cloudRestoring}
        transparent
        animationType="fade"
        // Restaurarea nu se poate întrerupe cu „Înapoi”.
        onRequestClose={() => undefined}
      >
        <View style={styles.cloudRestoreOverlay}>
          <CloudRestoreProgress progress={cloudRestoreProgress} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 1000,
  },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 24 },
  cloudRestoreOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
});
