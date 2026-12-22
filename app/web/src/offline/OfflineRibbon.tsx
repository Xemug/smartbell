import { onlineManager } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { iconInfoCircle } from '../ui/icons/glyphs';
import { Icon } from '../ui/icons/Icon';

/** Whether the app has signal, as the offline queue sees it (TanStack's `onlineManager`). */
function useOnline() {
  return useSyncExternalStore(
    (listener) => onlineManager.subscribe(listener),
    () => onlineManager.isOnline(),
  );
}

/**
 * Under the top bar while there is no signal: says that what is recorded now is kept and sent
 * later. Hidden when online.
 */
export function OfflineRibbon() {
  const { t } = useTranslation();
  if (useOnline()) return null;
  return (
    // The page colour behind it: the tint alone is see-through, and the list scrolls under it.
    <div role="status" className="bg-primary-background">
      <div className="flex items-center gap-2 bg-warning-10 px-4 py-2 text-primary-text type-body-sm lg:px-6">
        <Icon icon={iconInfoCircle} size={20} className="shrink-0" />
        <span className="min-w-0">{t('offline.ribbon')}</span>
      </div>
    </div>
  );
}
