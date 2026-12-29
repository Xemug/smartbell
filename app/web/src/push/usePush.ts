import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import { api } from '../api/client';
import { useOptionalAuth } from '../features/auth/useAuth';
import { preferencesKeys } from '../features/config/notifications/api';
import { pushSupport, type PushSupport } from './device';
import { activatePush, isPushOn, onPushChange, type Activation } from './push';

async function fetchKey(): Promise<string | null> {
  const { data, response } = await api.GET('/api/push/key');
  if (!data) throw new Error(`push key: ${response.status}`);
  return data.public_key ?? null;
}

/** The server's key, or null while there is none (push is off there) or it hasn't answered. */
export function usePushKey(): string | null {
  const signedIn = useOptionalAuth()?.state.status === 'signedIn';
  const { data } = useQuery({
    queryKey: ['push', 'key'],
    queryFn: fetchKey,
    enabled: signedIn && pushSupport() !== 'unsupported',
  });
  return data ?? null;
}

export interface Push {
  /** Whether the server sends push at all. Nothing about it is shown until it does. */
  offered: boolean;
  support: PushSupport;
  /** The person refused it in the browser, which won't ask again. */
  blocked: boolean;
  /** On for this person in this device. Null while finding out. */
  on: boolean | null;
  userId: string | null;
  activate: () => Promise<Activation>;
}

export function usePush(): Push {
  const auth = useOptionalAuth();
  const userId = auth?.state.status === 'signedIn' ? auth.state.account.user.id : null;
  const support = pushSupport();
  const key = usePushKey();
  const [on, setOn] = useState<boolean | null>(null);

  useEffect(() => {
    if (!userId || support !== 'ready') return;
    let gone = false;
    const read = async () => {
      const value = await isPushOn(userId);
      if (!gone) setOn(value);
    };
    void read();
    const stop = onPushChange(() => void read());
    // The permission may have been changed in the browser's settings meanwhile.
    const onVisible = () => void read();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      gone = true;
      stop();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId, support]);

  const queryClient = useQueryClient();
  const activate = useCallback(async () => {
    if (!userId || !key) throw new Error('push is not offered');
    const answer = await activatePush(userId, key);
    // It may have turned the channel on in every ranch.
    if (answer === 'on') void queryClient.invalidateQueries({ queryKey: preferencesKeys.all });
    return answer;
  }, [userId, key, queryClient]);

  return {
    offered: key !== null && userId !== null,
    support,
    blocked: support === 'ready' && Notification.permission === 'denied',
    on,
    userId,
    activate,
  };
}
