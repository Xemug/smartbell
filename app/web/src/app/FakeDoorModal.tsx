import { useTranslation } from 'react-i18next';

import { Modal } from '../ui/Modal';
import { cx, focusRing } from '../ui/cx';
import { iconMessage } from '../ui/icons/glyphs';
import { Icon } from '../ui/icons/Icon';
import { useSupportLinks } from './support';

interface FakeDoorModalProps {
  /** The name of what was tapped, for the WhatsApp message; null keeps the modal closed. */
  feature: string | null;
  onClose: () => void;
}

export function FakeDoorModal({ feature, onClose }: FakeDoorModalProps) {
  const { t } = useTranslation();
  const links = useSupportLinks();
  return (
    <Modal
      open={feature !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('fakeDoor.title')}
      description={t('fakeDoor.body')}
    >
      {/* Dark text: white on the kit's green, as drawn, fails contrast. */}
      <a
        href={feature ? links.feature(feature) : undefined}
        target="_blank"
        rel="noopener noreferrer"
        className={cx(
          'flex h-control-lg items-center justify-center gap-2 rounded-moon-i-xs bg-alternate px-5 text-primary-text type-label-lg',
          focusRing,
        )}
      >
        <Icon icon={iconMessage} size={24} />
        {t('fakeDoor.cta')}
      </a>
    </Modal>
  );
}
