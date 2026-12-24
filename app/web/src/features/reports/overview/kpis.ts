import type { components } from '../../../api/schema';
import {
  iconDiscCalving,
  iconDiscHeat,
  iconDiscPregnant,
  iconDiscSick,
  type Glyph,
} from '../../../ui/icons/glyphs';
import type { BasicReport, Kpi, KpiKey } from './api';

type Unit = components['schemas']['Unit'];
type Band = components['schemas']['Band'];

export interface KpiGroup {
  id: 'heat' | 'pregnancy' | 'calving' | 'sick';
  icon: Glyph;
  /** The card's caption, and the stripe of its KPIs. */
  tone: string;
  stripe: string;
  /** The pair in the category's own card: done / expected. */
  pair: KpiKey;
  kpis: KpiKey[];
}

/** W 1091:41926's rows: each category's pair, then its KPIs. */
export const GROUPS: KpiGroup[] = [
  {
    id: 'heat',
    icon: iconDiscHeat,
    tone: 'bg-heat text-button-text',
    stripe: 'border-l-heat',
    pair: 'heats',
    kpis: ['heat_detection_efficiency', 'heats_45_60_dim'],
  },
  {
    id: 'pregnancy',
    icon: iconDiscPregnant,
    tone: 'bg-primary text-button-text',
    stripe: 'border-l-primary',
    pair: 'pregnancy_checks',
    kpis: ['services_performed', 'first_service_conception_rate', 'services_per_conception'],
  },
  {
    id: 'calving',
    icon: iconDiscCalving,
    tone: 'bg-primary-dark text-button-text',
    stripe: 'border-l-primary-dark',
    pair: 'calvings',
    kpis: ['calving_interval', 'age_at_first_calving', 'days_to_first_service'],
  },
  {
    id: 'sick',
    icon: iconDiscSick,
    // Figma's white on this green is under AA.
    tone: 'bg-alternate text-primary-text',
    stripe: 'border-l-alternate',
    pair: 'sick',
    kpis: ['culled_total', 'culled_repro'],
  },
];

/** The herd on the period's last day. DEL is not here: it has its own card on top, for today. */
export const HERD_KPIS: KpiKey[] = ['days_open', 'animals_in_system', 'lactation_distribution'];

/** The averages that open the list of the animals behind them. */
export type MeasuredKpi =
  | 'dim'
  | 'days_open'
  | 'services_per_conception'
  | 'days_to_first_service'
  | 'lactation_distribution';
export const isMeasured = (kpi: Kpi): kpi is Kpi & { key: MeasuredKpi } =>
  [
    'dim',
    'days_open',
    'services_per_conception',
    'days_to_first_service',
    'lactation_distribution',
  ].includes(kpi.key);

/** The animals in each range, and in all of them: a cow with two services counts once. */
export function rangeCounts(kpi: Kpi) {
  const animals = (measures: { animal_id: string }[]) =>
    new Set(measures.map((measure) => measure.animal_id)).size;
  return {
    ranges: kpi.distribution.map(({ label, measures }) => ({ label, count: animals(measures) })),
    everyone: animals(kpi.distribution.flatMap((bucket) => bucket.measures)),
  };
}

export const bandStripes: Record<Band, string> = {
  EXCELENTE: 'bg-success',
  BUENO: 'bg-alternate',
  ACEPTABLE: 'bg-warning',
  MALO: 'bg-error',
};

/** The report's numbers. Not `ramp-kpi`: its 48 px on web doesn't fit four cards a row. */
export const KPI_NUMBER = 'type-headline-lg';

export const findKpi = (report: BasicReport, key: KpiKey): Kpi | undefined =>
  report.kpis.find((kpi) => kpi.key === key);

// The engine's own precision (and the PDF's): rounded further, 74.6 % would read "75%" beside the
// band below 75.
const DECIMALS: Record<Unit, number> = {
  COUNT: 0,
  PERCENT: 1,
  DAYS: 1,
  MONTHS: 1,
  YEARS: 1,
  RATIO: 1,
};

export const formatNumber = (value: number, decimals: number): string =>
  value.toLocaleString('es-MX', { maximumFractionDigits: decimals });

export function formatValue(value: number | null, unit: Unit): string {
  if (value === null) return '–';
  return `${formatNumber(value, DECIMALS[unit])}${unit === 'PERCENT' ? '%' : ''}`;
}

/** Counters read "004", as every Smartbell counter does. */
export const padCount = (value: number | null | undefined): string =>
  value == null ? '–' : String(value).padStart(3, '0');

export type Change =
  | { kind: 'none' }
  | { kind: 'same' }
  /** The previous period was zero, so there is no percentage to give. */
  | { kind: 'fromZero' }
  | { kind: 'delta'; percent: number; better: boolean | null };

/** The change against the previous period. `better` is null for a KPI with no good direction. */
export function changeOf(kpi: Kpi): Change {
  if (kpi.value === null || kpi.previous === null) return { kind: 'none' };
  if (kpi.value === kpi.previous) return { kind: 'same' };
  if (kpi.delta_pct === null) return { kind: 'fromZero' };
  // Too small a change to round to 0.1 %.
  if (kpi.delta_pct === 0) return { kind: 'same' };
  const better = kpi.better === null ? null : kpi.delta_pct > 0 === (kpi.better === 'HIGHER');
  return { kind: 'delta', percent: kpi.delta_pct, better };
}
