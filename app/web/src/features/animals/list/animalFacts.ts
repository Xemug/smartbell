import { differenceInCalendarDays, differenceInMonths, parseISO } from 'date-fns';

import type { Animal } from './api';

/** Days since calving while she milks (the API's projection counts the same way). */
export function daysInMilk(animal: Animal, today: Date): number | null {
  if (animal.lactation_state !== 'LACTANDO' || !animal.last_calving_date) return null;
  return differenceInCalendarDays(today, parseISO(animal.last_calving_date));
}

export function ageInMonths(animal: Animal, today: Date): number {
  return differenceInMonths(today, parseISO(animal.birth_date));
}

/** Whether to flag her "Sin SINIIGA": the API's `lacks_siniiga`. A bull kept only as semen isn't on
 * the ranch, so he needs none. */
export const lacksSiniiga = (
  animal: Pick<Animal, 'status' | 'siniiga' | 'bull_availability'>,
): boolean => animal.status === 'ACTIVE' && !animal.siniiga && animal.bull_availability !== 'SEMEN';
