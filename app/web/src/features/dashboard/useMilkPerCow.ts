import { useTranslation } from 'react-i18next';

import { ApiError } from '../animals/list/api';
import { useMilkSummary } from '../milk/api';
import { formatLiters } from '../milk/format';

/** The latest day's litres per cow, all three destinations, or why there is no number. */
export function useMilkPerCow(today: string): { value: string; label: string } {
  const { t } = useTranslation();
  const summary = useMilkSummary('week', today);
  const latest = summary.data?.latest;
  const denied = summary.error instanceof ApiError && summary.error.code === 'http_403';
  // Only a loaded summary with no log says "Sin registro"; a failure must not read as no milk.
  const label = latest
    ? t('reports.milkUnit')
    : summary.isPending
      ? ''
      : summary.isError
        ? t(denied ? 'profile.production.noAccess' : 'milk.errors.load')
        : t('milk.herd.kpiNone');
  const liters = latest?.liters_per_cow;
  return { value: liters != null ? formatLiters(liters) : '–', label };
}
