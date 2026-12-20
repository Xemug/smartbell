import type { Animal } from '../animals/list/api';
import type { MilkDestination } from './api';

/** Where a cow's milk goes when logged here: antibiotics while she is in withdrawal, so the
 * withdrawal rule (domain-model §7.3) holds without a picker; the tank otherwise. */
export function destinationFor(cow: Animal, today: string): MilkDestination {
  return cow.milk_withdrawal_until && cow.milk_withdrawal_until >= today
    ? 'ANTIBIOTICOS'
    : 'TANQUE';
}
