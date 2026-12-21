import { format } from 'date-fns';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useActiveRanch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { cx, focusRing } from '../../ui/cx';
import { toDisplay } from '../../ui/dates';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import { ApiError } from '../animals/list/api';
import { useEventText } from '../animals/profile/eventText';
import { type Decision, type PendingDeletion, useDecideDeletion, usePendingDeletions } from './api';

const profilePath = (id: string) => `/vacas/${id}`;

/**
 * Solicitudes de eliminación: the bitácora events members without "Eliminar vacas" asked to
 * delete. Whoever holds that right approves (the event is deleted and the animal re-projected) or
 * rejects (the event stays). The DELETION_REVIEW task opens this page. No frame is drawn for it:
 * a centred column of cards, as the other config lists.
 */
export function DeletionRequestsPage() {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  const allowed = can('ANIMALS_DELETE');
  const requests = usePendingDeletions(allowed);
  const decide = useDecideDeletion();
  const { show } = useSnackbar();
  const [asked, setAsked] = useState<{ request: PendingDeletion; decision: Decision } | null>(null);

  if (!allowed) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
        <Banner tone="error">{t('users.errors.permission_denied')}</Banner>
      </div>
    );
  }

  const confirm = () => {
    if (!asked) return;
    const { request, decision } = asked;
    decide.mutate(
      { id: request.id, decision },
      {
        onSuccess: () => {
          setAsked(null);
          show(
            decision === 'approve'
              ? { kind: 'deleted', message: t('deletionRequests.approved') }
              : { kind: 'success', message: t('deletionRequests.rejected') },
          );
        },
        onError: (error) => {
          setAsked(null);
          const code = error instanceof ApiError ? error.code : '';
          const message =
            code === 'request_closed' || code === 'request_not_found'
              ? t('deletionRequests.closed')
              : code === 'animal_removed'
                ? t('deletionRequests.animalRemoved')
                : t('deletionRequests.error');
          show({ kind: 'error', message });
        },
      },
    );
  };

  const animalName = (request: PendingDeletion) =>
    `${t(`deletionRequests.nouns.${request.animal_kind}`)} ${request.animal_control_id}`;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="ramp-page-title text-primary">{t('deletionRequests.title')}</h1>
        <p className="text-secondary-text type-body-md">{t('deletionRequests.intro')}</p>
      </header>

      {requests.isPending && (
        <div className="flex justify-center p-8">
          <Spinner size={32} />
        </div>
      )}
      {requests.isError && (
        <Banner tone="error" title={t('deletionRequests.loadError')}>
          <Button size="sm" variant="outline" onClick={() => void requests.refetch()}>
            {t('users.retry')}
          </Button>
        </Banner>
      )}
      {requests.data?.length === 0 && <Banner tone="info">{t('deletionRequests.empty')}</Banner>}

      {requests.data && requests.data.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label={t('deletionRequests.title')}>
          {requests.data.map((request) => (
            <li key={request.id}>
              <RequestCard
                request={request}
                animal={animalName(request)}
                onDecide={(decision) => setAsked({ request, decision })}
              />
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={asked !== null}
        onOpenChange={(open) => {
          if (!open && !decide.isPending) setAsked(null);
        }}
        title={
          asked?.decision === 'approve'
            ? t('deletionRequests.approveTitle')
            : t('deletionRequests.rejectTitle')
        }
        description={
          asked
            ? t(
                asked.decision === 'approve'
                  ? 'deletionRequests.approveBody'
                  : 'deletionRequests.rejectBody',
                { animal: animalName(asked.request) },
              )
            : ''
        }
        confirmLabel={
          asked?.decision === 'approve'
            ? t('deletionRequests.approveConfirm')
            : t('deletionRequests.rejectConfirm')
        }
        onConfirm={confirm}
        danger={asked?.decision === 'approve'}
        loading={decide.isPending}
      />
    </div>
  );
}

function RequestCard({
  request,
  animal,
  onDecide,
}: {
  request: PendingDeletion;
  animal: string;
  onDecide: (decision: Decision) => void;
}) {
  const { t } = useTranslation();
  const text = useEventText();
  const date = format(new Date(request.created_at), 'dd/MM/yyyy');
  return (
    <Card>
      <Link
        to={profilePath(request.animal_id)}
        className={cx(
          'self-start rounded-sm text-primary type-title-sm hover:underline',
          focusRing,
        )}
      >
        {animal}
      </Link>
      <p className="text-primary-text type-body-md">
        {t('deletionRequests.eventOn', {
          event: text(request.event),
          date: toDisplay(request.event.occurred_on),
        })}
      </p>
      <p className="text-secondary-text type-body-sm">
        {request.requested_by_name
          ? t('deletionRequests.requestedBy', { name: request.requested_by_name, date })
          : t('deletionRequests.requestedOn', { date })}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => onDecide('reject')}>
          {t('deletionRequests.reject')}
        </Button>
        <Button size="sm" onClick={() => onDecide('approve')}>
          {t('deletionRequests.approve')}
        </Button>
      </div>
    </Card>
  );
}
