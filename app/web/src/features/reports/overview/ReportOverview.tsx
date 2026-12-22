import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../../app/useActiveRanch';
import { useIsDesktop } from '../../../app/useIsDesktop';
import { DataAsOf } from '../../../offline/DataAsOf';
import { isRefused } from '../../../offline/errors';
import { NotOnDevice } from '../../../offline/NotOnDevice';
import { Banner } from '../../../ui/Banner';
import { Button } from '../../../ui/Button';
import { Chip } from '../../../ui/Chip';
import { DateRangeField } from '../../../ui/DateRangeField';
import { toDisplay, todayIso } from '../../../ui/dates';
import { iconBull, iconCow, iconHeifer } from '../../../ui/icons/glyphs';
import { Spinner } from '../../../ui/Spinner';
import { Tabs } from '../../../ui/Tabs';
import { ApiError } from '../../animals/list/api';
import { AdvancedReports } from './AdvancedReports';
import { useBasicReport, type BasicReport } from './api';
import { CategoryRow } from './CategoryRow';
import { DownloadReport } from './DownloadReport';
import { CATEGORIES, useReportFilters } from './filters';
import { KpiCard } from './KpiCard';
import { findKpi, GROUPS, HERD_KPIS, padCount } from './kpis';

const categoryIcons = { VACA: iconCow, VAQUILLA: iconHeifer, TORO: iconBull } as const;

/** What the user can act on; anything else is "could not load", with a retry. */
const EXPLAINED = ['range_too_long', 'date_in_future', 'date_out_of_range', 'permission_denied'];

/** Reportes, Básicos and Avanzados (R 1:129207, W 1091:41926). The ranch filter is the shell's. */
export function ReportOverview() {
  const { t } = useTranslation();
  const desktop = useIsDesktop();
  const { can } = useActiveRanch();
  const { filters, advanced, setPeriod, setCategory, setAdvanced } = useReportFilters();
  const today = todayIso();
  const query = useBasicReport(filters, today);
  // The placeholder is another period's or category's report: good for the counters only.
  const report = query.isPlaceholderData || isRefused(query) ? undefined : query.data;
  const counts = isRefused(query) ? undefined : query.data?.category_counts;
  const period =
    filters.start && filters.end
      ? { from: filters.start, to: filters.end }
      : report && { from: report.period.start, to: report.period.end };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <DateRangeField
          label={t('reports.period')}
          value={period ?? null}
          onChange={setPeriod}
          minDate="2000-01-01"
          maxDate={today}
          placeholder={t('reports.thisMonth')}
          className="lg:w-80"
        />
        <div role="group" aria-label={t('reports.categories.label')} className="flex gap-2">
          {CATEGORIES.map((category) => (
            <Chip
              key={category}
              size={desktop ? 'md' : 'sm'}
              selected={category === filters.category}
              onClick={() => setCategory(category)}
              className="flex-1 justify-center !gap-1 !px-2"
              icon={categoryIcons[category]}
            >
              {t(`reports.categories.${category}`)}
              {counts && <span>{padCount(counts[category] ?? 0)}</span>}
            </Chip>
          ))}
        </div>
      </div>
      <Tabs
        label={t('reports.tabs.label')}
        value={advanced ? 'advanced' : 'basic'}
        onChange={(value) => setAdvanced(value === 'advanced')}
        className="[&>[role=tablist]>*]:flex-1 lg:[&>[role=tablist]>*]:flex-none"
        items={[
          {
            value: 'basic',
            label: t('reports.tabs.basic'),
            content: (
              <div className="flex flex-col gap-4">
                {report ? (
                  <>
                    <DataAsOf
                      at={query.dataUpdatedAt}
                      failed={query.isError}
                      needsSignal={
                        can('REPORTS_EXPORT') ? t('reports.download.needsSignal') : undefined
                      }
                    />
                    <BasicKpis report={report} />
                  </>
                ) : query.fetchStatus === 'paused' ? (
                  <NotOnDevice />
                ) : query.isError ? (
                  <LoadError error={query.error} onRetry={() => void query.refetch()} />
                ) : (
                  <span role="status" className="flex justify-center p-8 text-primary">
                    <Spinner size={32} />
                    <span className="sr-only">{t('reports.loading')}</span>
                  </span>
                )}
                {can('REPORTS_EXPORT') && <DownloadReport report={report} />}
              </div>
            ),
          },
          { value: 'advanced', label: t('reports.tabs.advanced'), content: <AdvancedReports /> },
        ]}
      />
    </div>
  );
}

function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const { t } = useTranslation();
  const code = error instanceof ApiError && EXPLAINED.includes(error.code) ? error.code : null;
  return (
    <div className="flex flex-col items-center gap-3">
      <Banner tone="error" className="w-full">
        {t(`reports.errors.${code ?? 'load'}`)}
      </Banner>
      {!code && (
        <Button variant="outline" onClick={onRetry}>
          {t('reports.errors.retry')}
        </Button>
      )}
    </div>
  );
}

function BasicKpis({ report }: { report: BasicReport }) {
  const { t } = useTranslation();
  const before = report.previous_period;
  return (
    <>
      <p className="type-body-sm text-secondary-text">
        {t('reports.comparedWith', {
          start: toDisplay(before.start),
          end: toDisplay(before.end),
        })}
      </p>
      {GROUPS.map((group) => (
        <CategoryRow key={group.id} group={group} report={report} />
      ))}
      <section aria-labelledby="reports-herd" className="flex flex-col gap-2">
        <h2 id="reports-herd" className="text-primary ramp-card-title">
          {t('reports.herd', { day: toDisplay(report.period.end) })}
        </h2>
        <div className="grid gap-3 lg:grid-cols-4">
          {HERD_KPIS.map((key) => {
            const kpi = findKpi(report, key);
            return (
              kpi && (
                <KpiCard
                  key={key}
                  kpi={kpi}
                  stripe="border-l-tertiary"
                  category={report.category}
                />
              )
            );
          })}
        </div>
      </section>
    </>
  );
}
