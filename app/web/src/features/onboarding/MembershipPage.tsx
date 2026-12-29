import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import { HOME_PATH } from '../../app/navigation';
import { useSupportLinks } from '../../app/support';
import { buttonClass } from '../../ui/buttonStyles';
import { Card } from '../../ui/Card';
import { cx, focusRing } from '../../ui/cx';
import { Illustration } from '../../ui/icons/Illustration';
import { OFFER_CODE } from './paths';
import { PlanCard, type Plan } from './PlanCard';

/**
 * /membresia (V 2951-8498), a stub until `plans-billing` decides how farmers pay: each price opens
 * WhatsApp with the plan, and the code of whoever came from the offer (`?oferta=1`), typed in.
 */
export function MembershipPage() {
  const { t } = useTranslation();
  const links = useSupportLinks();
  const [params] = useSearchParams();
  const code = params.get('oferta') === '1' ? OFFER_CODE : null;

  const hrefFor = (plan: Plan) => {
    const name = t(`onboarding.membership.${plan}`);
    return links.paymentFor(
      code
        ? t('onboarding.membership.noteCode', { plan: name, code })
        : t('onboarding.membership.note', { plan: name }),
    );
  };

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 text-center">
      <h1 className="text-primary ramp-page-title">{t('onboarding.membership.title')}</h1>
      {code && (
        <p className="text-primary type-body-md">
          {t('onboarding.membership.code')}
          <strong className="block py-1 ramp-page-title">{code}</strong>
        </p>
      )}
      <PlanCard hrefFor={hrefFor} />
      <Card className="items-center">
        <p className="type-body-md">{t('onboarding.membership.help')}</p>
        <a
          href={links.payment}
          target="_blank"
          rel="noreferrer"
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
