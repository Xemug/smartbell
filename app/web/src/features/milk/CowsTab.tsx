import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { components } from '../../api/schema';
import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { iconCow, iconPencil } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { IconButton } from '../../ui/IconButton';
import { Modal } from '../../ui/Modal';
import { NumberField } from '../../ui/NumberField';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import type { Animal } from '../animals/list/api';
import { useCows, useTodayCowLogs, type CowLog } from './api';
import { countMilkLog } from './countMilkLog';
import { destinationFor } from './destination';
import { formatLiters, MAX_COW_LITERS, overMax } from './format';
import { useQueuedWrite } from '../../offline/useQueuedWrite';

const cowName = (cow: Animal | undefined) => cow?.control_id ?? cow?.name ?? '–';

type Warning = components['schemas']['CowLogsOut']['warnings'][number];

/** The withdrawal-rule warnings of a save (saved anyway, domain-model §7.3): one snackbar per
 * kind, since milk in the tank and good milk thrown away call for different fixes. */
function useShowWarnings(byId: Map<string, Animal>) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  return (warnings: Warning[]) => {
    const codes = [...new Set(warnings.map((w) => w.code))];
    for (const code of codes) {
      const ids = warnings
        .filter((w) => w.code === code)
        .map((w) => cowName(byId.get(w.animal_id)))
        .join(', ');
      snackbar.show({ kind: 'error', message: t(`milk.cows.warnings.${code}`, { ids }) });
    }
  };
}

/** Registro individual (v4-reports 1.3): a card per cow in milk not yet logged today. Saving
 * logs only the filled cards; saved cows leave the list for "Registradas hoy". */
export function CowsTab({ today }: { today: string }) {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  const snackbar = useSnackbar();
  const cows = useCows();
  const logs = useTodayCowLogs();
  const save = useQueuedWrite('milkCowLogs');
  const [values, setValues] = useState<Record<string, string>>({});
  const writer = can('EVENTS_RECORD');

  const byId = useMemo(() => new Map((cows.data ?? []).map((cow) => [cow.id, cow])), [cows.data]);
  const logged = useMemo(() => new Set((logs.data ?? []).map((log) => log.animal_id)), [logs.data]);
  const showWarnings = useShowWarnings(byId);
  const milking = (cows.data ?? []).filter((cow) => cow.lactation_state === 'LACTANDO');
  const pending = milking.filter((cow) => !logged.has(cow.id));
  const filled = pending.filter((cow) => values[cow.id]);
  // One cow past the API's ceiling refuses the whole body, so the save waits for the fix.
  const tooMuch = filled.some((cow) => overMax(values[cow.id] ?? '', MAX_COW_LITERS));

  if (cows.isPending || logs.isPending) {
    return (
      <span className="flex justify-center p-8">
        <Spinner size={32} />
      </span>
    );
  }
  // A failed refetch keeps what is on screen; only a first load that fails replaces it.
  if (!cows.data || !logs.data) return <Banner tone="error">{t('milk.errors.load')}</Banner>;

  const submit = () => {
    const entries = filled.map((cow) => ({
      animal_id: cow.id,
      destination: destinationFor(cow, today),
      liters: values[cow.id] ?? '0',
    }));
    // Added to her day, not in place of it: litres queued from her profile aren't in `logs` yet.
    save.submit(
      { entries, replace_day: false },
      {
        onSent: (result) => {
          countMilkLog('cow', { edited: false, offline: false });
          const first = filled[0];
          snackbar.show({
            message:
              filled.length === 1
                ? t('milk.cows.savedOne', { id: cowName(first) })
                : t('milk.cows.savedMany', { count: filled.length }),
            icon: iconCow,
          });
          showWarnings(result.warnings);
          setValues({});
        },
        onQueued: () => {
          countMilkLog('cow', { edited: false, offline: true });
          setValues({});
        },
      },
    );
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
      <section className="flex flex-col gap-3" aria-labelledby="milk-cows">
        <h2 id="milk-cows" className="ramp-card-title text-primary">
          {t('milk.cows.title')}
        </h2>
        {milking.length === 0 ? (
          <p className="type-body-md text-secondary-text">{t('milk.cows.none')}</p>
        ) : pending.length === 0 ? (
          <Banner tone="success">{t('milk.cows.allDone')}</Banner>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (filled.length > 0 && !tooMuch) submit();
            }}
          >
            <ul className="grid gap-3 lg:grid-cols-2">
              {pending.map((cow) => (
                <li key={cow.id}>
                  <CowCard
                    cow={cow}
                    today={today}
                    value={values[cow.id] ?? ''}
                    disabled={!writer}
                    onChange={(value) => setValues((prev) => ({ ...prev, [cow.id]: value }))}
                  />
                </li>
              ))}
            </ul>
            {/* Above the fixed mobile tab bar (AppShell reserves 5rem for it); at the bottom on web. */}
            {writer && (
              <div className="sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] bg-primary-background py-3 lg:bottom-0">
                <Button
                  type="submit"
                  disabled={filled.length === 0 || tooMuch}
                  loading={save.isPending}
                  fullWidth
                >
                  {t('milk.cows.submit')}
                </Button>
              </div>
            )}
          </form>
        )}
      </section>
      <LoggedToday logs={logs.data ?? []} byId={byId} writer={writer} />
    </div>
  );
}

function CowCard({
  cow,
  today,
  value,
  disabled,
  onChange,
}: {
  cow: Animal;
  today: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const title = t('milk.cows.card', { id: cowName(cow) });
  const withdrawal = destinationFor(cow, today) === 'ANTIBIOTICOS';
  return (
    <div className="flex flex-col gap-2 rounded-moon-i-sm border border-primary bg-neutral-1 p-3">
      <p className="text-center type-label-lg text-primary-text">{title}</p>
      <div className="flex items-center gap-3">
        <Icon icon={iconCow} size={32} className="shrink-0 text-primary" />
        <NumberField
          aria-label={title}
          placeholder={t('milk.cows.placeholder')}
          decimals={2}
          unit="lts"
          value={value}
          onChange={onChange}
          disabled={disabled}
          error={
            overMax(value, MAX_COW_LITERS)
              ? t('milk.errors.max', { max: MAX_COW_LITERS })
              : undefined
          }
          className="flex-1"
        />
      </div>
      {withdrawal && <p className="type-body-sm text-error">{t('milk.cows.withdrawal')}</p>}
    </div>
  );
}

/** Today's saved cows, each editable: only the destination corrected is sent, so her others stay as
 * they are, even if `logs` is out of date (no signal, or another device). */
function LoggedToday({
  logs,
  byId,
  writer,
}: {
  logs: CowLog[];
  byId: Map<string, Animal>;
  writer: boolean;
}) {
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const save = useQueuedWrite('milkCowLogs');
  const showWarnings = useShowWarnings(byId);
  const [editing, setEditing] = useState<CowLog | null>(null);
  const [draft, setDraft] = useState('');
  if (logs.length === 0) return null;

  const saveEdit = () => {
    if (!editing || !draft) return;
    const { animal_id, destination, date } = editing;
    const name = cowName(byId.get(editing.animal_id));
    save.submit(
      {
        date,
        entries: [{ animal_id, destination, liters: draft }],
        replace_day: false,
      },
      {
        onSent: (result) => {
          countMilkLog('cow', { date, edited: true, offline: false });
          snackbar.show({ message: t('milk.cows.savedOne', { id: name }), icon: iconCow });
          // A correction can break the withdrawal rule too (a treatment recorded since).
          showWarnings(result.warnings);
          setEditing(null);
        },
        onQueued: () => {
          countMilkLog('cow', { date, edited: true, offline: true });
          setEditing(null);
        },
      },
    );
  };

  return (
    <Card title={t('milk.cows.doneTitle')} className="self-start">
      <ul className="flex flex-col divide-y">
        {logs.map((log) => {
          const name = cowName(byId.get(log.animal_id));
          return (
            <li
              key={`${log.animal_id}-${log.destination}`}
              className="flex items-center gap-2 py-2"
            >
              <span className="flex-1 type-body-md">
                {name}
                {log.destination !== 'TANQUE' && (
                  <span className="ml-2 type-body-sm text-secondary-text">
                    {t(`milk.destination.${log.destination}`)}
                  </span>
                )}
              </span>
              <span className="type-label-md">{formatLiters(log.liters)} lts</span>
              {writer && (
                <IconButton
                  icon={iconPencil}
                  label={`${t('milk.cows.edit')} ${name}`}
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraft(String(Number(log.liters)));
                    setEditing(log);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
      <Modal
        open={editing !== null}
        onOpenChange={(open) => !open && !save.isPending && setEditing(null)}
        title={
          editing ? t('milk.cows.editTitle', { id: cowName(byId.get(editing.animal_id)) }) : ''
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={save.isPending}>
              {t('milk.log.cancel')}
            </Button>
            <Button
              onClick={saveEdit}
              disabled={!draft || overMax(draft, MAX_COW_LITERS)}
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
            overMax(draft, MAX_COW_LITERS)
              ? t('milk.errors.max', { max: MAX_COW_LITERS })
              : undefined
          }
        />
      </Modal>
    </Card>
  );
}
