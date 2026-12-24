import { useTranslation } from 'react-i18next';

import type { components } from '../../../api/schema';
import { cx } from '../../../ui/cx';
import { bandStripes, formatValue } from '../overview/kpis';
import { pinPosition } from './gaugePosition';

type Band = components['schemas']['Band'];

const BANDS: Band[] = ['MALO', 'ACEPTABLE', 'BUENO', 'EXCELENTE'];

interface GaugeProps {
  scale: components['schemas']['ScaleOut'];
  /** In the unit of `scale.edges`; null draws the scale with no pin. */
  value: number | null;
  /** The value as the reader sees it, in whichever unit is on show. */
  shown: string;
  band: Band | null;
  /** The unit on show, and whether it is the toggle's second one. */
  unit: components['schemas']['Unit'];
  alternate: boolean;
}

/** Malo → Excelente, always left to right, with the ranch's number on it (`Stepper_Slider3`). */
export function Gauge({ scale, value, shown, band, unit, alternate }: GaugeProps) {
  const { t } = useTranslation();
  const edges = (alternate && scale.alt_edges) || scale.edges;
  const position = value === null ? null : pinPosition(scale.edges, value);
  const limits = edges.map((edge) => formatValue(edge, unit));
  return (
    <div
      role="img"
      aria-label={t('reports.detail.gauge', {
        value: shown,
        band: band ? t(`reports.bands.${band}`) : t('reports.noData'),
        limits: limits.join(', '),
      })}
      className="px-6 pt-1"
    >
      <div className="relative h-11">
        {position !== null && (
          <span
            style={{ left: `${position}%` }}
            className="absolute bottom-1 flex -translate-x-1/2 flex-col items-center"
          >
            <span className="whitespace-nowrap rounded-full bg-primary-dark px-3 py-1 type-label-md text-button-text">
              {shown}
            </span>
            <span className="-mt-1.5 size-3 rotate-45 bg-primary-dark" />
          </span>
        )}
      </div>
      <div className="relative flex gap-0.5">
        {BANDS.map((each) => (
          <span key={each} className={cx('h-1.5 flex-1', bandStripes[each])} />
        ))}
        {position !== null && (
          <span
            style={{ left: `${position}%` }}
            className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary-dark bg-neutral-1"
          />
        )}
      </div>
      <div className="relative h-6 type-body-sm text-secondary-text">
        {limits.map((limit, n) => (
          <span
            key={n}
            style={{ left: `${(n + 1) * 25}%` }}
            className="absolute top-1 -translate-x-1/2"
          >
            {limit}
          </span>
        ))}
      </div>
      <div className="flex text-center type-body-sm">
        {BANDS.map((each) => (
          <span key={each} className={cx('flex-1', each === band && 'font-bold')}>
            {t(`reports.bands.${each}`)}
          </span>
        ))}
      </div>
    </div>
  );
}
