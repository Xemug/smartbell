import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useRef } from 'react';

import { getActiveRanchId } from '../api/client';
import i18n from '../i18n';
import { iconClock } from '../ui/icons/glyphs';
import { notify } from '../ui/useSnackbar';
import { newId } from './errors';
import {
  refusalReason,
  refuse,
  watchQueued,
  writeOptions,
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
 * open.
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
  const attended = useRef(new Set<string>());

  const mutation = useMutation<ResultOf<K>, Error, VarsOf<K>>({
    ...(writeOptions(kind) as object),
    onSuccess: async (result, vars, _context, { client: owner }) => {
      const waited = attended.current.delete(vars.id);
      await kind.onSent({ client: owner, vars, result, queued: !waited });
      if (waited) latest.current.onSent?.(result, vars);
    },
    onError: (error, vars) => {
      if (!attended.current.delete(vars.id)) {
        refuse(kind, vars, error);
        return;
      }
      notify({
        kind: 'error',
        message: i18n.t('offline.refusedNow', { reason: refusalReason(error) }),
      });
      latest.current.onRefused?.(error, vars);
    },
  });

  const submit = (input: InputOf<K>) => {
    const vars = kind.prepare(input, {
      id: newId(),
      ranchId: getActiveRanchId(),
      today: format(new Date(), 'yyyy-MM-dd'),
    });
    attended.current.add(vars.id);
    watchQueued(client, vars.id, () => {
      if (!attended.current.delete(vars.id)) return;
      notify({ kind: 'success', icon: iconClock, message: i18n.t('offline.savedOffline') });
      latest.current.onQueued?.(vars);
    });
    mutation.mutate(vars);
    return vars;
  };

  return { submit, isPending: mutation.isPending };
}
