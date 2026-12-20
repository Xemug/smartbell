import { addMonths, format, startOfMonth, startOfWeek, subDays, subWeeks } from 'date-fns';
import { es } from 'date-fns/locale';

import type { components } from '../../api/schema';
import { fromIso, toIso } from '../../ui/dates';

type Bucket = components['schemas']['Bucket'];
type Granularity = components['schemas']['MilkGranularity'];

/** The period menu (v4-reports 1.5): rolling periods ending today. */
export const PERIODS = ['week', 'month', 'quarter', 'semester', 'year'] as const;
export type Period = (typeof PERIODS)[number];

/**
 * What each period asks `/milk/summary` for. Week: a bar per day (Lun…Dom). Month: a bar per
 * Monday-start week, this one and the 3 before (Sem 1…Sem 4: the server's weeks start on Monday,
 * so a start mid-week would add a fifth, partial bar). Quarter, semester and year: a bar per calendar
 * month, the quarter's chart stretched to 6 or 12 months (spec: they reuse the monthly chart).
 */
export function periodQuery(
  period: Period,
  today: string,
): { granularity: Granularity; start: string; end: string } {
  const end = fromIso(today);
  switch (period) {
    case 'week':
      return { granularity: 'DAY', start: toIso(subDays(end, 6)), end: today };
    case 'month':
      return {
        granularity: 'WEEK',
        start: toIso(subWeeks(startOfWeek(end, { weekStartsOn: 1 }), 3)),
        end: today,
      };
    case 'quarter':
      return { granularity: 'MONTH', start: monthsBack(end, 3), end: today };
    case 'semester':
      return { granularity: 'MONTH', start: monthsBack(end, 6), end: today };
    case 'year':
      return { granularity: 'MONTH', start: monthsBack(end, 12), end: today };
  }
}

/** The first day of the month `count - 1` months before `end`'s, so `count` months show. */
function monthsBack(end: Date, count: number): string {
  return toIso(startOfMonth(addMonths(end, -(count - 1))));
}

export interface ChartPoint {
  key: string;
  /** The x-axis tick: Lun, Sem 2, Mar. */
  label: string;
  /** The bar: the herd's average litres per logged day of the bucket; null with nothing logged. */
  liters: number | null;
  /** The line: the average of this bucket and its neighbours that have litres. */
  trend: number | null;
  /** The newest bucket, drawn dark (the current day, week or month). */
  current: boolean;
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function bucketLabel(bucket: Bucket, index: number, period: Period): string {
  const start = fromIso(bucket.start);
  if (period === 'week') return capitalise(format(start, 'EEE', { locale: es })).slice(0, 3);
  if (period === 'month') return `Sem ${index + 1}`;
  return capitalise(format(start, 'MMM', { locale: es }))
    .replace('.', '')
    .slice(0, 3);
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** The bars and the trend line for the summary's buckets. */
export function chartPoints(buckets: Bucket[], period: Period): ChartPoint[] {
  const liters = buckets.map((bucket) =>
    bucket.days_logged > 0 && bucket.avg_daily_liters !== null
      ? round1(Number(bucket.avg_daily_liters))
      : null,
  );
  return buckets.map((bucket, index) => {
    const around = liters
      .slice(Math.max(0, index - 1), index + 2)
      .filter((value): value is number => value !== null);
    return {
      key: bucket.start,
      label: bucketLabel(bucket, index, period),
      liters: liters[index] ?? null,
      trend:
        liters[index] === null || around.length === 0
          ? null
          : round1(around.reduce((sum, value) => sum + value, 0) / around.length),
      current: index === buckets.length - 1,
    };
  });
}

/** "14 de diciembre de 2026": the subtitle's dates. */
export const longDate = (iso: string): string =>
  format(fromIso(iso), "d 'de' MMMM 'de' yyyy", { locale: es });
