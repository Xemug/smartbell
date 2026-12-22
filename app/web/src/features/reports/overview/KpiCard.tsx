import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { components } from '../../../api/schema';
import { cx } from '../../../ui/cx';
import {
  iconArrowDown,
  iconArrowUp,
  iconMarkGreen,
  iconMarkLightGreen,
  iconMarkOrange,
  iconMarkRed,
  type Glyph,
} from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { Toggle } from '../../../ui/Toggle';
import type { Kpi } from './api';
import { changeOf, formatNumber, formatValue, KPI_NUMBER } from './kpis';

type Band = components['schemas']['Band'];

const bandIcons: Record<Band, Glyph> = {
  MALO: iconMarkRed,
  ACEPTABLE: iconMarkOrange,
  BUENO: iconMarkLightGreen,
  EXCELENTE: iconMarkGreen,
};

/** "↑ 12% Mejoró", against the period just before. The word says what the colour says. */
export function KpiChange({ kpi }: { kpi: Kpi }) {
  const { t } = useTranslation();
  const change = changeOf(kpi);
  if (change.kind !== 'delta') {
    return (
      <span className="type-body-sm text-secondary-text">{t(`reports.change.${change.kind}`)}</span>
    );
  }
  const { percent, better } = change;
  return (
    <span className="inline-flex items-center gap-1 type-body-sm text-secondary-text">
      <Icon
        icon={percent > 0 ? iconArrowUp : iconArrowDown}
        size={16}
        className={cx(
          'shrink-0',
          better === true && 'text-success',
          better === false && 'text-error',
        )}
      />
      <span>
        {percent > 0 ? '+' : '−'}
        {formatNumber(Math.abs(percent), 1)}%
        {better !== null && ` ${t(better ? 'reports.change.better' : 'reports.change.worse')}`}
      </span>
    </span>
  );
}

interface KpiCardProps {
  kpi: Kpi;
  /** The category's stripe colour. */
  stripe: string;
  category: string;
  className?: string;
}

/** One KPI: its value, how it did against the previous period, and its band when it has one. */
export function KpiCard({ kpi, stripe, category, className }: KpiCardProps) {
  const { t } = useTranslation();
  const [alternate, setAlternate] = useState(false);
  const label = t(`reports.kpis.${kpi.key}`, { context: category });
  const altUnit = kpi.alt_unit;
  const showAlt = alternate && altUnit !== null;
  const unit = showAlt ? altUnit : kpi.unit;
  const value = showAlt ? kpi.alt_value : kpi.value;
  const unitName = t(`reports.units.${unit}`, { defaultValue: '' });
  return (
    <div
      role="group"
      aria-label={label}
      className={cx(
        'flex min-w-0 flex-col gap-1 rounded-moon-i-xs border border-l-8 bg-neutral-1 p-3 text-primary-text',
        stripe,
        className,
      )}
    >
      {/* A long number goes under its label rather than squeeze it. */}
      <div className="flex flex-1 flex-wrap items-center justify-between gap-x-2">
        <span className="min-w-0 flex-1 basis-20 type-body-md">{label}</span>
        <span className="ml-auto flex shrink-0 flex-col items-end">
          <span className={cx('whitespace-nowrap text-primary-dark', KPI_NUMBER)}>
            {formatValue(value, unit)}
            {kpi.key === 'services_performed' && kpi.expected !== null && (
              <span className="!font-normal"> /{formatValue(kpi.expected, 'COUNT')}</span>
            )}
          </span>
          {value !== null && !altUnit && unitName && (
            <span className="type-body-sm text-secondary-text">{unitName}</span>
          )}
        </span>
      </div>
      {altUnit && (
        <div className="flex items-center justify-end gap-2 type-body-sm">
          <span aria-hidden className={cx(alternate && 'text-secondary-text')}>
            {t(`reports.units.${kpi.unit}`)}
          </span>
          <Toggle
            size="2xs"
            value={alternate}
            onChange={setAlternate}
            aria-label={t('reports.unitToggle', { label, unit: t(`reports.units.${altUnit}`) })}
          />
          <span aria-hidden className={cx(!alternate && 'text-secondary-text')}>
            {t(`reports.units.${altUnit}`)}
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        {kpi.value === null ? (
          <span className="type-body-sm text-secondary-text">{t('reports.noData')}</span>
        ) : (
          <KpiChange kpi={kpi} />
        )}
        {kpi.band && (
          <span className="inline-flex items-center gap-1 type-label-sm">
            <Icon icon={bandIcons[kpi.band]} size={16} />
            {t(`reports.bands.${kpi.band}`)}
          </span>
        )}
      </div>
      {kpi.key === 'lactation_distribution' && Boolean(kpi.value) && (
        <Distribution buckets={kpi.distribution} label={t('reports.lactations')} />
      )}
    </div>
  );
}

function Distribution({ buckets, label }: { buckets: Kpi['distribution']; label: string }) {
  const { t } = useTranslation();
  const most = Math.max(1, ...buckets.map((bucket) => bucket.count));
  return (
    <div className="flex flex-col gap-1 pt-1">
      <p className="type-body-sm text-secondary-text">{label}</p>
      <ul aria-label={label} className="flex items-end gap-1">
        {buckets.map((bucket) => (
          <li
            key={bucket.label}
            aria-label={t('reports.lactationBucket', {
              label: bucket.label,
              animals: bucket.count,
            })}
            className="flex min-w-0 flex-1 flex-col items-center type-body-sm"
          >
            <span aria-hidden>{bucket.count || ''}</span>
            <span
              aria-hidden
              className="w-full rounded-t bg-primary"
              style={{ height: `${Math.max(1, Math.round((bucket.count / most) * 32))}px` }}
            />
            <span aria-hidden className="text-secondary-text">
              {bucket.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
