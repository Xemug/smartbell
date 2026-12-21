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

type Destination = components['schemas']['MilkDestination'];

/** A point of the production chart: a value per destination (the chart's three lines). */
export interface ChartPoint {
  key: string;
  /** The x-axis tick: Lun, Sem 2, Mar. */
  label: string;
  /** Average litres per logged day of the bucket; null with nothing logged. */
  TANQUE: number | null;
  BECERRAS: number | null;
  ANTIBIOTICOS: number | null;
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

function perDay(byDestination: Partial<Record<Destination, string>>, destination: Destination) {
  const value = byDestination[destination];
  return value == null ? null : round1(Number(value));
}

/** The herd's three lines for the summary's buckets: each destination's average per logged day. */
export function chartPoints(buckets: Bucket[], period: Period): ChartPoint[] {
  return buckets.map((bucket, index) => {
    const average = bucket.days_logged > 0 ? bucket.avg_daily_by_destination : {};
    return {
      key: bucket.start,
      label: bucketLabel(bucket, index, period),
      TANQUE: perDay(average, 'TANQUE'),
      BECERRAS: perDay(average, 'BECERRAS'),
      ANTIBIOTICOS: perDay(average, 'ANTIBIOTICOS'),
    };
  });
}

/** "14 de diciembre de 2026": the subtitle's dates. */
export const longDate = (iso: string): string =>
  format(fromIso(iso), "d 'de' MMMM 'de' yyyy", { locale: es });
