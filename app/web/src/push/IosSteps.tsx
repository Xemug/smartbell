import { useTranslation } from 'react-i18next';

import { iconBell, iconPlusCircle, iconUpload } from '../ui/icons/glyphs';
import { Icon } from '../ui/icons/Icon';

const steps = [
  { key: 'share', icon: iconUpload },
  { key: 'add', icon: iconPlusCircle },
  { key: 'open', icon: iconBell },
] as const;

/** How to put the app on an iPhone's Home Screen, which it needs before it can get push. */
export function IosSteps() {
  const { t } = useTranslation();
  return (
    <ol className="flex flex-col gap-2">
      {steps.map((step, i) => (
        <li key={step.key} className="flex items-center gap-3 type-body-md">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-background text-primary">
            <Icon icon={step.icon} size={20} />
          </span>
          <span>
            {i + 1}. {t(`push.ios.${step.key}`)}
          </span>
        </li>
      ))}
    </ol>
  );
}
