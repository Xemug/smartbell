import { useTranslation } from 'react-i18next';

import { useSupportLinks } from '../../app/support';
import type { Plan } from '../billing/billing';

/** WhatsApp with the chosen plan typed in: how a farmer subscribes where a card can't be used. */
export function usePlanLink() {
  const { t } = useTranslation();
  const links = useSupportLinks();
  return (plan: Plan) =>
    links.paymentFor(t('onboarding.membership.note', { plan: t(`onboarding.membership.${plan}`) }));
}
