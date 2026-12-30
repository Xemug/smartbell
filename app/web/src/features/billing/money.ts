import type { PlanPrice, Prices } from './billing';

/** "$99 MXN", "$4.99 USD": both currencies write "$", so the code always follows. */
export function formatPrice({ amount, currency }: PlanPrice, language: string): string {
  const number = new Intl.NumberFormat(language, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return `${number} ${currency}`;
}

/** What a year costs less than twelve months; null when it isn't less, or can't be compared. */
export function yearlySaving({ monthly, yearly }: Prices): PlanPrice | null {
  if (monthly.currency !== yearly.currency) return null;
  const amount = Math.round((monthly.amount * 12 - yearly.amount) * 100) / 100;
  return amount > 0 ? { amount, currency: yearly.currency } : null;
}
