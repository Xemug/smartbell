import { isValid } from 'date-fns';
import { useSearchParams } from 'react-router-dom';

import { fromIso } from '../../../ui/dates';
import type { IsoRange } from '../../../ui/DateRangeField';

/** No Toros: every KPI here is about heats, pregnancies and calvings (founder, 2026-12-22). */
export const CATEGORIES = ['VACA', 'VAQUILLA'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface ReportFilters {
  /** Both or neither: without them the report is this month so far. */
  start?: string;
  end?: string;
  category: Category;
}

const SLUGS: Record<Category, string> = { VACA: 'vacas', VAQUILLA: 'vaquillas' };

const isDay = (text: string | null): text is string =>
  text !== null && /^\d{4}-\d{2}-\d{2}$/.test(text) && isValid(fromIso(text));

/** The filters as the address names them; what it doesn't name right falls back to the default. */
export function readFilters(params: URLSearchParams): ReportFilters {
  const start = params.get('inicio');
  const end = params.get('fin');
  const category = CATEGORIES.find((c) => SLUGS[c] === params.get('animales')) ?? 'VACA';
  return isDay(start) && isDay(end) && start <= end ? { start, end, category } : { category };
}

/** Kept in the address, so a reload or the browser's Back shows the same report. */
export function useReportFilters() {
  const [params, setParams] = useSearchParams();
  const change = (values: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [name, value] of Object.entries(values)) {
          if (value === null) next.delete(name);
          else next.set(name, value);
        }
        return next;
      },
      { replace: true },
    );
  return {
    filters: readFilters(params),
    advanced: params.get('vista') === 'avanzados',
    setPeriod: (range: IsoRange | null) =>
      change({ inicio: range?.from ?? null, fin: range?.to ?? null }),
    setCategory: (category: Category) =>
      change({ animales: category === 'VACA' ? null : SLUGS[category] }),
    setAdvanced: (advanced: boolean) => change({ vista: advanced ? 'avanzados' : null }),
  };
}
