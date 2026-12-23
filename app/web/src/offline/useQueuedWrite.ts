import { useQueryClient, type MutationOptions } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useEffect, useRef, useState } from 'react';

import { getActiveRanchId } from '../api/client';
import i18n from '../i18n';
import { iconClock } from '../ui/icons/glyphs';
import { notify } from '../ui/useSnackbar';
import { newId, WriteDropped } from './errors';
import { getQueueOwner } from './owner';
import {
  afterSend,
  isQueued,
  refusalReason,
  refuse,
  watchQueued,
  writeOptions,
  writeScope,
  type QueuedVariables,
  type WriteKind,
} from './queue';
import { WRITES, type WriteKey } from './writes';

type Kind<K extends WriteKey> = (typeof WRITES)[K];
type InputOf<K extends WriteKey> = Parameters<Kind<K>['prepare']>[0];
type VarsOf<K extends WriteKey> = Parameters<Kind<K>['send']>[0] & QueuedVariables;
type ResultOf<K extends WriteKey> = Awaited<ReturnType<Kind<K>['send']>>;

export interface QueuedWriteCallbacks<K extends WriteKey> {
  /** Sent while the form waited. Not called for a write that was queued first. */
  onSent?: (result: ResultOf<K>, vars: VarsOf<K>) => void;
  /** It couldn't go out at once (offline, or no answer): it is queued and the form may close. */
  onQueued?: (vars: VarsOf<K>) => void;
  /** Refused while the form waited (the snackbar has said why), or it failed for another reason. */
  onRefused?: (error: Error, vars: VarsOf<K>) => void;
}

/**
 * Sends a write through the offline queue (README.md in this folder). The form hears one of three
 * outcomes: sent, queued, or refused while it waited. A queued write is sent later even if the
 * page or the app closes; its result is told by snackbar, and a refusal goes on the refused list.
 * Callbacks are hook-level: they still run if the form unmounted mid-send, as long as the app is
 * open. Callbacks given to `submit` replace the hook's for that one write. `isPending` is true
 * while the form waits on a write; a queued write no longer counts.
 */
export function useQueuedWrite<K extends WriteKey>(
  key: K,
  callbacks: QueuedWriteCallbacks<K> = {},
) {
  const kind = WRITES[key] as unknown as WriteKind<InputOf<K>, VarsOf<K>, ResultOf<K>>;
  const client = useQueryClient();
  const latest = useRef(callbacks);
  latest.current = callbacks;
  // The writes this form still waits on. Once one is queued, the form has let it go.
  const attended = useRef(new Map<string, QueuedWriteCallbacks<K>>());
  const [waiting, setWaiting] = useState(0);
  /** Lets the form stop waiting on a write; its own callbacks, or undefined if it had let go. */
  const release = (id: string) => {
    const own = attended.current.get(id);
    if (!attended.current.delete(id)) return undefined;
    setWaiting(attended.current.size);
    return { ...latest.current, ...own };
  };
  // A form closed mid-send (a back gesture) can't show a refusal: it goes on the list instead.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const options = (vars: VarsOf<K>): MutationOptions<ResultOf<K>, Error, VarsOf<K>> => ({
    ...(writeOptions(kind) as object),
    scope: writeScope(kind, vars),
    // Not awaited: the next write in its scope goes out now, not once the screens are refreshed.
    onSuccess: (result) => {
      const waited = release(vars.id);
      void afterSend(() => kind.onSent({ client, vars, result, queued: !waited })).then(() => {
        if (waited) return afterSend(() => waited.onSent?.(result, vars));
      });
    },
    onError: (error) => {
      const waited = release(vars.id);
      // Discarded mid-send: the user is done with it.
      if (!isQueued(client, vars)) return;
      if (!waited || !mounted.current) refuse(kind, vars, error);
      if (!waited || error instanceof WriteDropped) return;
      if (mounted.current)
        notify({
          kind: 'error',
          message: i18n.t('offline.refusedNow', { reason: refusalReason(error) }),
        });
      waited.onRefused?.(error, vars);
    },
  });

  const submit = (input: InputOf<K>, own: QueuedWriteCallbacks<K> = {}) => {
    const vars = {
      ...kind.prepare(input, {
        id: newId(),
        ranchId: getActiveRanchId(),
        today: format(new Date(), 'yyyy-MM-dd'),
      }),
      userId: getQueueOwner(),
    } as VarsOf<K>;
    attended.current.set(vars.id, own);
    setWaiting(attended.current.size);
    watchQueued(
      client,
      vars.id,
      () => {
        const waited = release(vars.id);
        if (!waited) return;
        notify({ kind: 'success', icon: iconClock, message: i18n.t('offline.savedOffline') });
        waited.onQueued?.(vars);
      },
      () => release(vars.id),
    );
    // Not `useMutation`: its options are the hook's, and each write has its own scope. How it ended
    // is told by the callbacks above.
    client
      .getMutationCache()
      .build(client, options(vars))
      .execute(vars)
      .catch(() => {});
    return vars;
  };

  return { submit, isPending: waiting > 0 };
}
