import { useTranslation } from 'react-i18next';

import { useSupportLinks } from '../../../app/support';
import { Card } from '../../../ui/Card';
import { cx } from '../../../ui/cx';
import { buttonClass } from '../../../ui/buttonStyles';
import { iconAnimals, iconCreditCard, iconLock, iconMessage } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';

const MODULES = [
  { id: 'finance', icon: iconCreditCard },
  { id: 'genetics', icon: iconAnimals },
] as const;

/** Avanzados: paid modules that aren't built, so each tile is locked and asks on WhatsApp.
 * Smart devices come back once we know which ones have an API (founder, 2026-12-22). */
export function AdvancedReports() {
  const { t } = useTranslation();
  const links = useSupportLinks();
  return (
    <ul className="grid gap-4 lg:grid-cols-2">
      {MODULES.map(({ id, icon }) => (
        <li key={id}>
          <Card className="h-full">
            <div className="flex items-center gap-3">
              <Icon icon={icon} size={32} className="shrink-0 text-primary" />
              <h2 className="text-primary ramp-card-title">{t(`reports.advanced.${id}.title`)}</h2>
            </div>
            <p className="type-body-md">{t(`reports.advanced.${id}.body`)}</p>
            <p className="mt-auto inline-flex items-center gap-2 self-start rounded-moon-i-xs bg-secondary-background px-2 py-1 type-label-sm">
              <Icon icon={iconLock} size={16} />
              {t('reports.advanced.locked')}
            </p>
            <a
              href={links.feature(t(`reports.advanced.${id}.title`))}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('fakeDoor.cta')}: ${t(`reports.advanced.${id}.title`)}`}
              className={cx(
                buttonClass('success'),
                'h-control-md gap-2 self-start px-4 type-label-md',
              )}
            >
              <Icon icon={iconMessage} size={20} />
              {t('fakeDoor.cta')}
            </a>
          </Card>
        </li>
      ))}
    </ul>
  );
}
