import { useTranslation } from 'react-i18next';

import type { Place } from '../../analytics/events';
import { track } from '../../analytics/mixpanel';
import { demoUrl } from '../../app/config';
import { buttonClass } from '../../ui/buttonStyles';
import { Card } from '../../ui/Card';
import { cx } from '../../ui/cx';
import { iconCalendar, iconCheck } from '../../ui/icons/glyphs';
import { Icon } from '../../ui/icons/Icon';

/** The live app's list, with only what this app already does: it has no milk per group, so no
 * "caídas de producción en grupos". Extra ranches are ours: that one is behind the plan. */
const BENEFITS = ['team', 'ranches', 'reminders', 'reports', 'support'] as const;

/** What the membership includes, and a demo for whoever wants to see it first. */
export function PlanBenefits({ place }: { place: Place }) {
  const { t } = useTranslation();
  return (
    <Card>
      <h2 className="text-center text-primary ramp-card-title">
        {t('onboarding.membership.includes')}
      </h2>
      <ul className="flex flex-col gap-2 text-left type-body-md">
        {BENEFITS.map((benefit) => (
          <li key={benefit} className="flex items-start gap-2">
            <Icon icon={iconCheck} size={20} className="shrink-0 text-primary" />
            {t(`onboarding.membership.benefits.${benefit}`)}
          </li>
        ))}
      </ul>
      <a
        href={demoUrl}
        target="_blank"
        rel="noreferrer"
        onClick={() => track('Schedule call membership onboarding', { place })}
        className={cx(buttonClass('outline'), 'h-control-lg w-full gap-2 px-5 type-label-lg')}
      >
        <Icon icon={iconCalendar} size={20} />
        {t('onboarding.membership.demo')}
      </a>
    </Card>
  );
}
