import { useTranslation } from 'react-i18next';
import { Pie, PieChart } from 'recharts';

import { cx, focusRing } from '../../ui/cx';
import { padCount } from '../reports/overview/kpis';
import type { Dashboard } from './api';
import type { BoardView } from './boardView';

const SLICES = ['pregnant', 'served', 'open'] as const;
// Spelled out: Tailwind drops a class it can't find whole in the source.
const COLOURS = {
  pregnant: 'herd-pregnant',
  served: 'herd-served',
  open: 'herd-open',
  sick: 'herd-sick',
} as const;
const SIZE = 168;

/**
 * "Distribución del hato" (W 1091:41524), web only. The three slices are the whole category, so
 * they add up to the centre. A sick animal is already in one of them: Enfermas is only a line.
 */
export function HerdDonut({
  board,
  onOpen,
}: {
  board: Dashboard | undefined;
  onOpen: (view: BoardView) => void;
}) {
  const { t } = useTranslation();
  const split = board?.distribution;
  const legend = (key: keyof typeof COLOURS, count: number | undefined) => (
    <li key={key}>
      <button
        type="button"
        disabled={!board}
        onClick={() => onOpen(key)}
        className={cx(
          'flex flex-col rounded-moon-i-xs p-2 text-left enabled:hover:bg-secondary-background',
          focusRing,
        )}
      >
        <span className="text-primary ramp-kpi">{padCount(count)}</span>{' '}
        <span className="flex items-center gap-2 type-body-md">
          <span aria-hidden className={cx('herd-swatch h-3 w-3 rounded-full', COLOURS[key])} />
          {t(`dashboard.herd.${key}`)}
        </span>
      </button>
    </li>
  );
  return (
    <section
      aria-labelledby="dashboard-herd"
      data-tour="herd"
      className="flex flex-1 flex-col overflow-hidden rounded-moon-i-sm bg-neutral-1 text-primary-text shadow-moon-sm"
    >
      <h2
        id="dashboard-herd"
        className="bg-primary px-3 py-2 text-center text-button-text type-label-md"
      >
        {t('dashboard.herd.title')}
      </h2>
      <div className="flex flex-1 items-center justify-evenly gap-4 p-4">
        <div className="flex flex-col items-center gap-1">
          <div className="relative" style={{ width: SIZE, height: SIZE }}>
            {/* The legend beside it says every number the drawing shows. */}
            <div aria-hidden>
              <PieChart width={SIZE} height={SIZE} className="herd-donut">
                <Pie
                  data={SLICES.map((key) => ({
                    key,
                    value: split?.[key] ?? 0,
                    className: COLOURS[key],
                  }))}
                  dataKey="value"
                  innerRadius="72%"
                  outerRadius="100%"
                  startAngle={90}
                  endAngle={-270}
                  isAnimationActive={false}
                />
              </PieChart>
            </div>
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-primary-dark ramp-kpi">
              {split?.total ?? '–'}
            </span>
          </div>
          <button
            type="button"
            disabled={!board}
            onClick={() => onOpen('all')}
            aria-label={`${t('ui.seeMore')}: ${t('dashboard.herd.title')}`}
            className={cx('rounded-sm text-primary type-label-sm', focusRing)}
          >
            {t('ui.seeMore')}
          </button>
        </div>
        <ul className="grid grid-cols-2 gap-x-8 gap-y-2">
          {SLICES.map((key) => legend(key, split?.[key]))}
          {legend('sick', board?.sick)}
        </ul>
      </div>
    </section>
  );
}
