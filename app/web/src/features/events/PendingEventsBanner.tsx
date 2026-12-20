import { useMutationState } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { Banner } from '../../ui/Banner';
import { iconClock } from '../../ui/icons/glyphs';
import { recordEventWrite, type RecordEventVars } from './recordEventWrite';

/** Events recorded for this animal that are still in the offline queue, so the user sees them
 * before they reach the bitácora. */
export function PendingEventsBanner({ animalId }: { animalId: string }) {
  const { t } = useTranslation();
  const pending = useMutationState({
    filters: { mutationKey: [recordEventWrite.key], status: 'pending' },
    select: (mutation) => mutation.state.variables as RecordEventVars,
  }).filter((vars) => vars.animalId === animalId);
  if (!pending.length) return null;
  const list = pending.map((vars) => t(`events.kinds.${vars.recorded}`)).join(', ');
  return (
    <Banner tone="info" icon={iconClock}>
      {t('offline.profilePending', { count: pending.length, list })}
    </Banner>
  );
}
