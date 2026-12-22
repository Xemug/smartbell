import { useTranslation } from 'react-i18next';

import { cx } from '../ui/cx';
import { useOnline } from './useOnline';

/** Beside a form's disabled save: why it can't be sent now. What was typed stays in the form. */
export function NeedsSignal({ className }: { className?: string }) {
  const { t } = useTranslation();
  if (useOnline()) return null;
  return (
    <p className={cx('text-secondary-text type-body-sm', className)}>
      {t('offline.needsSignalForm')}
    </p>
  );
}
