/** Litres as the screens show them: up to one decimal, es-MX grouping (1,234.5). */
export function formatLiters(value: string | number): string {
  return Number(value).toLocaleString('es-MX', { maximumFractionDigits: 1 });
}

/** The API's ceilings (schemas/milk.py): Numeric(10, 2) for the herd's day, Numeric(7, 2) per cow. */
export const MAX_HERD_LITERS = 99_999_999;
export const MAX_COW_LITERS = 999;

/** True when a typed amount is past `max`, so the field says so instead of the save failing. */
export const overMax = (value: string, max: number): boolean => Number(value) > max;

/** The API's ceiling for a price per litre: Numeric(8, 2). */
export const MAX_PRICE = 999_999.99;

/** Pesos with cents, as a price per litre needs them ($9.25). */
export const formatPrice = (value: string | number): string =>
  new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    currencyDisplay: 'narrowSymbol',
  }).format(Number(value));
