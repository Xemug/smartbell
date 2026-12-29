import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';

import { HOME_PATH } from '../../app/navigation';
import { Button } from '../../ui/Button';
import { Illustration } from '../../ui/icons/Illustration';
import { Spinner } from '../../ui/Spinner';
import { useMarkOfferSeen, useOnboarding } from './api';
import { MEMBERSHIP_WITH_OFFER, OFFER_CODE } from './paths';
import { PlanCard } from './PlanCard';

/** /oferta (V 2901-6385): half off the first year, shown once after the first cow. Whoever has
 * answered it, or has nothing to be offered, goes home. */
export function OfferPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const status = useOnboarding();
  const seen = useMarkOfferSeen();

  // A kept answer may be from before the first cow: wait for the server's.
  if (!status.isFetchedAfterMount && !status.isPaused) {
    return (
      <div className="flex justify-center p-8">
        <Spinner size={32} />
      </div>
    );
  }
  if (status.data?.step !== 'OFFER') return <Navigate to={HOME_PATH} replace />;

  // The farmer moves on at once; the answer is saved behind them.
  const leave = (to: string) => {
    navigate(to, { replace: true });
    seen.mutate();
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 text-center">
      <h1 className="sr-only">{t('onboarding.offer.title')}</h1>
      <p className="text-primary type-body-md">
        {t('onboarding.offer.lead')}
        <strong className="block py-1 ramp-page-title">{OFFER_CODE}</strong>
        {t('onboarding.offer.tail')}
      </p>
      <PlanCard onChoose={() => leave(MEMBERSHIP_WITH_OFFER)} />
      <Illustration name="happy-cows" alt="" className="mx-auto h-28 w-auto" />
      <Button
        variant="ghost"
        size="lg"
        fullWidth
        className="underline"
        onClick={() => leave(HOME_PATH)}
      >
        {t('onboarding.offer.skip')}
      </Button>
    </div>
  );
}
