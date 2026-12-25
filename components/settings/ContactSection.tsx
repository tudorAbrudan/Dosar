import { InfoRow } from './InfoRow';
import { SectionCard } from './SectionCard';
import { STORE_NAME } from '@/constants/platformFeatures';
import { openStoreReview } from '@/services/updateCheck';
import { iconColors } from '@/theme/iconColors';

interface ContactSectionProps {
  contactEmail: string;
  supportUrl: string;
  scheme: 'light' | 'dark';
  onContact: () => void;
  onOpenSupport: () => void;
}

export function ContactSection({
  contactEmail,
  supportUrl,
  scheme,
  onContact,
  onOpenSupport,
}: ContactSectionProps) {
  return (
    <SectionCard title="Contact și suport" scheme={scheme}>
      <InfoRow
        icon="mail-outline"
        iconBg={iconColors.indigo.bg}
        iconColor={iconColors.indigo.fg}
        label="Contactează suport aplicație"
        sub={contactEmail}
        onPress={onContact}
        scheme={scheme}
      />
      <InfoRow
        icon="globe-outline"
        iconBg={iconColors.teal.bg}
        iconColor={iconColors.teal.fg}
        label="Site web și suport"
        sub={supportUrl}
        onPress={onOpenSupport}
        scheme={scheme}
      />
      <InfoRow
        icon="star-outline"
        iconBg={iconColors.amber.bg}
        iconColor={iconColors.amber.fg}
        label="Evaluează aplicația"
        sub={`Ne ajuți cu o recenzie pe ${STORE_NAME}`}
        onPress={() => void openStoreReview()}
        scheme={scheme}
      />
    </SectionCard>
  );
}
