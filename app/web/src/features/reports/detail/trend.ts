import type { components } from '../../../api/schema';
import { fromIso } from '../../../ui/dates';
import type { KpiKey } from '../overview/api';
import type { BasicSeries } from './api';

export interface TrendPoint {
  label: string;
  start: string;
  end: string;
  value: number | null;
  expected: number | null;
}

function pointLabel(iso: string, step: components['schemas']['Step'], language: string): string {
  const byMonth = step === 'MONTH' || step === 'QUARTER';
  return fromIso(iso).toLocaleDateString(
    language,
    byMonth ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' },
  );
}

/** One KPI's points, in the unit on show. */
export function trendPoints(
  series: BasicSeries,
  key: KpiKey,
  alternate: boolean,
  language: string,
): TrendPoint[] {
  const values = series.kpis.find((kpi) => kpi.key === key)?.values ?? [];
  return series.points.map(({ start, end }, n) => {
    const point = values[n];
    return {
      label: pointLabel(start, series.step, language),
      start,
      end,
      value: (alternate ? point?.alt_value : point?.value) ?? null,
      expected: point?.expected ?? null,
    };
  });
}
