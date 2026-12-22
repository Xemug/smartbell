import { onlineManager, useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { useActiveRanch } from '../app/useActiveRanch';
import { useOptionalAuth } from '../features/auth/useAuth';
import { recordEventWrite, type RecordEventVars } from '../features/events/recordEventWrite';
import { cacheRanch } from './cacheRanch';
import { refreshOfflineData } from './refresh';
import { refreshTiming } from './refreshTiming';

/**
 * Keeps the active ranch's data on the device up to date (`refresh.ts`): shortly after the app
 * opens or the ranch changes, when the signal returns, when the app comes back to the foreground,
 * and after a write. Draws nothing. Off where there is no IndexedDB to keep it in.
 */
export function OfflineRefresh() {
  const client = useQueryClient();
  const restoring = useIsRestoring();
  const { activeRanch, can } = useActiveRanch();
  const signedIn = useOptionalAuth()?.state.status === 'signedIn';
  const allowed = useRef(can);
  allowed.current = can;
  const ranchId = activeRanch.id;
  const on = signedIn && !restoring && ranchId !== '' && typeof indexedDB !== 'undefined';

  useEffect(() => {
    if (!on) return;
    const stop = new AbortController();
    const touched = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let askedAgain = false;
    let finishedAt = 0;

    const run = async () => {
      if (running) {
        askedAgain = true;
        return;
      }
      running = true;
      const finished = await refreshOfflineData(client, {
        ranchId,
        can: (permission) => allowed.current(permission),
        signal: stop.signal,
        touched,
      });
      running = false;
      if (finished) {
        finishedAt = Date.now();
        // As fresh as the data, or it would be dropped first and leave it with no ranch.
        cacheRanch.set(client, ranchId);
      }
      if (askedAgain) {
        askedAgain = false;
        schedule(refreshTiming.afterWrite);
      }
    };
    const schedule = (wait: number) => {
      if (stop.signal.aborted) return;
      clearTimeout(timer);
      timer = setTimeout(() => void run(), wait);
    };

    schedule(refreshTiming.start);
    const stopOnline = onlineManager.subscribe((online) => {
      if (online) schedule(refreshTiming.start);
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - finishedAt > refreshTiming.minGap)
        schedule(refreshTiming.start);
    };
    document.addEventListener('visibilitychange', onVisible);
    const stopWrites = client.getMutationCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      const { mutationKey } = event.mutation.options;
      // Milk logs change nothing kept here.
      if (String(mutationKey?.[0]).startsWith('milk')) return;
      if (mutationKey?.[0] === recordEventWrite.key)
        touched.add((event.mutation.state.variables as RecordEventVars).animalId);
      schedule(refreshTiming.afterWrite);
    });
    return () => {
      stop.abort();
      clearTimeout(timer);
      stopOnline();
      stopWrites();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [client, on, ranchId]);

  return null;
}
