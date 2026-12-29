import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { useActiveRanch } from '../../app/useActiveRanch';
import { SignalButton } from '../../offline/SignalButton';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { cx, focusRing } from '../../ui/cx';
import { DateField } from '../../ui/DateField';
import { toDisplay } from '../../ui/dates';
import { Modal } from '../../ui/Modal';
import { Spinner } from '../../ui/Spinner';
import { useSnackbar } from '../../ui/useSnackbar';
import { CreateError } from '../animals/forms/api';
import { type IncomingTransfer, useAnswerTransfer, useIncomingTransfers } from './api';

/**
 * Solicitudes de SINIIGA: ranches that say they bought an animal this ranch still has active. The
 * Dueño confirms the sale (his animal is removed and the buyer gets the number) or says it wasn't
 * sold. The SINIIGA_TRANSFER task opens this page, laid out as the deletion requests are.
 */
export function SiniigaTransfersPage() {
  const { t } = useTranslation();
  const { can } = useActiveRanch();
  const allowed = can('SINIIGA');
  const requests = useIncomingTransfers(allowed);
  const answer = useAnswerTransfer();
  const { show } = useSnackbar();
  const [asked, setAsked] = useState<{ request: IncomingTransfer; sold: boolean } | null>(null);
  const [saleDate, setSaleDate] = useState('');

  if (!allowed) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
        <Banner tone="error">{t('users.errors.permission_denied')}</Banner>
      </div>
    );
  }

  const ask = (request: IncomingTransfer, sold: boolean) => {
    answer.reset();
    setSaleDate(request.sale_date);
    setAsked({ request, sold });
  };
  const close = () => {
    if (!answer.isPending) setAsked(null);
  };
  const send = () => {
    if (!asked || (asked.sold && !saleDate)) return;
    answer.mutate(
      { id: asked.request.id, saleDate: asked.sold ? saleDate : null },
      {
        onSuccess: () => {
          setAsked(null);
          show({
            kind: 'success',
            message: t(asked.sold ? 'siniiga.incoming.confirmed' : 'siniiga.incoming.declined'),
          });
        },
        onError: (error) => {
          // A date the API refused stays in the dialog, to be corrected.
          if (error instanceof CreateError && error.fields.length > 0) return;
          setAsked(null);
          const closed =
            error instanceof CreateError &&
            ['request_closed', 'request_not_found'].includes(error.code);
          show({
            kind: 'error',
            message: t(closed ? 'siniiga.incoming.closed' : 'siniiga.transfer.error'),
          });
        },
      },
    );
  };

  const animalName = (request: IncomingTransfer) =>
    `${t(`deletionRequests.nouns.${request.animal_kind}`)} ${request.animal_control_id}`;
  const names = asked
    ? {
        animal: animalName(asked.request),
        ranch: asked.request.ranch_name ?? t('siniiga.incoming.unnamed'),
      }
    : { animal: '', ranch: '' };
  const refused = answer.error instanceof CreateError ? answer.error.fields[0]?.msg : undefined;

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4">
      <header className="flex flex-col gap-1">
        <h1 className="ramp-page-title text-primary">{t('siniiga.incoming.title')}</h1>
        <p className="text-secondary-text type-body-md">{t('siniiga.incoming.intro')}</p>
      </header>

      {requests.isPending && (
        <div className="flex justify-center p-8">
          <Spinner size={32} />
        </div>
      )}
      {requests.isError && (
        <Banner tone="error" title={t('siniiga.incoming.loadError')}>
          <Button size="sm" variant="outline" onClick={() => void requests.refetch()}>
            {t('users.retry')}
          </Button>
        </Banner>
      )}
      {requests.data?.length === 0 && <Banner tone="info">{t('siniiga.incoming.empty')}</Banner>}

      {requests.data && requests.data.length > 0 && (
        <ul className="flex flex-col gap-3" aria-label={t('siniiga.incoming.title')}>
          {requests.data.map((request) => (
            <li key={request.id}>
              <Card>
                <Link
                  to={`/vacas/${request.animal_id}`}
                  className={cx(
                    'self-start rounded-sm text-primary type-title-sm hover:underline',
                    focusRing,
                  )}
                >
                  {animalName(request)}
                </Link>
                <p className="text-primary-text type-body-md">
                  {request.ranch_name
                    ? t('siniiga.incoming.bought', {
                        ranch: request.ranch_name,
                        date: toDisplay(request.sale_date),
                      })
                    : t('siniiga.incoming.boughtUnnamed', { date: toDisplay(request.sale_date) })}
                </p>
                {request.note && (
                  <p className="whitespace-pre-line break-words text-primary-text type-body-md">
                    {t('siniiga.incoming.note', { note: request.note })}
                  </p>
                )}
                <p className="text-secondary-text type-body-sm">{request.siniiga}</p>
                <div className="flex flex-wrap justify-end gap-2">
                  <SignalButton variant="outline" size="sm" onClick={() => ask(request, false)}>
                    {t('siniiga.incoming.decline')}
                  </SignalButton>
                  <SignalButton size="sm" onClick={() => ask(request, true)}>
                    {t('siniiga.incoming.confirm')}
                  </SignalButton>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={asked?.sold === true}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={t('siniiga.incoming.confirmTitle')}
        description={t('siniiga.incoming.confirmBody', names)}
        footer={
          <>
            <Button variant="outline" onClick={close} disabled={answer.isPending}>
              {t('ui.cancel')}
            </Button>
            <Button loading={answer.isPending} disabled={!saleDate} onClick={send}>
              {t('siniiga.incoming.confirmYes')}
            </Button>
          </>
        }
      >
        <DateField
          required
          maxDate="today"
          label={t('siniiga.transfer.saleDate')}
          value={saleDate}
          error={refused}
          onChange={setSaleDate}
        />
      </Modal>
      <ConfirmDialog
        open={asked?.sold === false}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={t('siniiga.incoming.declineTitle')}
        description={t('siniiga.incoming.declineBody', names)}
        confirmLabel={t('siniiga.incoming.declineYes')}
        loading={answer.isPending}
        onConfirm={send}
      />
    </div>
  );
}
