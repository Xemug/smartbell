import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '../../api/client';
import { NeedsSignal } from '../../offline/NeedsSignal';
import { NotOnDevice } from '../../offline/NotOnDevice';
import { SignalButton } from '../../offline/SignalButton';
import { useOnline } from '../../offline/useOnline';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { DataTable } from '../../ui/DataTable';
import { DateField } from '../../ui/DateField';
import { toDisplay } from '../../ui/dates';
import { iconPencil, iconTrash } from '../../ui/icons/glyphs';
import { Modal } from '../../ui/Modal';
import { NumberField } from '../../ui/NumberField';
import { RadioGroup } from '../../ui/RadioGroup';
import { Select } from '../../ui/Select';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import { ApiError } from '../animals/list/api';
import { profileKeys } from '../animals/profile/api';
import {
  DESTINATIONS,
  fail,
  milkKeys,
  useCowHistory,
  useDeleteCowLog,
  type CowLog,
  type MilkDestination,
} from './api';
import { cowCurve, cowRange, dayEntries, type CowPeriod } from './cowCurve';
import { destinationFor } from './destination';
import { formatLiters, MAX_COW_LITERS, overMax } from './format';
import { ProductionChart } from './ProductionChart';
import { useQueuedWrite } from '../../offline/useQueuedWrite';

interface Cow {
  id: string;
  control_id: string;
  last_calving_date: string | null;
  milk_withdrawal_until: string | null;
}

/**
 * A cow's production (the shipped app's per-cow screen): her milking curve by destination, the
 * form to log her litres, and her logs to correct or delete. Logging her is optional; the herd's
 * three totals stay the ranch's record (founder, 2026-12-20).
 */
export function CowProduction({
  cow,
  today,
  writer,
}: {
  cow: Cow;
  today: string;
  writer: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const online = useOnline();
  const [period, setPeriod] = useState<CowPeriod>(cow.last_calving_date ? 'lactation' : 'month');
  const range = cowRange(period, today, cow.last_calving_date);
  const history = useCowHistory(cow.id, range.start, range.end);
  const save = useQueuedWrite('milkCowLogs');
  const remove = useDeleteCowLog();
  const [destination, setDestination] = useState<MilkDestination>(destinationFor(cow, today));
  const [date, setDate] = useState(today);
  const [liters, setLiters] = useState('');
  const [editing, setEditing] = useState<CowLog | null>(null);
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState<CowLog | null>(null);
  const tooMuch = overMax(liters, MAX_COW_LITERS);

  const refreshStats = () => queryClient.invalidateQueries({ queryKey: profileKeys.milk(cow.id) });

  /** Her logs of one day as the server has them now: a POST replaces her whole day. */
  const loadDay = (day: string) =>
    queryClient.fetchQuery({
      queryKey: milkKeys.cowHistory(cow.id, day, day),
      staleTime: 0,
      queryFn: async () => {
        const { data, error, response } = await api.GET('/api/milk/cows/{animal_id}/logs', {
          params: { path: { animal_id: cow.id }, query: { start: day, end: day } },
        });
        if (!data) fail(error, response);
        return data;
      },
    });

  /** The save's message for an API error code; network and unknown failures get the generic one. */
  const saveError = (error: unknown) => {
    const code = error instanceof ApiError ? error.code : '';
    const known = ['date_in_future', 'animal_removed', 'milk_log_id_conflict'];
    return known.includes(code) ? t(`milk.errors.${code}`) : t('milk.errors.save');
  };

  /** Sets one destination of one day, her others kept. Her day is read first: a POST replaces
   * it, so nothing is sent when it can't be read. */
  const write = async (day: string, target: MilkDestination, value: string, done: () => void) => {
    let entries;
    try {
      entries = dayEntries(cow.id, await loadDay(day), target, value);
    } catch (error) {
      snackbar.show({ kind: 'error', message: saveError(error) });
      return;
    }
    // Queued offline, the queue's snackbar speaks; a refusal is told by the queue too.
    save.submit(
      { date: day, entries },
      {
        onSent: (result) => {
          for (const code of new Set(result.warnings.map((warning) => warning.code))) {
            snackbar.show({
              kind: 'error',
              message: t(`milk.cows.warnings.${code}`, { ids: cow.control_id }),
            });
          }
          snackbar.show({ message: t('milk.cowProfile.saved', { date: toDisplay(day) }) });
          void refreshStats();
          done();
        },
        onQueued: done,
      },
    );
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const log = deleting;
    const gone = () => {
      snackbar.show({
        kind: 'deleted',
        message: t('milk.cowProfile.deleted', { date: toDisplay(log.date) }),
      });
      void refreshStats();
      setDeleting(null);
    };
    remove.mutate(log, {
      onSuccess: gone,
      // Already deleted (another device, a double tap): the row is gone either way.
      onError: (error) =>
        error instanceof ApiError && error.code === 'cow_log_not_found'
          ? gone()
          : snackbar.show({ kind: 'error', message: t('milk.errors.save') }),
    });
  };

  const options = DESTINATIONS.map((value) => ({
    value,
    label: t(`milk.destination.${value}`),
  }));

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3" aria-labelledby="cow-curve">
        <h3 id="cow-curve" className="type-title-sm text-primary">
          {t('milk.cowProfile.curve')}
        </h3>
        <Select
          aria-label={t('milk.history.period')}
          value={period}
          onChange={(value) => setPeriod(value as CowPeriod)}
          options={(cow.last_calving_date
            ? (['lactation', 'month'] as const)
            : (['month'] as const)
          ).map((value) => ({ value, label: t(`milk.cowProfile.periods.${value}`) }))}
        />
        {history.isPaused && !history.data ? (
          <NotOnDevice />
        ) : history.isPending ? (
          <span className="flex justify-center p-8">
            <Spinner size={32} />
          </span>
        ) : !history.data ? (
          <Banner tone="error">{t('milk.errors.load')}</Banner>
        ) : (
          <ProductionChart points={cowCurve(history.data, period, range.start, range.end)} />
        )}
      </section>

      {writer && (
        <form
          className="flex flex-col gap-3"
          aria-labelledby="cow-log"
          onSubmit={(event) => {
            event.preventDefault();
            if (liters && !tooMuch) void write(date, destination, liters, () => setLiters(''));
          }}
        >
          <h3 id="cow-log" className="type-title-sm text-primary">
            {t('milk.cowProfile.log')}
          </h3>
          <RadioGroup
            label={t('milk.cowProfile.destination')}
            orientation="horizontal"
            options={options}
            value={destination}
            onChange={(value) => setDestination(value as MilkDestination)}
          />
          <div className="grid grid-cols-2 gap-2">
            <DateField label={t('milk.log.date')} maxDate="today" value={date} onChange={setDate} />
            <NumberField
              label={t('milk.log.liters')}
              decimals={2}
              unit="lts"
              placeholder="0"
              value={liters}
              onChange={setLiters}
              error={
                tooMuch ? t('milk.errors.max', { max: formatLiters(MAX_COW_LITERS) }) : undefined
              }
            />
          </div>
          {/* Her day is read before it is replaced (`write`), so this needs the signal to start. */}
          <SignalButton
            type="submit"
            disabled={!liters || tooMuch || !date}
            loading={save.isPending}
            fullWidth
          >
            {t('milk.cowProfile.submit')}
          </SignalButton>
          <NeedsSignal />
        </form>
      )}

      {history.data && (
        <DataTable<CowLog>
          label={t('milk.cowProfile.logs')}
          rows={history.data}
          keepPage
          getRowId={(log) => `${log.date}-${log.destination}`}
          getRowLabel={(log) =>
            `${toDisplay(log.date)} ${t(`milk.destination.${log.destination}`)}`
          }
          columns={[
            { key: 'date', header: t('milk.log.date'), cell: (log) => toDisplay(log.date) },
            {
              key: 'destination',
              header: t('milk.cowProfile.destination'),
              cell: (log) => t(`milk.destination.${log.destination}`),
            },
            {
              key: 'liters',
              header: t('milk.log.liters'),
              align: 'right',
              cell: (log) => formatLiters(log.liters),
            },
          ]}
          rowActions={
            writer
              ? [
                  {
                    label: t('milk.log.edit'),
                    icon: iconPencil,
                    disabledReason: online ? undefined : t('offline.needsSignal'),
                    onClick: (log) => {
                      setDraft(String(Number(log.liters)));
                      setEditing(log);
                    },
                  },
                  {
                    label: t('milk.log.delete'),
                    icon: iconTrash,
                    disabledReason: online ? undefined : t('offline.needsSignal'),
                    onClick: setDeleting,
                  },
                ]
              : undefined
          }
          empty={<p className="p-4 text-center type-body-sm">{t('milk.cowProfile.empty')}</p>}
        />
      )}

      <Modal
        open={editing !== null}
        onOpenChange={(next) => !next && !save.isPending && setEditing(null)}
        title={
          editing
            ? t('milk.cowProfile.editTitle', {
                date: toDisplay(editing.date),
                destination: t(`milk.destination.${editing.destination}`),
              })
            : ''
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={save.isPending}>
              {t('milk.log.cancel')}
            </Button>
            <SignalButton
              onClick={() =>
                editing &&
                void write(editing.date, editing.destination, draft, () => setEditing(null))
              }
              disabled={!draft || overMax(draft, MAX_COW_LITERS)}
              loading={save.isPending}
            >
              {t('milk.log.save')}
            </SignalButton>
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
            overMax(draft, MAX_COW_LITERS)
              ? t('milk.errors.max', { max: formatLiters(MAX_COW_LITERS) })
              : undefined
          }
        />
      </Modal>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={t('milk.cowProfile.deleteTitle')}
        description={
          deleting
            ? t('milk.cowProfile.deleteBody', {
                date: toDisplay(deleting.date),
                destination: t(`milk.destination.${deleting.destination}`),
                liters: formatLiters(deleting.liters),
              })
            : ''
        }
        confirmLabel={t('milk.log.delete')}
        onConfirm={confirmDelete}
        danger
        loading={remove.isPending}
      />
    </div>
  );
}
