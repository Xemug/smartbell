import { useTranslation } from 'react-i18next';

import { Card } from '../../../ui/Card';
import { iconAnimals, iconBell, iconCreditCard, iconLock } from '../../../ui/icons/glyphs';
import { Icon } from '../../../ui/icons/Icon';

const MODULES = [
  { id: 'finance', icon: iconCreditCard },
  { id: 'tags', icon: iconBell },
  { id: 'genetics', icon: iconAnimals },
] as const;

/** Avanzados: paid modules that aren't built, so each tile is locked and opens nothing. */
export function AdvancedReports() {
  const { t } = useTranslation();
  return (
    <ul className="grid gap-4 lg:grid-cols-3">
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
          </Card>
        </li>
      ))}
    </ul>
  );
}
