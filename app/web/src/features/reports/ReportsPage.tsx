import { useTranslation } from 'react-i18next';

import { Dashboard } from '../dashboard/Dashboard';
import { ReportOverview } from './overview/ReportOverview';

/** Reportes: what needs attention today, then the herd's report over a period. */
export function ReportsPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4">
      <h1 className="ramp-page-title text-primary">{t('reports.title')}</h1>
      <Dashboard />
      <ReportOverview />
    </div>
  );
}
