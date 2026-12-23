import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

import { toDisplay, todayIso } from '../../ui/dates';
import { isRefused } from '../../offline/errors';
import { iconDiscDim, iconDiscPregnant } from '../../ui/icons/glyphs';
import { KpiTile } from '../../ui/KpiTile';
import { ApiError } from '../animals/list/api';
import { useMilkSummary } from '../milk/api';
import { formatLiters } from '../milk/format';
import { MILK_PATH } from '../milk/paths';
import { useBasicReport } from './overview/api';
import { findKpi, formatValue, isMeasured } from './overview/kpis';
import { MeasureDialog } from './overview/MeasureDialog';
import { ReportOverview } from './overview/ReportOverview';

/** Reportes: the milk production and DEL KPIs, then the herd's report. */
export function ReportsPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
      <h1 className="ramp-page-title text-primary">{t('reports.title')}</h1>
      <div className="grid gap-3 lg:grid-cols-2">
        <MilkKpi />
        <DimKpi />
      </div>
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
      seeMore
      rows={[
        {
          value: latest?.liters_per_cow != null ? formatLiters(latest.liters_per_cow) : '–',
          label,
        },
      ]}
    />
  );
}

/** The cows' average days in milk today, whatever the report below shows: it opens which cow is
 * where on her curve, which is a question about now. */
function DimKpi() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const query = useBasicReport({ category: 'VACA' }, todayIso());
  const report = isRefused(query) || query.isPlaceholderData ? undefined : query.data;
  const kpi = report && findKpi(report, 'dim');
  const measured = kpi && isMeasured(kpi) && kpi.value !== null ? kpi : null;
  const label = report
    ? measured
      ? t('reports.dimUnit', { day: toDisplay(report.period.end) })
      : t('reports.noData')
    : query.fetchStatus === 'paused'
      ? t('reports.notSaved')
      : query.isError
        ? t('reports.errors.load')
        : '';
  return (
    <>
      <KpiTile
        label={t('animals.columns.dim')}
        icon={iconDiscPregnant}
        onClick={measured ? () => setOpen(true) : undefined}
        seeMore
        rows={[{ value: formatValue(kpi?.value ?? null, 'DAYS'), label }]}
      />
      {report && measured && (
        <MeasureDialog open={open} onOpenChange={setOpen} report={report} kpi={measured} />
      )}
    </>
  );
}
