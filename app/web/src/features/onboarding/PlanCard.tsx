import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { Place } from '../../analytics/events';
import { track } from '../../analytics/mixpanel';
import { useSupportLinks } from '../../app/support';
import { useActiveRanch, type Ranch } from '../../app/useActiveRanch';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { buttonClass } from '../../ui/buttonStyles';
import { Card } from '../../ui/Card';
import { cx, focusRing } from '../../ui/cx';
import { Spinner } from '../../ui/Spinner';
import type { Plan, Prices } from '../billing/billing';
import { formatPrice, yearlySaving } from '../billing/money';
import type { Checkout } from '../billing/useCheckout';
import { usePlanLink } from './usePlanLink';

const PLANS: Plan[] = ['monthly', 'yearly'];
const variantOf = (plan: Plan) => (plan === 'monthly' ? 'fill' : 'outline');
const linkClass = cx('text-primary underline type-label-lg', focusRing);

const VIEWED = {
  monthly: 'View > Monthly Membership',
  yearly: 'View > Annual Membership',
} as const satisfies Record<Plan, string>;

/** The basic membership and how to pay for it: by card, at the prices RevenueCat gives, or by
 * WhatsApp without them. After paying, it says where the payment is. */
export function PlanCard({
  checkout,
  onWhatsApp,
}: {
  checkout: Checkout;
  /** Runs as a plan opens in WhatsApp. */
  onWhatsApp?: () => void;
}) {
  const { t } = useTranslation();
  const { activeRanch, setActiveRanch } = useActiveRanch();
  const { phase, paidHere, notice } = checkout;

  const body = ((): ReactNode => {
    switch (phase.kind) {
      case 'loading':
        return (
          <div
            role="status"
            aria-label={t('onboarding.membership.loading')}
            className="flex justify-center p-4"
          >
            <Spinner size={32} />
          </div>
        );
      case 'whatsapp':
        return <WhatsAppPlans place={checkout.place} onChoose={onWhatsApp} />;
      case 'notOwner':
        return (
          <>
            <p className="type-body-md">
              {t(`onboarding.membership.${phase.hasPro ? 'ownerHasIt' : 'ownerOnly'}`, {
                ranch: activeRanch.name,
              })}
            </p>
            {phase.own && <OwnRanch ranch={phase.own} onGo={setActiveRanch} />}
          </>
        );
      case 'ready':
        return <CardPlans prices={phase.prices} checkout={checkout} />;
      case 'checking':
        return (
          <div role="status" className="flex flex-col items-center gap-3">
            <Spinner size={32} />
            <p className="type-body-md">{t('onboarding.membership.checking')}</p>
          </div>
        );
      case 'unconfirmed':
        return (
          <>
            <Banner tone="warning" className="text-left">
              {t('onboarding.membership.unconfirmed')}
            </Banner>
            <div className="flex justify-center">
              <Spinner size={32} />
            </div>
            <SupportLink />
          </>
        );
      case 'activating':
        return (
          <>
            <div role="status" className="flex flex-col items-center gap-3">
              <Spinner size={32} />
              <p className="type-label-lg">{t('onboarding.membership.received')}</p>
              <p className="type-body-md">
                {t(`onboarding.membership.${phase.slow ? 'slow' : 'activating'}`)}
              </p>
            </div>
            {phase.slow && <SupportLink />}
          </>
        );
      case 'pro':
        return (
          <>
            <div role="status">
              <Banner tone="success" className="text-left">
                {t(`onboarding.membership.${paidHere ? 'activated' : 'active'}`)}
              </Banner>
            </div>
            {phase.manageUrl && (
              // Not a link: Clarity records the address of any link clicked, and this one may open
              // the customer's own billing page.
              <button
                type="button"
                className={linkClass}
                onClick={() => window.open(phase.manageUrl ?? '', '_blank', 'noopener,noreferrer')}
              >
                {t('onboarding.membership.manage')}
              </button>
            )}
          </>
        );
    }
  })();

  return (
    <Card className="text-center">
      <h2 className="text-primary ramp-card-title">{t('onboarding.membership.plan')}</h2>
      {notice && (phase.kind === 'ready' || phase.kind === 'whatsapp') && (
        <Banner
          tone={notice === 'closed' || notice === 'notFound' ? 'info' : 'warning'}
          className="text-left"
        >
          <span role={notice === 'closed' || notice === 'notFound' ? 'status' : undefined}>
            {t(`onboarding.membership.notice.${notice}`)}
          </span>
        </Banner>
      )}
      {body}
    </Card>
  );
}

/** They own another ranch, so the membership is theirs to buy there. */
function OwnRanch({ ranch, onGo }: { ranch: Ranch; onGo: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="type-body-md">{t('onboarding.membership.ownRanch', { ranch: ranch.name })}</p>
      <Button size="lg" fullWidth onClick={() => onGo(ranch.id)}>
        {t('onboarding.membership.goToRanch', { ranch: ranch.name })}
      </Button>
    </>
  );
}

function SupportLink() {
  const { t } = useTranslation();
  const links = useSupportLinks();
  return (
    <a href={links.support} target="_blank" rel="noreferrer" className={linkClass}>
      {t('onboarding.membership.whatsapp')}
    </a>
  );
}

/** No prices here: they only come from RevenueCat, and support says them in the chat. */
function WhatsAppPlans({ place, onChoose }: { place: Place; onChoose?: () => void }) {
  const { t } = useTranslation();
  const hrefFor = usePlanLink();
  return (
    <>
      <p className="type-body-md">{t('onboarding.membership.how')}</p>
      {PLANS.map((plan) => (
        <a
          key={plan}
          href={hrefFor(plan)}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            track(VIEWED[plan], { place, pay_by: 'whatsapp' });
            onChoose?.();
          }}
          className={cx(buttonClass(variantOf(plan)), 'h-control-lg w-full px-5 type-label-lg')}
        >
          {t(`onboarding.membership.${plan}`)}
        </a>
      ))}
    </>
  );
}

function CardPlans({ prices, checkout }: { prices: Prices; checkout: Checkout }) {
  const { t, i18n } = useTranslation();
  const saving = yearlySaving(prices);
  return (
    <>
      <p className="type-body-md">{t('onboarding.membership.howCard')}</p>
      {PLANS.map((plan) => (
        <Button
          key={plan}
          variant={variantOf(plan)}
          size="lg"
          fullWidth
          loading={checkout.buying === plan}
          disabled={checkout.buying !== null}
          onClick={() => {
            track(VIEWED[plan], { place: checkout.place, pay_by: 'card' });
            checkout.choose(plan);
          }}
        >
          <span>
            <strong>{formatPrice(prices[plan], i18n.language)}</strong>{' '}
            {t(`onboarding.membership.${plan}`)}
          </span>
        </Button>
      ))}
      {saving && (
        <p className="text-right italic text-error type-body-sm">
          {t('onboarding.membership.saving', { amount: formatPrice(saving, i18n.language) })}
        </p>
      )}
      <p className="text-secondary-text type-body-sm">{t('onboarding.membership.renews')}</p>
    </>
  );
}
