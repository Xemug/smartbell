import type { components } from '../api/schema';
import type { Plan } from '../features/billing/billing';

/**
 * Every event the app sends to Mixpanel, with its details: docs/analytics/tracking-plan.md, part 3,
 * which says when each one is sent and why. The names are the old app's where it had them, spelled
 * exactly so (two spaces after "Welcome >"): the founder's reports compare both. Never an email, a
 * name, a phone, a ranch's or an animal's name, litres or the price of milk.
 */
export interface Events {
  'Onboarding > Slides start': null;
  'Signup start': { invited: boolean };
  /** Without a method when the page was reloaded before the account opened. */
  'User > Sign Up General': { method?: SignInMethod; invited: boolean };
  'User > Sign Up Google': { invited: boolean };
  'User > Sign Up Apple': { invited: boolean };
  'User > Sign Up Regular': { invited: boolean };
  Login: { method: SignInMethod };
  'Welcome >  Herd size': null;
  'Welcome >  Herd size captured': { herd_size: HerdSize };
  'Ranch questions skipped': null;
  'Insights > Insight 1 loaded': { numbers_look_right: boolean };
  'Insights > Insight 1 finished': null;
  'Create cow onboarding > start': null;
  'Create cow onboarding > end': {
    animal_kind: components['schemas']['AnimalKind'];
    when: 'onboarding' | 'later';
  };
  'Create cow onboarding > skipped': { went_to: 'demo' | 'home' };
  'Demo ranch opened': { from: 'onboarding' | 'settings' };
  'Demo tour finished': null;
  onboarding_paywall_loaded: PayBy;
  'Membership page viewed': PayBy & { opened_from: OpenedFrom };
  'View > Annual Membership': { place: Place; pay_by: PayBy['pay_by'] };
  'View > Monthly Membership': { place: Place; pay_by: PayBy['pay_by'] };
  'Checkout opened': CheckoutTry;
  'Checkout not completed': CheckoutTry & {
    result: 'closed' | 'failed' | 'not_started' | 'unconfirmed';
  };
  'Membership purchased': CheckoutTry & { amount?: number };
  'WhatsApp payment tapped': { place: Place };
  'Schedule call membership onboarding': { place: Place };
  'Milk log saved': {
    log_type: 'herd' | 'cow';
    day: 'today' | 'earlier';
    edited: boolean;
    offline: boolean;
  };
  'Viewed > Milk Logs': null;
  'Viewed > Animal list': null;
  'Viewed > Task list': null;
  'Action > Task creation end': {
    category: components['schemas']['TaskCategory'];
    frequency: components['schemas']['TaskFrequency'];
  };
  'Action > Milk Price update': { edited: boolean };
}

export type SignInMethod = 'google' | 'apple' | 'email';
/** Where the plans are shown. */
export type Place = 'offer' | 'membership';
export type HerdSize = '1-19' | '20-49' | '50-79' | '80-150' | '151+';

export interface PayBy {
  pay_by: 'card' | 'whatsapp';
  /** Only with a card: WhatsApp shows no prices. */
  currency?: string;
}

export interface CheckoutTry {
  plan: Plan;
  place: Place;
  currency?: string;
}

const OPENED_FROM = ['tasks', 'ranches', 'users'] as const;
export type OpenedFrom = (typeof OPENED_FROM)[number] | 'other';

/** Link state that says which locked feature led to the membership. */
export const openedFrom = (from: (typeof OPENED_FROM)[number]) => ({ openedFrom: from });

export function readOpenedFrom(state: unknown): OpenedFrom {
  const from = (state as { openedFrom?: unknown } | null)?.openedFrom;
  return OPENED_FROM.find((each) => each === from) ?? 'other';
}

/** The farmer types an exact number; only its range leaves the app (founder, 2026-12-31). */
export function herdSize(cows: number): HerdSize {
  if (cows < 20) return '1-19';
  if (cows < 50) return '20-49';
  if (cows < 80) return '50-79';
  return cows <= 150 ? '80-150' : '151+';
}
