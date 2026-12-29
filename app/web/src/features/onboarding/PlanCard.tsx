import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { buttonClass } from '../../ui/buttonStyles';
import { Card } from '../../ui/Card';
import { cx } from '../../ui/cx';

export type Plan = 'monthly' | 'yearly';

/** The basic membership and its two prices: the App Store's in Mexico, as RevenueCat reads them
 * (2026-12-28). They are typed into the catalog until `plans-billing` reads them live. They are buttons, or links where `hrefFor` is given. */
export function PlanCard({
  onChoose,
  hrefFor,
}: {
  onChoose?: () => void;
  hrefFor?: (plan: Plan) => string;
}) {
  const { t } = useTranslation();
  const option = (plan: Plan): ReactNode => {
    const className = cx(
      buttonClass(plan === 'monthly' ? 'fill' : 'outline'),
      'h-control-lg w-full gap-1 px-5 type-label-lg',
    );
    const text = (
      <>
        <strong>{t(`onboarding.membership.${plan}Price`)}</strong>{' '}
        {t(`onboarding.membership.${plan}`)}
      </>
    );
    return hrefFor ? (
      <a href={hrefFor(plan)} target="_blank" rel="noreferrer" className={className}>
        {text}
      </a>
    ) : (
      <button type="button" onClick={onChoose} className={className}>
        {text}
      </button>
    );
  };
  return (
    <Card className="text-center">
      <h2 className="text-primary ramp-card-title">{t('onboarding.membership.plan')}</h2>
      <p className="type-body-md">{t('onboarding.membership.how')}</p>
      {option('monthly')}
      {option('yearly')}
      <p className="text-right italic text-error type-body-sm">
        {t('onboarding.membership.saving')}
      </p>
    </Card>
  );
}
