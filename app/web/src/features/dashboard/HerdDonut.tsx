import { useTranslation } from 'react-i18next';
import { Link, type To } from 'react-router-dom';
import { Pie, PieChart } from 'recharts';

import { cx, focusRing } from '../../ui/cx';
import { listPath, type ListKind } from '../animals/list/listState';
import { padCount } from '../reports/overview/kpis';
import type { Dashboard } from './api';

const SLICES = [
  { key: 'pregnant', category: 'repro', variable: 'PRENADAS' },
  { key: 'served', category: 'repro', variable: 'SERVIDA' },
  { key: 'open', category: 'repro', variable: 'ABIERTAS' },
] as const;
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
export function HerdDonut({ board, list }: { board: Dashboard | undefined; list: ListKind }) {
  const { t } = useTranslation();
  const split = board?.distribution;
  const legend = (key: keyof typeof COLOURS, count: number | undefined, to: To) => (
    <li key={key}>
      <Link
        to={to}
        className={cx(
          'flex flex-col rounded-moon-i-xs p-2 hover:bg-secondary-background',
          focusRing,
        )}
      >
        <span className="text-primary ramp-kpi">{padCount(count)}</span>{' '}
        <span className="flex items-center gap-2 type-body-md">
          <span aria-hidden className={cx('herd-swatch h-3 w-3 rounded-full', COLOURS[key])} />
          {t(`dashboard.herd.${key}`)}
        </span>
      </Link>
    </li>
  );
  return (
    <section
      aria-labelledby="dashboard-herd"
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
                  data={SLICES.map(({ key }) => ({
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
          <Link
            to={listPath(list)}
            aria-label={`${t('ui.seeMore')}: ${t('dashboard.herd.title')}`}
            className={cx('rounded-sm text-primary type-label-sm', focusRing)}
          >
            {t('ui.seeMore')}
          </Link>
        </div>
        <ul className="grid grid-cols-2 gap-x-8 gap-y-2">
          {SLICES.map(({ key, category, variable }) =>
            legend(key, split?.[key], listPath(list, category, variable)),
          )}
          {legend('sick', board?.sick, listPath(list, 'salud', 'ENFERMA'))}
        </ul>
      </div>
    </section>
  );
}
