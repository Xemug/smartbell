import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { todayIso } from '../../ui/dates';
import { iconDiscDim } from '../../ui/icons/glyphs';
import { KpiTile } from '../../ui/KpiTile';
import { ApiError } from '../animals/list/api';
import { useMilkSummary } from '../milk/api';
import { formatLiters } from '../milk/format';
import { MILK_PATH } from '../milk/paths';
import { ReportOverview } from './overview/ReportOverview';

/** Reportes: the milk production KPI, then the herd's report. */
export function ReportsPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
      <h1 className="ramp-page-title text-primary">{t('reports.title')}</h1>
      <MilkKpi />
      <ReportOverview />
    </div>
  );
}

/** Opens the milk section (founder, 2026-12-20: milk is its own section, reached from this KPI). */
function MilkKpi() {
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
    <KpiTile
      label={t('reports.milk')}
      icon={iconDiscDim}
      tone="info"
      onClick={() => navigate(MILK_PATH)}
      className="lg:max-w-md"
      rows={[
        {
          value: latest?.liters_per_cow != null ? formatLiters(latest.liters_per_cow) : '–',
          label,
        },
      ]}
    />
  );
}
