import { useMutation, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { fail, milkKeys } from './api';

type HerdLogIn = components['schemas']['HerdLogIn'];
type CowLogsIn = components['schemas']['CowLogsIn'];
type HerdLogOut = components['schemas']['HerdLogOut'];
type CowLogsOut = components['schemas']['CowLogsOut'];

/** The milk writes, named as the offline queue (`queue-event-writes-offline`) registers them. */
interface Writes {
  milkHerdLog: { body: HerdLogIn; result: HerdLogOut };
  milkCowLogs: { body: CowLogsIn; result: CowLogsOut };
}
export type WriteKind = keyof Writes;

const newId = () => crypto.randomUUID();

/** Gives the body its client ids, so a retried POST is answered as a replay, not written twice. */
function withIds<K extends WriteKind>(kind: K, body: Writes[K]['body']): Writes[K]['body'] {
  if (kind === 'milkHerdLog') {
    const herd = body as HerdLogIn;
    return { ...herd, id: herd.id ?? newId() };
  }
  const cows = body as CowLogsIn;
  return { ...cows, entries: cows.entries.map((entry) => ({ ...entry, id: entry.id ?? newId() })) };
}

async function send<K extends WriteKind>(
  kind: K,
  body: Writes[K]['body'],
): Promise<Writes[K]['result']> {
  if (kind === 'milkHerdLog') {
    const { data, error, response } = await api.POST('/api/milk/herd-logs', {
      body: body as HerdLogIn,
    });
    if (!data) fail(error, response);
    return data;
  }
  const { data, error, response } = await api.POST('/api/milk/cow-logs', {
    body: body as CowLogsIn,
  });
  if (!data) fail(error, response);
  return data;
}

/**
 * A milk write with the offline queue's signature, sent now as a plain mutation. When
 * `queue-event-writes-offline` lands, its `useQueuedWrite` replaces this one by import; the
 * screens keep calling `mutate(body)`. No offline handling lives here.
 */
export function useQueuedWrite<K extends WriteKind>(kind: K) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Writes[K]['body']) => send(kind, withIds(kind, body)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: milkKeys.all }),
  });
}
