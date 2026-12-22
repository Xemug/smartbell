import { useTranslation } from 'react-i18next';

/** "Sin SINIIGA": marks an animal that lacks its national number (domain-model §7.7). */
export function SiniigaChip() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex w-fit items-center whitespace-nowrap rounded-moon-i-xs bg-warning-10 px-2 py-0.5 text-primary-text type-label-sm">
      {t('siniiga.missing')}
    </span>
  );
}
