import type { Events } from '../../analytics/events';
import { track } from '../../analytics/mixpanel';
import { todayIso } from '../../ui/dates';

/** Counts milk saved, as the form lets go of it: sent, or kept to send later (`offline`). Never the
 * litres. */
export function countMilkLog(
  log_type: Events['Milk log saved']['log_type'],
  { date, edited, offline }: { date?: string; edited: boolean; offline: boolean },
) {
  const day = !date || date === todayIso() ? 'today' : 'earlier';
  track('Milk log saved', { log_type, day, edited, offline });
}
