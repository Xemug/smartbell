import { useTranslation } from 'react-i18next';

import { isRefused } from '../../offline/errors';
import { ApiError } from '../animals/list/api';
import { useMilkSummary } from '../milk/api';
import { formatLiters } from '../milk/format';

/** The latest day's litres per cow, all three destinations, or why there is no number. */
export function useMilkPerCow(today: string): {
  value: string;
  label: string;
  known: boolean;
} {
  const { t } = useTranslation();
  const summary = useMilkSummary('week', today);
  const latest = isRefused(summary) ? undefined : summary.data?.latest;
  const denied =
    summary.error instanceof ApiError &&
    ['http_403', 'permission_denied', 'not_a_member'].includes(summary.error.code);
  // Only a loaded summary with no log says "Sin registro"; a failure must not read as no milk.
  const label = latest
    ? t('reports.milkUnit')
    : summary.isPending
      ? summary.fetchStatus === 'paused'
        ? t('dashboard.notSaved')
        : ''
      : summary.isError
        ? t(denied ? 'profile.production.noAccess' : 'milk.errors.load')
        : t('milk.herd.kpiNone');
  const liters = latest?.liters_per_cow;
  return { value: liters != null ? formatLiters(liters) : '–', label, known: latest != null };
}
