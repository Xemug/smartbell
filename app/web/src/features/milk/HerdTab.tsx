import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { DataTable } from '../../ui/DataTable';
import { toDisplay } from '../../ui/dates';
import { iconDiscDim, iconPencil, iconTrash } from '../../ui/icons/glyphs';
import { KpiTile } from '../../ui/KpiTile';
import { Modal } from '../../ui/Modal';
import { NumberField } from '../../ui/NumberField';
import { Select } from '../../ui/Select';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import { useDeleteHerdLog, useHerdLogs, useMilkSummary, type HerdLog } from './api';
import { formatLiters, MAX_HERD_LITERS, overMax } from './format';
import { chartPoints, longDate, periodQuery, PERIODS, type Period } from './period';
import { ProductionChart } from './ProductionChart';
import { useQueuedWrite } from './useQueuedWrite';

/** Registro global (v4-reports 1.2): the history chart, today's herd log and the tank-log
 * history (uikit S2). Web puts the chart beside the log; phones stack them. */
export function HerdTab({ today }: { today: string }) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <History today={today} />
      <div className="flex flex-col gap-6">
        <HerdLogCard today={today} />
        <TankLog today={today} />
      </div>
    </div>
  );
}

function History({ today }: { today: string }) {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period>('week');
  const summary = useMilkSummary(period, today);
  const range = periodQuery(period, today);
  const points = summary.data ? chartPoints(summary.data.buckets, period) : [];
  const logged = points.some((point) => point.liters !== null);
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
  const { can } = useActiveRanch();
  const snackbar = useSnackbar();
  const summary = useMilkSummary('week', today);
  const save = useQueuedWrite('milkHerdLog');
  const [liters, setLiters] = useState('');
  const perCow = summary.data?.latest?.liters_per_cow;
  const writer = can('EVENTS_RECORD');
  // The herd log is one total per day: saving again replaces it, so say what is there.
  const todays = summary.data?.latest?.date === today ? summary.data.latest.total_liters : null;
  const tooMuch = overMax(liters, MAX_HERD_LITERS);

  const submit = () => {
    save.mutate(
      { total_liters: liters },
      {
        onSuccess: (log) => {
          snackbar.show({
            message: t('milk.herd.saved', { liters: formatLiters(log.total_liters) }),
          });
          setLiters('');
        },
        onError: () => snackbar.show({ kind: 'error', message: t('milk.errors.save') }),
      },
    );
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby="milk-herd">
      <h2 id="milk-herd" className="ramp-card-title text-primary">
        {t('milk.herd.title')}
      </h2>
      <KpiTile
        label={t('milk.herd.kpi')}
        icon={iconDiscDim}
        tone="info"
        rows={[
          {
            value: perCow != null ? formatLiters(perCow) : '–',
            // "Sin registro" only when nothing is logged; a log without cows in milk shows "–".
            label: summary.data?.latest
              ? t('milk.herd.kpiUnit')
              : summary.isError
                ? t('milk.errors.load')
                : t('milk.herd.kpiNone'),
          },
        ]}
      />
      {writer && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (liters && !tooMuch) submit();
          }}
        >
          <NumberField
            label={t('milk.herd.field')}
            hint={
              todays !== null
                ? t('milk.herd.replaces', { liters: formatLiters(todays) })
                : undefined
            }
            error={
              tooMuch ? t('milk.errors.max', { max: formatLiters(MAX_HERD_LITERS) }) : undefined
            }
            placeholder={t('milk.herd.placeholder')}
            decimals={2}
            unit="lts"
            value={liters}
            onChange={setLiters}
          />
          <Button type="submit" disabled={!liters || tooMuch} loading={save.isPending} fullWidth>
            {t('milk.herd.submit')}
          </Button>
        </form>
      )}
    </section>
  );
}

const FILTERS = ['7', '30', '90'] as const;

function TankLog({ today }: { today: string }) {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  const snackbar = useSnackbar();
  const [days, setDays] = useState<(typeof FILTERS)[number]>('7');
  const logs = useHerdLogs(Number(days), today);
  const save = useQueuedWrite('milkHerdLog');
  const remove = useDeleteHerdLog();
  const [editing, setEditing] = useState<HerdLog | null>(null);
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState<HerdLog | null>(null);
  const writer = can('EVENTS_RECORD');

  const saveEdit = () => {
    if (!editing || !draft) return;
    const date = editing.date;
    save.mutate(
      { date, total_liters: draft },
      {
        onSuccess: () => {
          snackbar.show({ message: t('milk.log.updated', { date: toDisplay(date) }) });
          setEditing(null);
        },
        onError: () => snackbar.show({ kind: 'error', message: t('milk.errors.save') }),
      },
    );
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const date = deleting.date;
    remove.mutate(date, {
      onSuccess: () => {
        snackbar.show({
          kind: 'deleted',
          message: t('milk.log.deleted', { date: toDisplay(date) }),
        });
        setDeleting(null);
      },
      onError: () => snackbar.show({ kind: 'error', message: t('milk.errors.save') }),
    });
  };

  return (
    <Card title={t('milk.log.title')}>
      <Select
        aria-label={t('milk.log.filter')}
        value={days}
        onChange={(value) => setDays(value as typeof days)}
        options={FILTERS.map((value) => ({ value, label: t(`milk.log.filters.${value}`) }))}
      />
      {logs.isError && !logs.data ? (
        <Banner tone="error">{t('milk.errors.load')}</Banner>
      ) : (
        <DataTable<HerdLog>
          label={t('milk.log.title')}
          rows={logs.data ?? []}
          loading={logs.isPending}
          keepPage
          getRowId={(log) => log.date}
          getRowLabel={(log) => toDisplay(log.date)}
          columns={[
            { key: 'date', header: t('milk.log.date'), cell: (log) => toDisplay(log.date) },
            {
              key: 'liters',
              header: t('milk.log.liters'),
              align: 'right',
              cell: (log) => formatLiters(log.total_liters),
            },
          ]}
          rowActions={
            writer
              ? [
                  {
                    label: t('milk.log.edit'),
                    icon: iconPencil,
                    onClick: (log) => {
                      setDraft(String(Number(log.total_liters)));
                      setEditing(log);
                    },
                  },
                  { label: t('milk.log.delete'), icon: iconTrash, onClick: setDeleting },
                ]
              : undefined
          }
          empty={<p className="p-4 text-center type-body-sm">{t('milk.log.empty')}</p>}
        />
      )}
      <Modal
        open={editing !== null}
        onOpenChange={(open) => !open && !save.isPending && setEditing(null)}
        title={editing ? t('milk.log.editTitle', { date: toDisplay(editing.date) }) : ''}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={save.isPending}>
              {t('milk.log.cancel')}
            </Button>
            <Button
              onClick={saveEdit}
              disabled={!draft || overMax(draft, MAX_HERD_LITERS)}
              loading={save.isPending}
            >
              {t('milk.log.save')}
            </Button>
          </>
        }
      >
        <NumberField
          label={t('milk.log.liters')}
          decimals={2}
          unit="lts"
          value={draft}
          onChange={setDraft}
          error={
            overMax(draft, MAX_HERD_LITERS)
              ? t('milk.errors.max', { max: formatLiters(MAX_HERD_LITERS) })
              : undefined
          }
        />
      </Modal>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('milk.log.deleteTitle')}
        description={
          deleting
            ? t('milk.log.deleteBody', {
                date: toDisplay(deleting.date),
                liters: formatLiters(deleting.total_liters),
              })
            : ''
        }
        confirmLabel={t('milk.log.delete')}
        onConfirm={confirmDelete}
        danger
        loading={remove.isPending}
      />
    </Card>
  );
}
