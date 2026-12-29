import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { useSupportLinks } from '../../app/support';
import { useActiveRanch } from '../../app/useActiveRanch';
import { DataAsOf } from '../../offline/DataAsOf';
import { NotOnDevice } from '../../offline/NotOnDevice';
import { SignalButton } from '../../offline/SignalButton';
import { Banner } from '../../ui/Banner';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { toDisplay } from '../../ui/dates';
import { iconCalendarCheck, iconTrash } from '../../ui/icons/glyphs';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import { ApiError } from '../animals/list/api';
import { useMembers } from '../config/users/api';
import { useCompleteTask, useDeleteTask, useTask } from './api';
import { MissingSiniigaList } from './MissingSiniigaList';
import { TaskScreen } from './TaskScreen';
import { TASKS_PATH, canComplete } from './taskList';

/** A read-only fact: label over a boxed value, as 3099-10595 draws them. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="type-body-md text-primary">{label}</dt>
      <dd className="rounded-moon-i-sm border border-neutral-2 bg-primary-background px-3 py-2 type-body-lg text-primary-text">
        {children}
      </dd>
    </div>
  );
}

/**
 * "Detalle tarea" (v4 §1.11, 3099-10595): the date, the assignee and notes (only if any), with
 * Eliminar (manual tasks only) and Completada, which closes it and takes it off the list.
 */
export function TaskDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const snackbar = useSnackbar();
  const { can } = useActiveRanch();
  const task = useTask(id);
  const links = useSupportLinks();
  const complete = useCompleteTask();
  const remove = useDeleteTask();
  const members = useMembers({
    enabled: can('USERS_VIEW') && Boolean(task.data?.assignee_user_id),
  });
  const [confirming, setConfirming] = useState(false);

  if (task.notOnDevice) {
    return (
      <TaskScreen title={t('tasks.title')}>
        <NotOnDevice />
      </TaskScreen>
    );
  }
  if (task.isError) {
    // A 404 is another ranch's task or a deleted one; anything else may pass on a retry.
    const missing = task.error instanceof ApiError && task.error.code === 'task_not_found';
    return (
      <TaskScreen title={t('tasks.title')}>
        <Banner tone="error">
          {missing ? t('tasks.detail.notFound') : t('tasks.detailLoadError')}
          {!missing && (
            <>
              {' '}
              <button type="button" className="underline" onClick={() => void task.refetch()}>
                {t('tasks.retry')}
              </button>
            </>
          )}
        </Banner>
      </TaskScreen>
    );
  }

  if (!task.data) {
    return (
      <TaskScreen title={t('tasks.title')}>
        <div className="flex justify-center p-8">
          <Spinner size={32} />
        </div>
      </TaskScreen>
    );
  }

  const row = task.data;
  const assignee = row.assignee_user_id
    ? members.data?.find((member) => member.user_id === row.assignee_user_id)
    : undefined;
  const assigneeName = assignee
    ? [assignee.first_name, assignee.last_name].filter(Boolean).join(' ')
    : t('tasks.detail.assigneeUnknown');
  // "Encabezado: Nombre tarea + ID animal": automatic titles already carry the ID.
  const title =
    row.animal_control_id && !row.title.includes(row.animal_control_id)
      ? `${row.title} ${row.animal_control_id}`
      : row.title;
  const open = row.status === 'OPEN';
  const deletable = open && row.source === 'MANUAL';
  const completable = canComplete(row, can('EVENTS_RECORD'));

  const done = (message: string) => {
    snackbar.show({ kind: 'success', message });
    navigate(TASKS_PATH);
  };
  const failed = () => snackbar.show({ kind: 'error', message: t('tasks.detail.error') });

  return (
    <TaskScreen title={title}>
      <DataAsOf
        at={task.asOf}
        failed={task.unreachable}
        needsSignal={deletable || completable ? t('offline.needs.tasks') : undefined}
      />
      {!open && <Banner tone="info">{t('tasks.detail.closed')}</Banner>}
      <dl className="flex flex-col gap-4">
        <Fact label={t('tasks.detail.date')}>{toDisplay(row.due_date)}</Fact>
        {row.frequency !== 'ONCE' && (
          <Fact label={t('tasks.detail.frequency')}>{t(`tasks.frequency.${row.frequency}`)}</Fact>
        )}
        {row.source === 'MANUAL' && row.category && (
          <Fact label={t('tasks.detail.category')}>{t(`tasks.category.${row.category}`)}</Fact>
        )}
        {row.animal_id && (
          <Fact label={t('tasks.detail.animal')}>
            <Link to={`/vacas/${row.animal_id}`} className="text-primary underline">
              {row.animal_control_id ?? t('tasks.detail.animal')}
            </Link>
          </Fact>
        )}
        {row.assignee_user_id && <Fact label={t('tasks.detail.assignee')}>{assigneeName}</Fact>}
        {row.notes && (
          <Fact label={t('tasks.detail.notes')}>
            <span className="whitespace-pre-line">{row.notes}</span>
          </Fact>
        )}
      </dl>
      {open && row.kind === 'MISSING_SINIIGA' && <MissingSiniigaList />}
      {row.kind === 'SINIIGA_TRANSFER_UPDATE' && (
        <a
          href={links.support}
          target="_blank"
          rel="noopener noreferrer"
          className="self-start text-primary underline type-body-md"
        >
          {t('siniiga.transfer.support')}
        </a>
      )}
      {(deletable || completable) && (
        <div className="grid auto-cols-fr grid-flow-col gap-3">
          {deletable && (
            <SignalButton
              variant="danger"
              size="lg"
              leadingIcon={iconTrash}
              fullWidth
              onClick={() => setConfirming(true)}
            >
              {t('tasks.detail.delete')}
            </SignalButton>
          )}
          {completable && (
            <SignalButton
              variant="success"
              size="lg"
              leadingIcon={iconCalendarCheck}
              fullWidth
              loading={complete.isPending}
              onClick={() =>
                complete.mutate(row.id, {
                  onSuccess: () => done(t('tasks.detail.completed')),
                  onError: failed,
                })
              }
            >
              {t('tasks.detail.complete')}
            </SignalButton>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('tasks.detail.confirmTitle')}
        description={t('tasks.detail.confirmBody', { title: row.title })}
        confirmLabel={t('tasks.detail.delete')}
        cancelLabel={t('tasks.detail.cancel')}
        danger
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(row.id, {
            onSuccess: () => {
              setConfirming(false);
              done(t('tasks.detail.deleted'));
            },
            onError: () => {
              setConfirming(false);
              failed();
            },
          })
        }
      />
    </TaskScreen>
  );
}
