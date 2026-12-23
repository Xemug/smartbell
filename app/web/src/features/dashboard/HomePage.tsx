import { useTranslation } from 'react-i18next';

import { Dashboard } from './Dashboard';

/** Inicio, the first screen: what needs attention today. Analysis over a period is in Reportes. */
export function HomePage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4">
      <h1 className="ramp-page-title text-primary">{t('nav.inicio')}</h1>
      <Dashboard />
    </div>
  );
}
