import { useTranslation } from 'react-i18next';

import { useRefusedWrites } from '../../offline/refused';
import { usePendingWrites } from '../../offline/usePendingWrites';
import { Banner } from '../../ui/Banner';
import { cx } from '../../ui/cx';

/** What a sign-out nobody chose left on the device. The phone may be shared, so it doesn't say
 * whose the records are. */
export function HeldRecordsNotice({ className }: { className?: string }) {
  const { t } = useTranslation();
  const count = usePendingWrites().length + useRefusedWrites().length;
  if (!count) return null;
  return (
    // The Banner's tint is see-through: on the welcome screen's blue its dark text can't be read.
    <div className={cx('rounded-moon-i-xs bg-neutral-1', className)}>
      <Banner tone="info">{t('auth.login.unsent', { count })}</Banner>
    </div>
  );
}
