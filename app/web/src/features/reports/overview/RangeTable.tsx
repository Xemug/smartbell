import { useTranslation } from 'react-i18next';

import type { components } from '../../../api/schema';
import { cx, focusRing } from '../../../ui/cx';
import type { BasicReport, Kpi } from './api';
import { bandStripes, rangeCounts, type MeasuredKpi } from './kpis';

type Band = components['schemas']['Band'];

/** The colour of each range. Days follow the card's own scale; services, the founder's table. */
const BANDS: Partial<Record<MeasuredKpi, Record<string, Band>>> = {
  days_to_first_service: {
    '<70': 'EXCELENTE',
    '70-75': 'BUENO',
    '75-80': 'BUENO',
    '80-90': 'ACEPTABLE',
    '>90': 'MALO',
  },
  services_per_conception: { '1': 'EXCELENTE', '2': 'BUENO', '3': 'ACEPTABLE', '4': 'ACEPTABLE' },
};

interface RangeTableProps {
  report: BasicReport;
  kpi: Kpi & { key: MeasuredKpi };
  /** The range on show (null: every one). Undefined where a range opens the list instead. */
  selected?: string | null;
  onPick: (range: string | null) => void;
  className?: string;
}

/** How many animals are in each range; the range's number picks it. */
export function RangeTable({ report, kpi, selected, onPick, className }: RangeTableProps) {
  const { t } = useTranslation();
  const { ranges, everyone } = rangeCounts(kpi);
  const bands = BANDS[kpi.key];
  return (
    <table
      aria-label={t('reports.measures.ranges')}
      className={cx('w-full bg-neutral-1 text-center', className)}
    >
      <thead className="bg-primary-text text-button-text">
        <tr>
          <th scope="col" className="h-10 px-2 type-label-md">
            {t('reports.measures.count', { context: report.category })}
          </th>
          <th scope="col" className="h-10 px-2 type-label-md">
            {t(`reports.measures.${kpi.key}.value`)}
          </th>
        </tr>
      </thead>
      <tbody>
        {[...ranges, { label: null, count: everyone }].map(({ label, count }) => {
          const band = bands && label !== null ? (bands[label] ?? 'MALO') : undefined;
          return (
            <tr
              key={label}
              className={cx('h-10 border-b type-body-md', selected === label && 'bg-primary-10')}
            >
              <td className="relative">
                {/* Not a border: a table draws half of it outside, past the header. */}
                {band && (
                  <span
                    aria-hidden
                    className={cx('absolute inset-y-0 left-0 w-2', bandStripes[band])}
                  />
                )}
                {count || '–'}
              </td>
              <td>
                {count > 0 ? (
                  <button
                    type="button"
                    aria-pressed={selected === undefined ? undefined : selected === label}
                    onClick={() => onPick(label)}
                    className={cx(
                      'min-h-9 min-w-16 rounded-sm text-primary underline underline-offset-2',
                      focusRing,
                    )}
                  >
                    {label ?? t('reports.measures.all')}
                  </button>
                ) : (
                  (label ?? t('reports.measures.all'))
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
