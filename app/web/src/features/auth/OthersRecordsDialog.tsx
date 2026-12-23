import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { useAuth } from './useAuth';

/**
 * Asked before an account opens on a device that holds someone else's unsent records: go back and
 * keep them, or open it and delete them. The phone is shared, so it never says whose they are, nor
 * what. `onLeft` runs once going back has signed the user out.
 */
export function OthersRecordsDialog({ onLeft }: { onLeft?: () => void }) {
  const { t } = useTranslation();
  const { state, signOut, deleteOthersRecords } = useAuth();
  const [leaving, setLeaving] = useState(false);
  if (state.status !== 'othersRecords') return null;

  const goBack = () => {
    setLeaving(true);
    signOut().then(onLeft, () => setLeaving(false));
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={goBack}
      danger
      loading={leaving}
      title={t('auth.othersRecords.title')}
      description={t('auth.othersRecords.body', { count: state.count })}
      cancelLabel={t('auth.othersRecords.back')}
      confirmLabel={t('auth.othersRecords.confirm', { count: state.count })}
      onConfirm={deleteOthersRecords}
    />
  );
}
