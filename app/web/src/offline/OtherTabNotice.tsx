import { useTranslation } from 'react-i18next';

import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import type { TabPlace } from './tabs';

/** Stands in for the app while another tab runs it (tabs.ts). `holding`: this tab has the only copy
 * of some records. */
export function OtherTabNotice({
  place,
  holding,
  onTake,
}: {
  place: TabPlace;
  holding: boolean;
  onTake: () => void;
}) {
  const { t } = useTranslation();
  const body = holding ? 'holding' : place === 'unsaved' ? 'unsaved' : 'body';
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-4">
      <div role="status">
        <EmptyState
          title={t('offline.otherTab.title')}
          description={t(`offline.otherTab.${body}`)}
        />
      </div>
      <Button loading={place === 'taking'} onClick={onTake}>
        {t('offline.otherTab.use')}
      </Button>
    </main>
  );
}
