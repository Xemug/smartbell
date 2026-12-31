import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';

import { readOpenedFrom } from '../../analytics/events';
import { track } from '../../analytics/mixpanel';
import { useTrackOpen } from '../../analytics/useTrackOpen';
import { HOME_PATH } from '../../app/navigation';
import { useSupportLinks } from '../../app/support';
import { buttonClass } from '../../ui/buttonStyles';
import { Card } from '../../ui/Card';
import { cx, focusRing } from '../../ui/cx';
import { Illustration } from '../../ui/icons/Illustration';
import { plansShown, useCheckout } from '../billing/useCheckout';
import { PlanBenefits } from './PlanBenefits';
import { PlanCard } from './PlanCard';

/** /membresia (V 2951-8498): the plans, paid by card or by WhatsApp, and where to cancel them. */
export function MembershipPage() {
  const { t } = useTranslation();
  const links = useSupportLinks();
  const checkout = useCheckout({ place: 'membership' });
  const { state } = useLocation();
  const plans = plansShown(checkout);
  useTrackOpen('Membership page viewed', plans && { ...plans, opened_from: readOpenedFrom(state) });
  const bought = checkout.phase.kind === 'pro' || checkout.phase.kind === 'activating';

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 text-center">
      <h1 className="text-primary ramp-page-title">
        {t(bought ? 'onboarding.membership.yours' : 'onboarding.membership.title')}
      </h1>
      <PlanCard checkout={checkout} />
      <PlanBenefits place="membership" />
      <Card className="items-center">
        <p className="type-body-md">{t('onboarding.membership.help')}</p>
        <a
          href={links.payment}
          target="_blank"
          rel="noreferrer"
          onClick={() => track('WhatsApp payment tapped', { place: 'membership' })}
          className={cx(buttonClass('success'), 'h-control-lg w-full px-5 type-label-lg')}
        >
          {t('onboarding.membership.whatsapp')}
        </a>
      </Card>
      <Illustration name="happy-cows" alt="" className="mx-auto h-28 w-auto" />
      <Link
        to={HOME_PATH}
        className={cx('mx-auto p-2 text-primary underline type-label-lg', focusRing)}
      >
        {t('onboarding.membership.back')}
      </Link>
    </div>
  );
}
