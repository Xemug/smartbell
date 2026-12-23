import { useState } from 'react';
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
}

/** An average as of today, whatever period the report below shows: it opens which animal is where,
 * which is a question about now. The report engine works it out. */
export function AverageTile({ kpiKey, category, icon, tone, stacked }: AverageTileProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const query = useBasicReport({ category }, todayIso());
  const report = isRefused(query) ? undefined : query.data;
  const kpi = report && findKpi(report, kpiKey);
  const measured = kpi && isMeasured(kpi) && kpi.value !== null ? kpi : null;
  // The report below may show another period's average, so the tile says its day.
  const note = report
    ? measured
      ? t('dashboard.averages.asOf', { day: toDisplay(report.period.end) })
      : t('reports.noData')
    : query.fetchStatus === 'paused'
      ? t('dashboard.notSaved')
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
        onClick={measured ? () => setOpen(true) : undefined}
      />
      {report && measured && (
        <MeasureDialog open={open} onOpenChange={setOpen} report={report} kpi={measured} />
      )}
    </>
  );
}
