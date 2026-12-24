import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ConfirmDialog } from '../ui/ConfirmDialog';
import { getQueueOwner } from './owner';
import { useRefusedWrites } from './refused';
import { usePendingWrites } from './usePendingWrites';

/**
 * Signing out on purpose drops what the device still holds for this account: the writes not yet sent
 * and the refused list (src/features/auth/AuthProvider.tsx). So `request` signs out at once when there
 * is nothing to lose, and otherwise asks first; render `dialog` next to the trigger. A sign-out the
 * user didn't choose (a revoked session) can't ask, so it keeps both for the same account. So does one
 * from the session-error screen: no account is open there, so nothing is lost and it doesn't ask.
 */
export function useGuardedSignOut(signOut: () => void) {
  const { t } = useTranslation();
  const unsent = usePendingWrites().length;
  const refused = useRefusedWrites().length;
  const [asking, setAsking] = useState(false);

  const request = () => {
    if (getQueueOwner() === null || unsent + refused === 0) signOut();
    else setAsking(true);
  };

  const dialog = (
    <ConfirmDialog
      open={asking}
      onOpenChange={setAsking}
      danger
      title={t('offline.signOut.title')}
      description={
        <>
          {unsent > 0 && <p>{t('offline.signOut.unsent', { count: unsent })}</p>}
          {refused > 0 && <p>{t('offline.signOut.refused', { count: refused })}</p>}
          <p>{t('offline.signOut.loss')}</p>
        </>
      }
      cancelLabel={t('offline.signOut.stay')}
      confirmLabel={t('offline.signOut.confirm')}
      onConfirm={() => {
        setAsking(false);
        signOut();
      }}
    />
  );

  return { request, dialog };
}
