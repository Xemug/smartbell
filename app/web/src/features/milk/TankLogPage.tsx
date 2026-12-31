import { format } from 'date-fns';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useBackTo } from '../../app/backTo';
import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { cx, focusRing } from '../../ui/cx';
import { DataTable } from '../../ui/DataTable';
import { DateField } from '../../ui/DateField';
import { fromIso, todayIso, toDisplay } from '../../ui/dates';
import { iconArrowLeft, iconPencil, iconPlus, iconTrash } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { Modal } from '../../ui/Modal';
import { Select } from '../../ui/Select';
import { useSnackbar } from '../../ui/useSnackbar';
import { DESTINATIONS, useDeleteHerdLog, useHerdLogs, type HerdLog } from './api';
import { countMilkLog } from './countMilkLog';
import { formatLiters } from './format';
import {
  draftBody,
  draftFilled,
  draftOf,
  draftTooMuch,
  EMPTY_DRAFT,
  type HerdDraft,
} from './herdDraft';
import { HerdLogFields } from './HerdLogFields';
import { MILK_PATH } from './paths';
import { useQueuedWrite } from '../../offline/useQueuedWrite';

const FILTERS = ['7', '30', '90'] as const;

/** What the modal is doing: adding a log for a day it picks, or correcting one day's log. */
type Editing = { mode: 'add'; date: string } | { mode: 'edit'; date: string };

/** "Registros de leche en tanque" (the shipped app's history screen, uikit S2): the herd logs of
 * the last days, each one editable and deletable, and a log for another day added from here. */
export function TankLogPage() {
  const { t } = useTranslation();
  const opened = useBackTo();
  const { can } = useActiveRanch();
  const snackbar = useSnackbar();
  const today = todayIso();
  const [days, setDays] = useState<(typeof FILTERS)[number]>('7');
  const logs = useHerdLogs(Number(days), today);
  const save = useQueuedWrite('milkHerdLog');
  const remove = useDeleteHerdLog();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [draft, setDraft] = useState<HerdDraft>(EMPTY_DRAFT);
  const [deleting, setDeleting] = useState<HerdLog | null>(null);
  const writer = can('EVENTS_RECORD');
  // Adding for a day already logged replaces that day's log, as on the server.
  const replaced =
    editing?.mode === 'add' ? logs.data?.find((log) => log.date === editing.date) : undefined;

  const open = (next: Editing, from: HerdDraft) => {
    setDraft(from);
    setEditing(next);
  };

  const submit = () => {
    if (!editing || !draftFilled(draft) || draftTooMuch(draft)) return;
    const { date, mode } = editing;
    const edited = mode === 'edit' || replaced !== undefined;
    save.submit(
      { date, by_destination: draftBody(draft) },
      {
        onSent: () => {
          countMilkLog('herd', { date, edited, offline: false });
          snackbar.show({
            message: t(mode === 'add' ? 'milk.log.added' : 'milk.log.updated', {
              date: toDisplay(date),
            }),
          });
          setEditing(null);
        },
        onQueued: () => {
          countMilkLog('herd', { date, edited, offline: true });
          setEditing(null);
        },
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
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <header className="flex items-center gap-3">
        <Link
          to={MILK_PATH}
          state={opened}
          aria-label={t('milk.log.back')}
          className={cx('rounded-full p-1 text-primary', focusRing)}
        >
          <Icon icon={iconArrowLeft} size={28} />
        </Link>
        <h1 className="type-title-md">{t('milk.log.title')}</h1>
      </header>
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
            // A two-digit year keeps the four columns and both actions inside a 360px phone.
            {
              key: 'date',
              header: t('milk.log.date'),
              cell: (log) => format(fromIso(log.date), 'dd/MM/yy'),
            },
            ...DESTINATIONS.map((destination) => ({
              key: destination,
              header: t(`milk.log.columns.${destination}`),
              align: 'right' as const,
              cell: (log: HerdLog) => formatLiters(log.by_destination[destination] ?? '0'),
            })),
          ]}
          rowActions={
            writer
              ? [
                  {
                    label: t('milk.log.edit'),
                    icon: iconPencil,
                    onClick: (log) => open({ mode: 'edit', date: log.date }, draftOf(log)),
                  },
                  { label: t('milk.log.delete'), icon: iconTrash, onClick: setDeleting },
                ]
              : undefined
          }
          empty={<p className="p-4 text-center type-body-sm">{t('milk.log.empty')}</p>}
        />
      )}
      {writer && (
        <Button
          leadingIcon={iconPlus}
          onClick={() => open({ mode: 'add', date: today }, EMPTY_DRAFT)}
          fullWidth
        >
          {t('milk.log.add')}
        </Button>
      )}
      <Modal
        open={editing !== null}
        onOpenChange={(next) => !next && !save.isPending && setEditing(null)}
        title={
          editing?.mode === 'edit'
            ? t('milk.log.editTitle', { date: toDisplay(editing.date) })
            : t('milk.log.addTitle')
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={save.isPending}>
              {t('milk.log.cancel')}
            </Button>
            <Button
              onClick={submit}
              disabled={!draftFilled(draft) || draftTooMuch(draft) || !editing?.date}
              loading={save.isPending}
            >
              {t('milk.log.save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {editing?.mode === 'add' && (
            <DateField
              label={t('milk.log.date')}
              maxDate="today"
              value={editing.date}
              onChange={(date) => setEditing({ mode: 'add', date })}
              hint={
                replaced
                  ? t('milk.log.replaces', { liters: formatLiters(replaced.total_liters) })
                  : undefined
              }
            />
          )}
          <HerdLogFields draft={draft} onChange={setDraft} />
        </div>
      </Modal>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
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
    </div>
  );
}
