import { useTranslation } from 'react-i18next';
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import type { ChartPoint } from './period';

/**
 * The production history (v4-reports 1.4): a bar per bucket, the newest one dark, under a smoothed
 * teal trend line with an area fill. Colours come from the tokens through the `milk-chart` CSS
 * rules, since SVG attributes can't read CSS variables.
 */
export function ProductionChart({ points }: { points: ChartPoint[] }) {
  const { t } = useTranslation();
  const summary = points
    .map((point) => `${point.label} ${point.liters ?? '–'} ${t('milk.history.axis')}`)
    .join(', ');
  return (
    <figure
      className="milk-chart h-64 w-full lg:h-80"
      aria-label={t('milk.history.chartLabel', { summary })}
    >
      {/* The y-axis unit, above the ticks (spec: labelled "lts"). */}
      <span aria-hidden className="block type-label-sm text-secondary-text">
        {t('milk.history.axis')}
      </span>
      <ResponsiveContainer width="100%" height="90%">
        <ComposedChart data={points} margin={{ top: 16, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid vertical={false} strokeDasharray="4 4" className="milk-chart-grid" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} interval={0} />
          <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
          <Tooltip
            cursor={false}
            formatter={(value: number, name: string) => [
              `${value} ${t('milk.history.axis')}`,
              name,
            ]}
          />
          {/* Behind the bars: the trend's fill. The line itself is drawn over them below. */}
          <Area
            type="monotone"
            dataKey="trend"
            className="milk-chart-trend"
            stroke="none"
            connectNulls
            isAnimationActive={false}
            legendType="none"
            tooltipType="none"
          />
          <Bar dataKey="liters" name={t('milk.history.bars')} radius={[4, 4, 0, 0]} maxBarSize={32}>
            {points.map((point) => (
              <Cell
                key={point.key}
                className={point.current ? 'milk-chart-bar-current' : 'milk-chart-bar'}
              />
            ))}
          </Bar>
          <Line
            type="monotone"
            dataKey="trend"
            name={t('milk.history.trend')}
            className="milk-chart-trend"
            strokeWidth={2}
            connectNulls
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </figure>
  );
}
