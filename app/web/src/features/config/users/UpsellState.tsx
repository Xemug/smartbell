import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { openedFrom } from '../../../analytics/events';
import { buttonClass } from '../../../ui/buttonStyles';
import { cx } from '../../../ui/cx';
import { EmptyState } from '../../../ui/EmptyState';
import { MEMBERSHIP_PATH } from '../../onboarding/paths';

/** Shown instead of inviting when the ranch has no Pro. "Ver planes" opens the membership. */
export function UpsellState({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const cta = (
    <Link
      to={MEMBERSHIP_PATH}
      state={openedFrom('users')}
      className={cx(buttonClass('fill'), 'h-control-md gap-2 px-4 type-label-md')}
    >
      {t('users.upsell.cta')}
    </Link>
  );
  if (compact)
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-moon-i-sm bg-info-10 p-4"
      >
        <span className="flex flex-col gap-1">
          <span className="text-primary-text type-label-lg">{t('users.upsell.title')}</span>
          <span className="text-secondary-text type-body-md">{t('users.upsell.body')}</span>
        </span>
        {cta}
      </div>
    );
  return (
    <EmptyState
      illustration="cow-sitted"
      title={t('users.upsell.title')}
      description={t('users.upsell.body')}
      action={cta}
    />
  );
}
