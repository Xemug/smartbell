import { useEffect } from 'react';

import { useOptionalAuth } from '../features/auth/useAuth';
import { useOnline } from '../offline/useOnline';
import { syncPush } from './push';
import { usePushKey } from './usePush';

/** Keeps this device's push subscription the signed-in person's (`syncPush`). Draws nothing. */
export function PushSync() {
  const auth = useOptionalAuth();
  const userId = auth?.state.status === 'signedIn' ? auth.state.account.user.id : null;
  const key = usePushKey();
  const online = useOnline();
  useEffect(() => {
    if (!userId || !online) return;
    const stop = new AbortController();
    syncPush(userId, key, stop.signal).catch((error: unknown) => {
      // Tried again the next time the app opens or the signal returns.
      console.warn('push: could not renew this device', error);
    });
    return () => stop.abort();
  }, [userId, key, online]);
  return null;
}
