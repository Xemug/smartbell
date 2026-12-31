import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useBackTo } from '../../app/backTo';
import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { buttonClass } from '../../ui/buttonStyles';
import { cx } from '../../ui/cx';
import { iconDiscDim } from '../../ui/icons/glyphs';
import { KpiTile } from '../../ui/KpiTile';
import { Select } from '../../ui/Select';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import { useMilkSummary } from './api';
import { countMilkLog } from './countMilkLog';
import { formatLiters } from './format';
import { draftBody, draftFilled, draftTooMuch, EMPTY_DRAFT, type HerdDraft } from './herdDraft';
import { HerdLogFields } from './HerdLogFields';
import { chartPoints, longDate, periodQuery, PERIODS, type Period } from './period';
import { TANK_LOG_PATH } from './paths';
import { ProductionChart } from './ProductionChart';
import { useQueuedWrite } from '../../offline/useQueuedWrite';

/** Registro global (the shipped app's Producción screen): the chart by destination, and today's
 * herd log in three totals. The tank log's history is its own screen. Web puts the chart beside
 * the log; phones stack them. */
export function HerdTab({ today }: { today: string }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <History today={today} />
      <HerdLogCard today={today} />
    </div>
  );
}

function History({ today }: { today: string }) {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period>('week');
  const summary = useMilkSummary(period, today);
  const range = periodQuery(period, today);
  const points = summary.data ? chartPoints(summary.data.buckets, period) : [];
  const logged = summary.data?.buckets.some((bucket) => bucket.days_logged > 0) ?? false;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="milk-history">
      <h2 id="milk-history" className="ramp-card-title text-primary">
        {t('milk.history.title')}
      </h2>
      <Select
        aria-label={t('milk.history.period')}
        value={period}
        onChange={(value) => setPeriod(value as Period)}
        options={PERIODS.map((value) => ({
          value,
          label: t(`milk.history.periods.${value}`),
        }))}
      />
      <p className="text-center type-body-sm text-secondary-text">
        {t('milk.history.range', { start: longDate(range.start), end: longDate(range.end) })}
      </p>
      {summary.isPending ? (
        <span className="flex justify-center p-8">
          <Spinner size={32} />
        </span>
      ) : !summary.data ? (
        <Banner tone="error">{t('milk.errors.load')}</Banner>
      ) : (
        <>
          <ProductionChart points={points} />
          {!logged && (
            <p className="text-center type-body-sm text-secondary-text">
              {t('milk.history.empty')}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function HerdLogCard({ today }: { today: string }) {
  const { t } = useTranslation();
  const opened = useBackTo();
  const { can } = useActiveRanch();
  const snackbar = useSnackbar();
  const summary = useMilkSummary('week', today);
  const save = useQueuedWrite('milkHerdLog');
  const [draft, setDraft] = useState<HerdDraft>(EMPTY_DRAFT);
  const latest = summary.data?.latest;
  const writer = can('EVENTS_RECORD');
  // One log per day: saving again replaces it, so say what is there.
  const todays = latest?.date === today ? latest.total_liters : null;
  const ready = draftFilled(draft) && !draftTooMuch(draft);
  const none = summary.isError ? t('milk.errors.load') : t('milk.herd.kpiNone');

  const submit = () => {
    const count = (offline: boolean) => countMilkLog('herd', { edited: todays !== null, offline });
    // Queued offline, the queue's snackbar speaks; a refusal is told by the queue too.
    save.submit(
      { by_destination: draftBody(draft) },
      {
        onSent: (log) => {
          count(false);
          snackbar.show({
            message: t('milk.herd.saved', { liters: formatLiters(log.total_liters) }),
          });
          setDraft(EMPTY_DRAFT);
        },
        onQueued: () => {
          count(true);
          setDraft(EMPTY_DRAFT);
        },
      },
    );
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="milk-herd">
      <h2 id="milk-herd" className="ramp-card-title text-primary">
        {t('milk.herd.title')}
      </h2>
      {/* The tank is the milk for sale; produced counts every destination (planner, 2026-12-20). */}
      <KpiTile
        label={t('milk.herd.kpi')}
        icon={iconDiscDim}
        tone="info"
        rows={
          latest
            ? [
                {
                  value:
                    latest.tank_liters_per_cow != null
                      ? formatLiters(latest.tank_liters_per_cow)
                      : '–',
                  label: t('milk.herd.kpiTank'),
                },
                {
                  value: latest.liters_per_cow != null ? formatLiters(latest.liters_per_cow) : '–',
                  label: t('milk.herd.kpiProduced'),
                },
              ]
            : // One row until there is a log (rows are keyed by label, so two alike would clash).
              [{ value: '–', label: summary.isPending ? '' : none }]
        }
      />
      {writer && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) submit();
          }}
        >
          <HerdLogFields draft={draft} onChange={setDraft} />
          {todays !== null ? (
            <p className="type-body-sm text-secondary-text">
              {t('milk.herd.replaces', { liters: formatLiters(todays) })}
            </p>
          ) : (
            summary.isError && (
              // Unknown whether today is logged: saving would replace a log already there.
              <p className="type-body-sm text-secondary-text">{t('milk.herd.mayReplace')}</p>
            )
          )}
          <Button type="submit" disabled={!ready} loading={save.isPending} fullWidth>
            {t('milk.herd.submit')}
          </Button>
        </form>
      )}
      <Link
        to={TANK_LOG_PATH}
        state={opened}
        className={cx(buttonClass('outline'), 'h-control-md justify-center px-4 type-label-md')}
      >
        {t('milk.log.open')}
      </Link>
    </section>
  );
}
