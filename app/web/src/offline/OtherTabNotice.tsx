import { useTranslation } from 'react-i18next';

import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import type { TabPlace } from './tabs';

/** Stands in for the app while another tab runs it (tabs.ts). */
export function OtherTabNotice({ place, onTake }: { place: TabPlace; onTake: () => void }) {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-4">
      <div role="status">
        <EmptyState
          title={t('offline.otherTab.title')}
          description={t(
            place === 'unsaved' ? 'offline.otherTab.unsaved' : 'offline.otherTab.body',
          )}
        />
      </div>
      <Button loading={place === 'taking'} onClick={onTake}>
        {t('offline.otherTab.use')}
      </Button>
    </main>
  );
}
