import { useTranslation } from 'react-i18next';

import { Banner } from '../ui/Banner';

/** In place of a spinner that would never end: there is no signal and this was never saved here. */
export function NotOnDevice({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Banner tone="info" className={className}>
      {t('offline.notOnDevice')}
    </Banner>
  );
}
