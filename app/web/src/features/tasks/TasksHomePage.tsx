import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { useSupportLinks } from '../../app/support';
import { useActiveRanch } from '../../app/useActiveRanch';
import { useIsDesktop } from '../../app/useIsDesktop';
import { DataAsOf } from '../../offline/DataAsOf';
import { NotOnDevice } from '../../offline/NotOnDevice';
import { SignalButton } from '../../offline/SignalButton';
import { useOnline } from '../../offline/useOnline';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Calendar } from '../../ui/Calendar';
import { Chip } from '../../ui/Chip';
import { cx } from '../../ui/cx';
import { fromIso, toDisplay, toIso, todayIso } from '../../ui/dates';
import { EmptyState } from '../../ui/EmptyState';
import { iconCalendar, iconCalendarCheck, iconCow } from '../../ui/icons/glyphs';
import { Modal } from '../../ui/Modal';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import { NEW_ANIMAL_PATH } from '../animals/list/AnimalListPage';
import { useEventLauncher } from '../events/launcherContext';
import { completeTask, fetchTask, taskKeys, useCompleteTask, useTaskPages, type Task } from './api';
import { TaskRow } from './TaskRow';
import {
  NEW_TASK_PATH,
  RULE_KINDS,
  dayLabel,
  groupTasks,
  monthLabel,
  taskAction,
  taskPath,
  viewFromParams,
  viewParams,
  type TaskView,
} from './taskList';
import { ValueBanner } from './ValueBanner';

const profilePath = (id: string) => `/vacas/${id}`;

/**
 * The V4 home (v4 §1.9, 3099-9569): today's tasks first, grouped by month and day in the §3.3
 * order, with "load more" pulling later days in pages. Vencidas lists open tasks due before
 * today; the calendar shows any day's tasks.
 */
export function TasksHomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const desktop = useIsDesktop();
  const queryClient = useQueryClient();
  const snackbar = useSnackbar();
  const online = useOnline();
  const { can } = useActiveRanch();
  const { openEvent } = useEventLauncher();
  const [params, setParams] = useSearchParams();
  const view = viewFromParams(params);
  const today = todayIso();
  const pages = useTaskPages(view, today);
  const complete = useCompleteTask();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const canRecord = can('EVENTS_RECORD');

  const tasks = pages.tasks;
  const groups = useMemo(() => groupTasks(tasks), [tasks]);

  const setView = (next: TaskView) => setParams(viewParams(next));

  const markDone = (task: Task) =>
    complete.mutate(task.id, {
      onSuccess: () => snackbar.show({ kind: 'success', message: t('tasks.detail.completed') }),
      onError: () => snackbar.show({ kind: 'error', message: t('tasks.detail.error') }),
    });

  const open = async (task: Task) => {
    const action = taskAction(
      task,
      { newAnimal: NEW_ANIMAL_PATH, profile: profilePath },
      canRecord,
    );
    switch (action.type) {
      case 'event': {
        const recorded = await openEvent(action.animalId, action.kind, task.id);
        if (!recorded) return;
        // Queued offline: the queue's snackbar has said so, and the server closes the task when
        // the event syncs. Asking for the task now would only fail and say it is still open.
        if (recorded === 'queued') return;
        // The event usually closes the task through its alert. If it is still open (an event
        // the alert doesn't match), the user did the task: close it by hand.
        try {
          const fresh = await fetchTask(task.id);
          if (fresh.status === 'OPEN' && !RULE_KINDS.has(fresh.kind)) await completeTask(task.id);
        } catch {
          // The event is in; say so, or the user may record it twice.
          snackbar.show({ kind: 'error', message: t('tasks.stillOpen') });
        }
        await queryClient.invalidateQueries({ queryKey: taskKeys.all });
        return;
      }
      case 'complete':
        if (!online) snackbar.show({ kind: 'error', message: t('offline.needsSignal') });
        else if (!complete.isPending) markDone(task);
        return;
      case 'navigate':
        navigate(action.to);
        return;
      case 'plan':
        setPlanOpen(true);
        return;
      default:
        navigate(taskPath(task.id));
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-4">
      <h1 className="sr-only">{t('tasks.title')}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t('tasks.filters.label')} className="flex flex-wrap gap-2">
          <Chip
            selected={view.type === 'today'}
            aria-pressed={view.type === 'today'}
            onClick={() => setView({ type: 'today' })}
          >
            {t('tasks.filters.today')}
          </Chip>
          <Chip
            selected={view.type === 'overdue'}
            aria-pressed={view.type === 'overdue'}
            onClick={() => setView({ type: 'overdue' })}
          >
            {t('tasks.filters.overdue')}
          </Chip>
          <Chip
            icon={iconCalendar}
            aria-haspopup="dialog"
            selected={view.type === 'day'}
            aria-pressed={view.type === 'day'}
            onClick={() => setPickerOpen(true)}
          >
            {view.type === 'day' ? toDisplay(view.day) : t('tasks.filters.pickDay')}
          </Chip>
        </div>
        {desktop && <Actions className="ml-auto" />}
      </div>

      <ValueBanner />

      {pages.notOnDevice ? (
        <NotOnDevice />
      ) : (
        <DataAsOf
          at={pages.asOf}
          failed={pages.unreachable && !pages.isPending}
          needsSignal={t('offline.needs.tasks')}
        />
      )}
      {pages.isPending && (
        <div className="flex justify-center p-8">
          <Spinner size={32} />
        </div>
      )}
      {pages.isError && (
        <Banner tone="error">
          {t('tasks.loadError')}{' '}
          <button type="button" className="underline" onClick={() => void pages.refetch()}>
            {t('tasks.retry')}
          </button>
        </Banner>
      )}
      {pages.isSuccess && tasks.length === 0 && !pages.hasNextPage && (
        <EmptyState illustration="cow-sitted" title={t(`tasks.empty.${view.type}`)} />
      )}
      {pages.isSuccess && tasks.length === 0 && view.type === 'today' && pages.hasNextPage && (
        <p className="py-4 text-center type-body-md text-secondary-text">
          {t('tasks.empty.today')}
        </p>
      )}

      {groups.map((month) => (
        <section
          key={month.month}
          aria-label={t('tasks.monthBar', { month: monthLabel(month.month) })}
        >
          <h2 className="bg-tertiary py-1 text-center type-title-sm font-bold text-primary">
            {t('tasks.monthBar', { month: monthLabel(month.month) })}
          </h2>
          {month.days.map((day) => {
            const label = dayLabel(day.day);
            return (
              <div key={day.day} className="flex flex-col gap-2 pb-3">
                <h3 className="border-b-2 border-alternate py-1 type-body-sm text-primary">
                  <strong className="type-label-lg">{label.lead}</strong> {label.rest}
                </h3>
                <ul className="flex flex-col gap-2">
                  {day.tasks.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      onOpen={(row) => void open(row)}
                      onCheck={task.kind === 'ONBOARDING_TUTORIAL' ? markDone : undefined}
                      busy={complete.isPending || !online}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      ))}

      {pages.hasNextPage && (
        <LoadMore
          loading={pages.isFetchingNextPage}
          onLoad={() => {
            // Never cut short a refresh (after completing a task): the stale pages would stay.
            if (!pages.isFetching) void pages.fetchNextPage({ cancelRefetch: false });
          }}
        />
      )}

      {!desktop && (
        <>
          {/* Room for the fixed action bar above the tab bar. */}
          <div aria-hidden className="h-16" />
          <Actions className="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-20 justify-between bg-primary-background px-4 py-3" />
        </>
      )}

      <DayPicker
        open={pickerOpen}
        initial={view.type === 'day' ? view.day : today}
        onClose={() => setPickerOpen(false)}
        onPick={(day) => {
          setPickerOpen(false);
          setView({ type: 'day', day });
        }}
      />
      <PlanModal open={planOpen} onClose={() => setPlanOpen(false)} />
    </div>
  );
}

/** Nuevo animal / Nueva tarea: a bar above the tabs on phones, beside the filters on the web. */
function Actions({ className }: { className?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useActiveRanch();
  return (
    <div className={cx('flex gap-3', className)}>
      {can('ANIMALS_CREATE') && (
        <SignalButton
          variant="secondary"
          size="lg"
          leadingIcon={iconCow}
          onClick={() => navigate(NEW_ANIMAL_PATH)}
        >
          {t('tasks.newAnimal')}
        </SignalButton>
      )}
      <SignalButton
        variant="danger"
        size="lg"
        leadingIcon={iconCalendarCheck}
        onClick={() => navigate(NEW_TASK_PATH)}
      >
        {t('tasks.newTask')}
      </SignalButton>
    </div>
  );
}

/** Pulls the next page when it scrolls into view; the button does the same by tap or keyboard. */
function LoadMore({ loading, onLoad }: { loading: boolean; onLoad: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const load = useRef(onLoad);
  load.current = onLoad;
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) load.current();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="flex justify-center py-2">
      <Button variant="ghost" loading={loading} onClick={onLoad}>
        {t('tasks.loadMore')}
      </Button>
    </div>
  );
}

function DayPicker({
  open,
  initial,
  onClose,
  onPick,
}: {
  open: boolean;
  initial: string;
  onClose: () => void;
  onPick: (day: string) => void;
}) {
  const { t } = useTranslation();
  const [day, setDay] = useState(initial);
  useEffect(() => {
    if (open) setDay(initial);
  }, [open, initial]);
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('tasks.calendar.title')}
      footer={
        <Button onClick={() => onPick(day)} fullWidth>
          {t('tasks.calendar.show')}
        </Button>
      }
    >
      <div className="flex justify-center">
        <Calendar
          mode="single"
          selected={fromIso(day)}
          defaultMonth={fromIso(day)}
          onSelect={(date: Date | undefined) => {
            if (date) setDay(toIso(date));
          }}
        />
      </div>
    </Modal>
  );
}

/** "Contratar mi plan" (BUY_PLAN): billing isn't built, so it goes to WhatsApp with the payment
 * message, like the membership screen's other-payment link. */
function PlanModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const links = useSupportLinks();
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t('tasks.plan.title')}
      description={t('tasks.plan.body')}
    >
      <a
        href={links.payment}
        target="_blank"
        rel="noreferrer"
        className="flex h-control-lg items-center justify-center rounded-moon-i-xs bg-alternate px-5 type-label-lg text-primary-text"
      >
        {t('tasks.plan.cta')}
      </a>
    </Modal>
  );
}
