import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { todayIso } from '../../ui/dates';
import { iconDiscDim } from '../../ui/icons/glyphs';
import { KpiTile } from '../../ui/KpiTile';
import { ApiError } from '../animals/list/api';
import { useMilkSummary } from '../milk/api';
import { formatLiters } from '../milk/format';
import { MILK_PATH } from '../milk/paths';

/**
 * Reportes, until `dashboard` builds its KPI board here: the milk production KPI, which opens the
 * milk section (founder, 2026-12-20: milk is its own section, reached from this KPI).
 */
export function ReportsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const summary = useMilkSummary('week', todayIso());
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
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <h1 className="ramp-page-title text-primary">{t('reports.title')}</h1>
      <KpiTile
        label={t('reports.milk')}
        icon={iconDiscDim}
        tone="info"
        onClick={() => navigate(MILK_PATH)}
        rows={[
          {
            value: latest?.liters_per_cow != null ? formatLiters(latest.liters_per_cow) : '–',
            label,
          },
        ]}
      />
    </div>
  );
}
