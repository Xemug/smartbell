import { useTranslation } from 'react-i18next';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { DESTINATIONS, type MilkDestination } from './api';
import type { ChartPoint } from './period';

const LINE_CLASS: Record<MilkDestination, string> = {
  TANQUE: 'milk-line-tanque',
  BECERRAS: 'milk-line-becerras',
  ANTIBIOTICOS: 'milk-line-antibioticos',
};

/**
 * Milk by destination over time, as the shipped app draws it: a line each for the tank (milk for
 * sale), the vaquillas and the antibiotics milk. Colours come from the tokens through the
 * `milk-chart` CSS rules, since SVG attributes can't read CSS variables. The herd's history and a
 * cow's milking curve both use it.
 */
export function ProductionChart({ points }: { points: ChartPoint[] }) {
  const { t } = useTranslation();
  const unit = t('milk.history.axis');
  const name = (destination: MilkDestination) => t(`milk.destination.${destination}`);
  const summary = points
    .map(
      (point) =>
        `${point.label}: ${DESTINATIONS.map(
          (destination) => `${name(destination)} ${point[destination] ?? '–'}`,
        ).join(', ')}`,
    )
    .join('; ');
  return (
    <figure
      className="milk-chart flex h-72 w-full flex-col lg:h-80"
      aria-label={t('milk.history.chartLabel', { summary })}
    >
      <figcaption aria-hidden className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {DESTINATIONS.map((destination) => (
          <span key={destination} className="flex items-center gap-1.5 type-label-sm">
            <span className={`milk-swatch ${LINE_CLASS[destination]} h-2.5 w-2.5 rounded-full`} />
            {name(destination)}
          </span>
        ))}
      </figcaption>
      {/* The y-axis unit, above the ticks (spec: labelled "lts"). */}
      <span aria-hidden className="mt-2 block type-label-sm text-secondary-text">
        {unit}
      </span>
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -8 }}>
            <CartesianGrid vertical={false} strokeDasharray="4 4" className="milk-chart-grid" />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
              minTickGap={8}
            />
            <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
            <Tooltip formatter={(value: number, series: string) => [`${value} ${unit}`, series]} />
            {DESTINATIONS.map((destination) => (
              <Line
                key={destination}
                type="monotone"
                dataKey={destination}
                name={name(destination)}
                className={LINE_CLASS[destination]}
                strokeWidth={2}
                dot={{ r: 3 }}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
