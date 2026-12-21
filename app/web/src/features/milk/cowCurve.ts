import { addDays, differenceInCalendarDays, format, subDays } from 'date-fns';

import { fromIso, toIso } from '../../ui/dates';
import { DESTINATIONS, type CowLog, type MilkDestination } from './api';
import type { ChartPoint } from './period';

/** The cow chart's periods: her current lactation, a week per point (her milking curve), or the
 * last 30 days, a day per point. */
export type CowPeriod = 'lactation' | 'month';

/** The days to ask for: since her last calving (at most the API's ten years), or the last 30. */
export function cowRange(
  period: CowPeriod,
  today: string,
  calving: string | null,
): { start: string; end: string } {
  const end = fromIso(today);
  if (period === 'lactation' && calving && calving <= today) {
    const earliest = toIso(subDays(end, 3659));
    return { start: calving > earliest ? calving : earliest, end: today };
  }
  return { start: toIso(subDays(end, 29)), end: today };
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Her chart: each destination's litres per logged day, by lactation week (Sem 1 is the calving's
 * week) or by day. Every week or day of the range has a point, empty ones null, so gaps show.
 */
export function cowCurve(
  logs: CowLog[],
  period: CowPeriod,
  start: string,
  end: string,
): ChartPoint[] {
  const first = fromIso(start);
  const slot = (date: string) => {
    const days = differenceInCalendarDays(fromIso(date), first);
    return period === 'lactation' ? Math.floor(days / 7) : days;
  };
  const count = slot(end) + 1;
  const sums = Array.from({ length: count }, () => ({
    days: new Set<string>(),
    liters: { TANQUE: 0, BECERRAS: 0, ANTIBIOTICOS: 0 } as Record<MilkDestination, number>,
  }));
  for (const log of logs) {
    const bucket = sums[slot(log.date)];
    if (!bucket) continue;
    bucket.days.add(log.date);
    bucket.liters[log.destination] += Number(log.liters);
  }
  return sums.map((bucket, index) => {
    const value = (destination: MilkDestination) =>
      bucket.days.size ? round1(bucket.liters[destination] / bucket.days.size) : null;
    return {
      key: String(index),
      label: period === 'lactation' ? `Sem ${index + 1}` : format(addDays(first, index), 'd/M'),
      TANQUE: value('TANQUE'),
      BECERRAS: value('BECERRAS'),
      ANTIBIOTICOS: value('ANTIBIOTICOS'),
    };
  });
}

/**
 * The cow's whole day after one change, since a POST replaces her day: her other destinations
 * as they are, and `destination` set to `liters` (left out when null, which deletes it).
 */
export function dayEntries(
  animalId: string,
  day: CowLog[],
  destination: MilkDestination,
  liters: string | null,
): { animal_id: string; destination: MilkDestination; liters: string }[] {
  const entries = day
    .filter((log) => log.destination !== destination)
    .map((log) => ({ animal_id: animalId, destination: log.destination, liters: log.liters }));
  if (liters !== null) entries.push({ animal_id: animalId, destination, liters });
  return entries.sort(
    (a, b) => DESTINATIONS.indexOf(a.destination) - DESTINATIONS.indexOf(b.destination),
  );
}
