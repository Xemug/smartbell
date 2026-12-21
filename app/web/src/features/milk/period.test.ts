import { describe, expect, it } from 'vitest';

import type { Bucket } from './api';
import { chartPoints, longDate, periodQuery } from './period';

function bucket(
  start: string,
  avg: string | null,
  days = avg === null ? 0 : 1,
  split: Bucket['avg_daily_by_destination'] = avg === null ? {} : { TANQUE: avg },
): Bucket {
  return {
    start,
    end: start,
    total_liters: avg ?? '0',
    days_logged: days,
    avg_daily_liters: avg,
    avg_liters_per_cow: null,
    by_destination: {},
    avg_lactating_cows: null,
    lactating_fallback_days: 0,
    herd_by_destination: split,
    avg_daily_by_destination: split,
  };
}

describe('periodQuery', () => {
  const today = '2026-12-20'; // a Sunday

  it('asks for a bar per day over the last week', () => {
    expect(periodQuery('week', today)).toEqual({
      granularity: 'DAY',
      start: '2026-12-14',
      end: today,
    });
  });

  it('asks for weekly bars from the Monday three weeks before this one, any day of the week', () => {
    // Wednesday: four whole Monday-start weeks, not 28 days that the server would widen to five.
    expect(periodQuery('month', '2026-12-23').start).toBe('2026-11-30');
    expect(periodQuery('month', '2026-12-21').start).toBe('2026-11-30'); // Monday
  });

  it('asks for weekly bars over the last four weeks', () => {
    expect(periodQuery('month', today)).toEqual({
      granularity: 'WEEK',
      start: '2026-11-23',
      end: today,
    });
  });

  it('asks for monthly bars over three, six and twelve calendar months', () => {
    expect(periodQuery('quarter', today)).toEqual({
      granularity: 'MONTH',
      start: '2026-10-01',
      end: today,
    });
    expect(periodQuery('semester', today).start).toBe('2026-07-01');
    expect(periodQuery('year', today)).toEqual({
      granularity: 'MONTH',
      start: '2026-01-01',
      end: today,
    });
  });
});

describe('chartPoints', () => {
  it('labels days, weeks and months in Spanish', () => {
    const days = [bucket('2026-12-14', '10'), bucket('2026-12-20', '12')];
    expect(chartPoints(days, 'week').map((p) => p.label)).toEqual(['Lun', 'Dom']);
    expect(chartPoints(days, 'month').map((p) => p.label)).toEqual(['Sem 1', 'Sem 2']);
    const months = [
      bucket('2026-03-01', '1'),
      bucket('2026-04-01', '1'),
      bucket('2026-05-01', '1'),
    ];
    expect(chartPoints(months, 'quarter').map((p) => p.label)).toEqual(['Mar', 'Abr', 'May']);
  });

  it('gives each destination its line, with gaps where nothing was logged', () => {
    const points = chartPoints(
      [
        bucket('2026-12-14', '10', 1, { TANQUE: '10', BECERRAS: '2.04', ANTIBIOTICOS: '0' }),
        bucket('2026-12-15', null),
        bucket('2026-12-16', '30.06', 2, { TANQUE: '30.06', BECERRAS: '1' }),
      ],
      'week',
    );
    expect(points.map((p) => [p.TANQUE, p.BECERRAS, p.ANTIBIOTICOS])).toEqual([
      [10, 2, 0],
      [null, null, null],
      [30.1, 1, null],
    ]);
  });
});

it('writes the subtitle dates in long Spanish form', () => {
  expect(longDate('2026-12-14')).toBe('14 de diciembre de 2026');
});
