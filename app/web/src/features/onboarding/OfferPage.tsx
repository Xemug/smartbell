import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router-dom';

import { track } from '../../analytics/mixpanel';
import { useTrackOpen } from '../../analytics/useTrackOpen';
import { HOME_PATH } from '../../app/navigation';
import { useSupportLinks } from '../../app/support';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { cx, focusRing } from '../../ui/cx';
import { Illustration } from '../../ui/icons/Illustration';
import { Spinner } from '../../ui/Spinner';
import { plansShown, useCheckout } from '../billing/useCheckout';
import { useMarkOfferSeen, useOnboarding } from './api';
import { PlanBenefits } from './PlanBenefits';
import { PlanCard } from './PlanCard';

/** /oferta (V 2901-6385): the membership, offered once after the first cow. The frame's 50% off and
 * its code are left out: nobody honours them. Whoever has answered, or has a plan, goes home;
 * whoever pays here stays to see it work. Closing the checkout is no answer. */
export function OfferPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const status = useOnboarding();
  const seen = useMarkOfferSeen();
  const links = useSupportLinks();
  const checkout = useCheckout({ place: 'offer', onPaid: () => seen.mutate() });
  // A kept answer may be from before the first cow: wait for the server's.
  const waiting = !status.isFetchedAfterMount && !status.isPaused;
  const offered = !waiting && !checkout.paidHere && status.data?.step === 'OFFER';
  useTrackOpen('onboarding_paywall_loaded', offered ? plansShown(checkout) : null);

  // Before the step: paying ends the offer, and the farmer is still owed what came of it.
  if (checkout.paidHere) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 text-center">
        <h1 className="text-primary ramp-page-title">{t('onboarding.membership.yours')}</h1>
        <PlanCard checkout={checkout} />
        <Illustration name="happy-cows" alt="" className="mx-auto h-28 w-auto" />
        <Link
          to={HOME_PATH}
          replace
          className={cx('mx-auto p-2 text-primary underline type-label-lg', focusRing)}
        >
          {t('onboarding.congrats.continue')}
        </Link>
      </div>
    );
  }

  if (waiting) {
    return (
      <div className="flex justify-center p-8">
        <Spinner size={32} />
      </div>
    );
  }
  // While a checkout is open the page stays: the API may know of the payment before the SDK answers.
  if (status.data?.step !== 'OFFER' && checkout.buying === null) {
    // Only the server's own answer ends the offer. Unread, it says so: nothing leads back here.
    if (status.isFetchedAfterMount && status.isSuccess) return <Navigate to={HOME_PATH} replace />;
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 text-center">
        <Banner tone="error">
          {t(status.isPaused ? 'onboarding.offer.needsSignal' : 'onboarding.offer.loadError')}{' '}
          <button type="button" className="underline" onClick={() => void status.refetch()}>
            {t('auth.retry')}
          </button>
        </Banner>
        <Link
          to={HOME_PATH}
          className={cx('mx-auto p-2 text-primary underline type-label-lg', focusRing)}
        >
          {t('onboarding.congrats.continue')}
        </Link>
      </div>
    );
  }

  // The farmer moves on at once; the answer is saved behind them.
  const leave = () => {
    navigate(HOME_PATH, { replace: true });
    seen.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 text-center">
      <h1 className="text-primary ramp-page-title">{t('onboarding.offer.title')}</h1>
      <p className="text-primary type-body-md">{t('onboarding.offer.lead')}</p>
      <PlanCard checkout={checkout} onWhatsApp={leave} />
      {checkout.phase.kind === 'ready' && (
        <a
          href={links.payment}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            track('WhatsApp payment tapped', { place: 'offer' });
            leave();
          }}
          className={cx('mx-auto p-2 text-primary underline type-label-lg', focusRing)}
        >
          {t('onboarding.membership.otherPayment')}
        </a>
      )}
      <PlanBenefits place="offer" />
      <Illustration name="happy-cows" alt="" className="mx-auto h-28 w-auto" />
      <Button variant="ghost" size="lg" fullWidth className="underline" onClick={leave}>
        {t('onboarding.offer.skip')}
      </Button>
    </div>
  );
}
