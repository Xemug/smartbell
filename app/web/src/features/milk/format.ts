/** Litres as the screens show them: up to one decimal, es-MX grouping (1,234.5). */
export function formatLiters(value: string | number): string {
  return Number(value).toLocaleString('es-MX', { maximumFractionDigits: 1 });
}
