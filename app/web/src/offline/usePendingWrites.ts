import { useMutationState, type QueryClient } from '@tanstack/react-query';

import { resumeQueuedWrites } from './connectivity';
import { madeByAnother } from './owner';
import type { QueuedVariables } from './queue';
import { useRefusedWrites } from './refused';
import { kindFor } from './writes';

/** The writes still waiting to be sent, each named in words. */
export function usePendingWrites(): { id: string; userId: string | null; label: string }[] {
  return useMutationState({
    filters: {
      status: 'pending',
      predicate: (mutation) => !!kindFor(mutation.options.mutationKey),
    },
    select: (mutation) => {
      const vars = mutation.state.variables as QueuedVariables;
      return {
        id: vars.id,
        userId: vars.userId,
        label: kindFor(mutation.options.mutationKey)?.describe(vars) ?? '',
      };
    },
  });
}

/** How many records on the device `claimQueue` would delete if `userId`'s account opened now. */
export function useOthersRecords(userId: string | null): number {
  const records = [...usePendingWrites(), ...useRefusedWrites()];
  return userId === null ? 0 : records.filter((item) => madeByAnother(item, userId)).length;
}

/**
 * Takes a write off the queue, for good: the store follows at once, and the writes behind it in its
 * scope go out. If a send is on its way the server may still take it; it is not sent again.
 */
export function discardPendingWrite(client: QueryClient, id: string) {
  const cache = client.getMutationCache();
  const found = cache.getAll().filter((mutation) => {
    if (mutation.state.status !== 'pending' || !kindFor(mutation.options.mutationKey)) return false;
    return (mutation.state.variables as QueuedVariables).id === id;
  });
  if (!found.length) return;
  found.forEach((mutation) => cache.remove(mutation));
  resumeQueuedWrites(client);
}
