import { useTranslation } from 'react-i18next';

import { isRefused } from '../../offline/errors';
import { toDisplay, todayIso } from '../../ui/dates';
import type { Glyph } from '../../ui/icons/glyphs';
import { KpiTile } from '../../ui/KpiTile';
import { useBasicReport } from '../reports/overview/api';
import type { Category } from '../reports/overview/filters';
import { findKpi, formatValue, isMeasured } from '../reports/overview/kpis';
import { MeasureDialog } from '../reports/overview/MeasureDialog';

interface AverageTileProps {
  kpiKey: 'dim' | 'days_open';
  category: Category;
  icon: Glyph;
  tone?: 'primary' | 'error';
  stacked?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** An average as of today, worked out by the report engine: it opens which animal is where. */
export function AverageTile({
  kpiKey,
  category,
  icon,
  tone,
  stacked,
  open,
  onOpenChange,
}: AverageTileProps) {
  const { t } = useTranslation();
  const query = useBasicReport({ category }, todayIso());
  const report = isRefused(query) || query.isPlaceholderData ? undefined : query.data;
  const kpi = report && findKpi(report, kpiKey);
  const measured = kpi && isMeasured(kpi) && kpi.value !== null ? kpi : null;
  const note = report
    ? measured
      ? t('dashboard.averages.asOf', { day: toDisplay(report.period.end) })
      : t('reports.noData')
    : query.fetchStatus === 'paused'
      ? t('reports.notSaved')
      : query.isError
        ? t('reports.errors.load')
        : undefined;
  return (
    <>
      <KpiTile
        label={t(`dashboard.averages.${kpiKey}`)}
        icon={icon}
        tone={tone}
        stacked={stacked}
        value={formatValue(kpi?.value ?? null, 'DAYS')}
        note={note}
        onClick={measured ? () => onOpenChange(true) : undefined}
      />
      {report && measured && (
        <MeasureDialog open={open} onOpenChange={onOpenChange} report={report} kpi={measured} />
      )}
    </>
  );
}
