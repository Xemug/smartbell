import { useTranslation } from 'react-i18next';

import { useRefusedWrites } from '../../offline/refused';
import { usePendingWrites } from '../../offline/usePendingWrites';
import { Banner } from '../../ui/Banner';

/** What a sign-out nobody chose left on the device. The phone may be shared, so it doesn't say
 * whose the records are. */
export function HeldRecordsNotice({ className }: { className?: string }) {
  const { t } = useTranslation();
  const count = usePendingWrites().length + useRefusedWrites().length;
  if (!count) return null;
  return (
    <Banner tone="info" className={className}>
      {t('auth.login.unsent', { count })}
    </Banner>
  );
}
