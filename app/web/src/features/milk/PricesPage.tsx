import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router-dom';

import { track } from '../../analytics/mixpanel';
import { useBackTo } from '../../app/backTo';
import { useActiveRanch } from '../../app/useActiveRanch';
import { DataAsOf } from '../../offline/DataAsOf';
import { isRefused } from '../../offline/errors';
import { NeedsSignal } from '../../offline/NeedsSignal';
import { NotOnDevice } from '../../offline/NotOnDevice';
import { SignalButton } from '../../offline/SignalButton';
import { useOnline } from '../../offline/useOnline';
import { Banner } from '../../ui/Banner';
import { BottomSheet } from '../../ui/BottomSheet';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { cx, focusRing } from '../../ui/cx';
import { DataTable } from '../../ui/DataTable';
import { DateField } from '../../ui/DateField';
import { todayIso, toDisplay } from '../../ui/dates';
import { iconArrowLeft, iconPencil, iconPlus, iconTrash } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';
import { NumberField } from '../../ui/NumberField';
import { useSnackbar } from '../../ui/useSnackbar';
import { ApiError } from '../animals/list/api';
import { formatPrice, MAX_PRICE, overMax } from './format';
import { MILK_PATH } from './paths';
import {
  useDeletePrice,
  useMilkPrices,
  useSavePrice,
  type MilkPrice,
  type PriceDraft,
} from './prices';

const KNOWN_ERRORS = ['date_in_future', 'price_date_taken', 'milk_price_not_found'];

/** "Precio de la leche": what the ranch is paid per litre over time, newest first. Only for who
 * may see the ranch's money; anyone else who types the address goes back to the milk section. */
export function PricesPage() {
  const { can } = useActiveRanch();
  return can('FINANCES') ? <PriceLog /> : <Navigate to={MILK_PATH} replace />;
}

function PriceLog() {
  const { t } = useTranslation();
  const opened = useBackTo();
  const snackbar = useSnackbar();
  const online = useOnline();
  const prices = useMilkPrices();
  const save = useSavePrice();
  const remove = useDeletePrice();
  const [draft, setDraft] = useState<PriceDraft | null>(null);
  const [deleting, setDeleting] = useState<MilkPrice | null>(null);
  // Another price already on the picked day: adding updates it, as on the server; moving onto it
  // is refused.
  const sameDay = prices.data?.find(
    (price) => price.effective_on === draft?.date && price.id !== draft.original?.id,
  );
  const tooMuch = draft !== null && overMax(draft.price, MAX_PRICE);
  const ready =
    draft !== null &&
    draft.date !== '' &&
    draft.price !== '' &&
    Number.isFinite(Number(draft.price)) &&
    !tooMuch &&
    !(draft.original && sameDay);

  const errorText = (error: unknown) => {
    const code = error instanceof ApiError ? error.code : '';
    return KNOWN_ERRORS.includes(code) ? t(`milk.price.errors.${code}`) : t('milk.errors.save');
  };

  const submit = () => {
    if (!draft || !ready || !online || save.isPending) return;
    save.mutate(draft, {
      onSuccess: (price) => {
        track('Action > Milk Price update', { edited: Boolean(draft.original ?? sameDay) });
        snackbar.show({
          message: t(draft.original ? 'milk.price.updated' : 'milk.price.added', {
            price: formatPrice(price.price_per_liter),
            date: toDisplay(price.effective_on),
          }),
        });
        setDraft(null);
      },
      onError: (error) => snackbar.show({ kind: 'error', message: errorText(error) }),
    });
  };

  const confirmDelete = () => {
    if (!deleting) return;
    const gone = () => {
      snackbar.show({
        kind: 'deleted',
        message: t('milk.price.deleted', { date: toDisplay(deleting.effective_on) }),
      });
      setDeleting(null);
    };
    remove.mutate(deleting.id, {
      onSuccess: gone,
      // Already deleted on another device: the row is gone either way.
      onError: (error) =>
        error instanceof ApiError && error.code === 'milk_price_not_found'
          ? gone()
          : snackbar.show({ kind: 'error', message: t('milk.errors.save') }),
    });
  };

  const disabledReason = online ? undefined : t('offline.needsSignal');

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
        <h1 className="type-title-md">{t('milk.price.title')}</h1>
      </header>
      {prices.data && !isRefused(prices) && (
        <DataAsOf
          at={prices.dataUpdatedAt}
          failed={prices.isRefetchError}
          needsSignal={t('milk.price.needsSignal')}
        />
      )}
      {prices.isPaused && !prices.data ? (
        <NotOnDevice />
      ) : prices.isError && (!prices.data || isRefused(prices)) ? (
        <Banner tone="error">{t('milk.price.errors.load')}</Banner>
      ) : (
        <DataTable<MilkPrice>
          label={t('milk.price.title')}
          rows={prices.data ?? []}
          loading={prices.isPending}
          keepPage
          getRowId={(price) => price.id}
          getRowLabel={(price) => toDisplay(price.effective_on)}
          columns={[
            {
              key: 'date',
              header: t('milk.price.since'),
              cell: (price) => toDisplay(price.effective_on),
            },
            {
              key: 'price',
              header: t('milk.price.price'),
              align: 'right',
              cell: (price) =>
                t('milk.price.perLiter', { price: formatPrice(price.price_per_liter) }),
            },
          ]}
          rowActions={[
            {
              label: t('milk.log.edit'),
              icon: iconPencil,
              disabledReason,
              onClick: (price) =>
                setDraft({
                  original: price,
                  date: price.effective_on,
                  price: String(Number(price.price_per_liter)),
                }),
            },
            {
              label: t('milk.log.delete'),
              icon: iconTrash,
              disabledReason,
              onClick: setDeleting,
            },
          ]}
          empty={<p className="p-4 text-center type-body-sm">{t('milk.price.empty')}</p>}
        />
      )}
      <SignalButton
        leadingIcon={iconPlus}
        onClick={() => setDraft({ date: todayIso(), price: '' })}
        fullWidth
      >
        {t('milk.price.add')}
      </SignalButton>
      <BottomSheet
        open={draft !== null}
        onOpenChange={(next) => !next && !save.isPending && setDraft(null)}
        title={t(draft?.original ? 'milk.price.editTitle' : 'milk.price.add')}
        footer={
          <>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={save.isPending}>
              {t('milk.log.cancel')}
            </Button>
            <SignalButton
              type="submit"
              form="milk-price"
              disabled={!ready}
              loading={save.isPending}
            >
              {t('milk.log.save')}
            </SignalButton>
          </>
        }
      >
        {draft && (
          <form
            id="milk-price"
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <DateField
              label={t('milk.price.since')}
              maxDate="today"
              value={draft.date}
              onChange={(date) => setDraft({ ...draft, date })}
              error={
                draft.original && sameDay ? t('milk.price.errors.price_date_taken') : undefined
              }
              hint={
                draft.original
                  ? undefined
                  : sameDay
                    ? t('milk.price.replaces', { price: formatPrice(sameDay.price_per_liter) })
                    : // Unread or stale list: that day may have a price, which saving replaces.
                      prices.isError || !prices.data
                      ? t('milk.price.mayReplace')
                      : undefined
              }
            />
            <NumberField
              label={t('milk.price.price')}
              placeholder="0.00"
              decimals={2}
              unit="$/L"
              value={draft.price}
              onChange={(price) => setDraft({ ...draft, price })}
              error={
                tooMuch ? t('milk.price.errors.max', { max: formatPrice(MAX_PRICE) }) : undefined
              }
            />
            <NeedsSignal />
          </form>
        )}
      </BottomSheet>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        title={t('milk.price.deleteTitle')}
        description={
          deleting
            ? t('milk.price.deleteBody', {
                price: formatPrice(deleting.price_per_liter),
                date: toDisplay(deleting.effective_on),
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
