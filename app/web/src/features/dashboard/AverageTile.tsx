import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isRefused } from '../../offline/errors';
import { todayIso } from '../../ui/dates';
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
 * which is a question about now. The report engine works it out, so the two never disagree. */
export function AverageTile({ kpiKey, category, icon, tone, stacked }: AverageTileProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const query = useBasicReport({ category }, todayIso());
  const report = isRefused(query) || query.isPlaceholderData ? undefined : query.data;
  const kpi = report && findKpi(report, kpiKey);
  const measured = kpi && isMeasured(kpi) && kpi.value !== null ? kpi : null;
  return (
    <>
      <KpiTile
        label={t(`dashboard.averages.${kpiKey}`)}
        icon={icon}
        tone={tone}
        stacked={stacked}
        value={formatValue(kpi?.value ?? null, 'DAYS')}
        onClick={measured ? () => setOpen(true) : undefined}
      />
      {report && measured && (
        <MeasureDialog open={open} onOpenChange={setOpen} report={report} kpi={measured} />
      )}
    </>
  );
}
