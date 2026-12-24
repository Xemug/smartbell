import { useTranslation } from 'react-i18next';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type { components } from '../../../api/schema';
import { toDisplay } from '../../../ui/dates';
import { formatNumber, formatValue } from '../overview/kpis';
import type { TrendPoint } from './trend';

type Unit = components['schemas']['Unit'];

// Recharts' SVG attributes can't read the tokens, so these classes paint what it draws.
const AREAS = {
  expected:
    '[&_.recharts-area-curve]:stroke-primary [&_.recharts-area-dot]:stroke-primary [&_.recharts-area-area]:fill-tertiary',
  done: '[&_.recharts-area-curve]:stroke-success [&_.recharts-area-dot]:stroke-success [&_.recharts-area-area]:fill-success',
  single:
    '[&_.recharts-area-curve]:stroke-warning-orange [&_.recharts-area-dot]:stroke-warning-orange [&_.recharts-area-area]:fill-warning-orange',
};

interface TrendChartProps {
  points: TrendPoint[];
  unit: Unit;
  /** The KPI's name, or its two when it counts something against what was expected. */
  names: { value: string; expected?: string };
}

/** The KPI along the period. A stretch with nothing to measure has no dot; the line crosses it. */
export function TrendChart({ points, unit, names }: TrendChartProps) {
  const { t } = useTranslation();
  const pair = names.expected !== undefined;
  const summary = points
    .map((point) => {
      const value = formatValue(point.value, unit);
      const both = pair ? `${value} / ${formatValue(point.expected, 'COUNT')}` : value;
      return `${point.label}: ${both}`;
    })
    .join('; ');
  const area = { type: 'linear', connectNulls: true, isAnimationActive: false } as const;
  const dot = { r: 3, fillOpacity: 1, strokeWidth: 2 };
  // Days, months and years are read by how they move; the rest mean something from zero.
  const fromZero = unit === 'COUNT' || unit === 'PERCENT' || unit === 'RATIO';
  return (
    <figure
      aria-label={t('reports.detail.chart', {
        name: pair ? `${names.value} / ${names.expected}` : names.value,
        summary,
      })}
      className="flex h-56 w-full flex-col [&_.recharts-area-dot]:fill-neutral-1 [&_.recharts-cartesian-axis-tick-value]:fill-secondary-text [&_.recharts-cartesian-axis-tick-value]:text-[12px] [&_.recharts-cartesian-grid_line]:stroke-neutral-2"
    >
      {pair && (
        <figcaption aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 pb-2 type-label-sm">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-primary" />
            {names.expected}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-success" />
            {names.value}
          </span>
        </figcaption>
      )}
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
              minTickGap={12}
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              allowDecimals={unit !== 'COUNT'}
              domain={fromZero ? [0, 'auto'] : ['auto', 'auto']}
              // Two decimals: a ratio's steps can be 0.25.
              tickFormatter={(value: number) =>
                `${formatNumber(value, 2)}${unit === 'PERCENT' ? '%' : ''}`
              }
            />
            <Tooltip
              labelFormatter={(label: string, [first]) => {
                const point = first?.payload as TrendPoint | undefined;
                if (!point) return label;
                return point.start === point.end
                  ? toDisplay(point.start)
                  : `${toDisplay(point.start)} – ${toDisplay(point.end)}`;
              }}
              formatter={(value: number, name: string) => [formatValue(value, unit), name]}
            />
            {pair && (
              <Area
                {...area}
                dataKey="expected"
                name={names.expected}
                className={AREAS.expected}
                fillOpacity={0.4}
                strokeWidth={2}
                dot={dot}
              />
            )}
            <Area
              {...area}
              dataKey="value"
              name={names.value}
              className={pair ? AREAS.done : AREAS.single}
              fillOpacity={0.25}
              strokeWidth={2}
              dot={dot}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
