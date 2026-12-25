import { FEATURES } from '@/constants/platformFeatures';
import { primary } from '@/theme/colors';
import { iconColors } from '@/theme/iconColors';
import { InfoRow } from './InfoRow';
import { SectionCard } from './SectionCard';

interface SharingBetaSectionProps {
  scheme: 'light' | 'dark';
  onOpenSharing: () => void;
}

export function SharingBetaSection({ scheme, onOpenSharing }: SharingBetaSectionProps) {
  return (
    <SectionCard title="Partajare" scheme={scheme}>
      <InfoRow
        icon="people-outline"
        iconBg={iconColors.primary.bg}
        iconColor={primary}
        label="Partajare entități"
        sub={
          FEATURES.icloudSharing
            ? 'Live prin iCloud sau ca fișier, pe orice telefon'
            : 'Trimite o entitate ca fișier, pe orice telefon'
        }
        onPress={onOpenSharing}
        scheme={scheme}
      />
    </SectionCard>
  );
}
