import { useTranslation } from 'react-i18next';

import { cx } from '../../../ui/cx';
import { iconArrowDown, iconArrowUp } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import type { Kpi } from './api';
import { changeOf, formatNumber } from './kpis';

/** "↑ 12% Mejoró", against the period just before. The word says what the colour says. */
export function KpiChange({ kpi }: { kpi: Kpi }) {
  const { t } = useTranslation();
  const change = changeOf(kpi);
  if (change.kind !== 'delta') {
    return (
      <span className="type-body-sm text-secondary-text">{t(`reports.change.${change.kind}`)}</span>
    );
  }
  const { percent, better } = change;
  return (
    <span className="inline-flex items-center gap-1 type-body-sm text-secondary-text">
      <Icon
        icon={percent > 0 ? iconArrowUp : iconArrowDown}
        size={16}
        className={cx(
          'shrink-0',
          better === true && 'text-success',
          better === false && 'text-error',
        )}
      />
      <span>
        {percent > 0 ? '+' : '−'}
        {formatNumber(Math.abs(percent), 1)}%
        {better !== null && ` ${t(better ? 'reports.change.better' : 'reports.change.worse')}`}
      </span>
    </span>
  );
}
