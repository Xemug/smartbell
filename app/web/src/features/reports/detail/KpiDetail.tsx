import { useTranslation } from 'react-i18next';

import { DataAsOf } from '../../../offline/DataAsOf';
import { isRefused } from '../../../offline/errors';
import { Button } from '../../../ui/Button';
import { Card } from '../../../ui/Card';
import { ProgressBar } from '../../../ui/ProgressBar';
import { Spinner } from '../../../ui/Spinner';
import { Toggle } from '../../../ui/Toggle';
import type { BasicReport, Kpi, KpiKey } from '../overview/api';
import { KpiChange } from '../overview/KpiChange';
import { changeOf, formatNumber, formatValue, KPI_NUMBER } from '../overview/kpis';
import { useBasicSeries } from './api';
import { Gauge } from './Gauge';
import { shortLastPoint, trendPoints } from './trend';
import { TrendChart } from './TrendChart';

/** The KPIs that count one thing against another: the chart draws both. */
const PAIRS: KpiKey[] = ['heats', 'pregnancy_checks', 'services_performed', 'calvings', 'sick'];

interface KpiDetailProps {
  report: BasicReport;
  kpi: Kpi;
  /** The toggle's second unit, shared with the card. */
  alternate?: boolean;
  onAlternateChange?: (alternate: boolean) => void;
}

/** A KPI explained: how it moved, where it stands from Malo to Excelente, and what to do. */
export function KpiDetail({ report, kpi, alternate = false, onAlternateChange }: KpiDetailProps) {
  const { t } = useTranslation();
  const unit = alternate && kpi.alt_unit ? kpi.alt_unit : kpi.unit;
  const value = alternate ? kpi.alt_value : kpi.value;
  const unitName = t(`reports.units.${unit}`, { defaultValue: '' });
  const pair = PAIRS.includes(kpi.key);
  const label = t(`reports.kpis.${kpi.key}`, { context: report.category });
  const names = pair
    ? {
        value: t(`reports.detail.pairs.${kpi.key}.done`),
        expected: t(`reports.detail.pairs.${kpi.key}.expected`),
      }
    : { value: label };
  return (
    <div className="flex min-w-0 flex-col gap-4 lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {!pair && (
            <span className="text-primary-dark">
              <span className={KPI_NUMBER}>{formatValue(value, unit)}</span>
              {value !== null && unitName && <span className="type-body-md"> {unitName}</span>}
            </span>
          )}
          {kpi.alt_unit && onAlternateChange && (
            <span className="flex items-center gap-2 type-body-sm">
              <span aria-hidden>{t(`reports.units.${kpi.unit}`)}</span>
              <Toggle
                size="xs"
                value={alternate}
                onChange={onAlternateChange}
                aria-label={t('reports.unitToggle', {
                  label,
                  unit: t(`reports.units.${kpi.alt_unit}`),
                })}
              />
              <span aria-hidden>{t(`reports.units.${kpi.alt_unit}`)}</span>
            </span>
          )}
          <span className="flex flex-wrap items-center gap-x-2">
            <span className="type-body-sm">{t('reports.detail.change')}</span>
            {kpi.value === null ? (
              <span className="type-body-sm text-secondary-text">{t('reports.noData')}</span>
            ) : (
              <KpiChange kpi={kpi} />
            )}
          </span>
        </div>
        <Trend report={report} kpi={kpi} unit={unit} alternate={alternate} names={names} />
        {kpi.scale && (
          <Gauge
            scale={kpi.scale}
            value={kpi.value}
            shown={formatValue(value, unit)}
            band={kpi.band}
            unit={unit}
            alternate={alternate}
          />
        )}
        {pair && names.expected && <PairBar kpi={kpi} done={names.value} of={names.expected} />}
      </div>
      <Coaching kpi={kpi} />
    </div>
  );
}

function Trend({
  report,
  kpi,
  unit,
  alternate,
  names,
}: {
  report: BasicReport;
  kpi: Kpi;
  unit: Kpi['unit'];
  alternate: boolean;
  names: { value: string; expected?: string };
}) {
  const { t, i18n } = useTranslation();
  const query = useBasicSeries(report);
  const series = isRefused(query) ? undefined : query.data;
  const box = 'flex h-56 flex-col items-center justify-center gap-3 rounded-moon-i-sm border p-4';
  if (series) {
    const points = trendPoints(series, kpi.key, alternate, i18n.language);
    // Zeros are an answer and get their line; only a KPI never measured in the period has none.
    if (points.every((point) => point.value === null)) {
      return <p className={box}>{t('reports.detail.noTrend')}</p>;
    }
    const short = shortLastPoint(series);
    return (
      <div>
        <DataAsOf at={query.dataUpdatedAt} failed={query.isError} />
        <TrendChart points={points} unit={unit} names={names} />
        <p className="type-body-sm text-secondary-text">
          {t(`reports.detail.step.${series.step}`)}
          {short !== null && ` ${t('reports.detail.shortLast', { count: short })}`}
        </p>
      </div>
    );
  }
  if (query.fetchStatus === 'paused') {
    return <p className={box}>{t('reports.detail.trendNotSaved')}</p>;
  }
  if (query.isError) {
    return (
      <div role="alert" className={box}>
        <p>{t('reports.detail.trendError')}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          {t('reports.errors.retry')}
        </Button>
      </div>
    );
  }
  return (
    <span role="status" className={`${box} text-primary`}>
      <Spinner size={32} />
      <span className="sr-only">{t('reports.detail.trendLoading')}</span>
    </span>
  );
}

/** "4 celos confirmados / 2 servicios realizados", as W 1148:43596 draws it. */
function PairBar({ kpi, done, of }: { kpi: Kpi; done: string; of: string }) {
  const value = kpi.value ?? 0;
  const expected = kpi.expected ?? 0;
  const line = 'flex items-baseline gap-2 text-primary-dark type-body-md';
  return (
    <div className="flex flex-col gap-2">
      <p className={line}>
        <span className={KPI_NUMBER}>{expected}</span> {of}
      </p>
      {/* Treated and waiting are two groups of sick animals, not a part of a whole. */}
      {kpi.key !== 'sick' && expected > 0 && (
        <ProgressBar label={done} value={Math.min(value, expected)} max={expected} size="md" />
      )}
      <p className={line}>
        <span className={KPI_NUMBER}>{value}</span> {done}
      </p>
    </div>
  );
}

function Coaching({ kpi }: { kpi: Kpi }) {
  const { t } = useTranslation();
  const change = changeOf(kpi);
  const tone = kpi.band ?? 'NONE';
  const tips = [
    ...(change.kind === 'delta' && change.better !== null
      ? [
          t(`reports.detail.trend.${change.better ? 'better' : 'worse'}`, {
            percent: formatNumber(Math.abs(change.percent), 1),
          }),
        ]
      : []),
    t(`reports.detail.tips.${kpi.key}`),
    t(`reports.detail.advice.${tone}`),
  ];
  return (
    <Card
      variant="flat"
      title={t(`reports.detail.headline.${tone}`)}
      className="shrink-0 self-start lg:w-64"
    >
      <ul className="list-disc space-y-3 pl-4 type-body-md">
        {tips.map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ul>
    </Card>
  );
}
