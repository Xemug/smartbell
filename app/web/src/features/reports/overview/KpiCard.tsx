import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { components } from '../../../api/schema';
import { cx, focusRing } from '../../../ui/cx';
import {
  iconMarkGreen,
  iconMarkLightGreen,
  iconMarkOrange,
  iconMarkRed,
  type Glyph,
} from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';
import { Toggle } from '../../../ui/Toggle';
import { KpiDetailDialog } from '../detail/KpiDetailDialog';
import type { BasicReport, Kpi } from './api';
import { KpiChange } from './KpiChange';
import { formatValue, KPI_NUMBER } from './kpis';

type Band = components['schemas']['Band'];

const bandIcons: Record<Band, Glyph> = {
  MALO: iconMarkRed,
  ACEPTABLE: iconMarkOrange,
  BUENO: iconMarkLightGreen,
  EXCELENTE: iconMarkGreen,
};

interface KpiCardProps {
  kpi: Kpi;
  /** The category's stripe colour. */
  stripe: string;
  report: BasicReport;
}

/** One KPI: its value, how it did against the previous period, and its band when it has one. */
export function KpiCard({ kpi, stripe, report }: KpiCardProps) {
  const { t } = useTranslation();
  const [alternate, setAlternate] = useState(false);
  const [open, setOpen] = useState(false);
  const label = t(`reports.kpis.${kpi.key}`, { context: report.category });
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
        'relative flex min-w-0 flex-col gap-1 rounded-moon-i-xs border border-l-8 bg-neutral-1 p-3 text-primary-text hover:shadow-moon-md',
        stripe,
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
        // Above the button's ::after, or a tap on the switch would open the detail.
        <div className="relative z-10 flex items-center justify-end gap-2 self-end type-body-sm">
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
      {/* Its ::after covers the card, so a tap anywhere on it opens the detail. */}
      <button
        type="button"
        aria-label={`${t('ui.seeMore')}: ${label}`}
        onClick={() => setOpen(true)}
        className={cx(
          'self-start rounded-sm type-label-sm text-primary after:absolute after:inset-0',
          focusRing,
        )}
      >
        {t('ui.seeMore')}
      </button>
      <KpiDetailDialog
        open={open}
        onOpenChange={setOpen}
        report={report}
        kpi={kpi}
        alternate={showAlt}
        onAlternateChange={setAlternate}
      />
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
