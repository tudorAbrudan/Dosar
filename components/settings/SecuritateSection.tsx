import { BIOMETRIC_NAME } from '@/constants/platformFeatures';
import { iconColors } from '@/theme/iconColors';
import { SectionCard } from './SectionCard';
import { InfoRow } from './InfoRow';

interface SecuritateSectionProps {
  appLockEnabled: boolean;
  medicalAppLockEnabled: boolean;
  scheme: 'light' | 'dark';
  onToggle: (value: boolean) => void;
  onToggleMedicalLock: (value: boolean) => void;
}

const LOCK_HINT = `Dacă ai configurat ${BIOMETRIC_NAME}, poți debloca aplicația și când uiți PIN-ul. PIN-ul nu poate fi recuperat: fără el și fără biometrie rămâne doar reinstalarea, apoi restaurarea unui backup.`;

export function SecuritateSection({
  appLockEnabled,
  medicalAppLockEnabled,
  scheme,
  onToggle,
  onToggleMedicalLock,
}: SecuritateSectionProps) {
  return (
    <SectionCard title="Securitate" scheme={scheme} footer={appLockEnabled ? LOCK_HINT : undefined}>
      <InfoRow
        icon="lock-closed-outline"
        iconBg={iconColors.pink.bg}
        iconColor={iconColors.pink.fg}
        label="Blocare aplicație"
        sub={`${BIOMETRIC_NAME} sau PIN`}
        switchValue={appLockEnabled}
        onSwitchChange={onToggle}
        scheme={scheme}
      />
      <InfoRow
        icon="medkit-outline"
        iconBg={iconColors.pink.bg}
        iconColor={iconColors.pink.fg}
        label="App Lock pentru dosare medicale"
        sub="Cere autentificare la deschiderea unui dosar medical, independent de App Lock-ul global. Timeout 5 minute."
        switchValue={medicalAppLockEnabled}
        onSwitchChange={onToggleMedicalLock}
        scheme={scheme}
      />
    </SectionCard>
  );
}
