import type { QueryClient } from '@tanstack/react-query';

import { recordEventWrite } from '../features/events/recordEventWrite';
import { milkCowLogsWrite, milkHerdLogWrite } from './milkWrites';
import { madeByAnother } from './owner';
import { writeOptions, type AnyWriteKind, type QueuedVariables } from './queue';

/** Every kind of write that may be queued offline, by mutation key. Add new ones here. */
export const WRITES = {
  recordEvent: recordEventWrite,
  milkHerdLog: milkHerdLogWrite,
  milkCowLogs: milkCowLogsWrite,
} as const;

export type WriteKey = keyof typeof WRITES;

export const writeKinds: readonly AnyWriteKind[] = Object.values(WRITES);

export function kindFor(key: readonly unknown[] | undefined): AnyWriteKind | undefined {
  return key ? writeKinds.find((kind) => kind.key === key[0]) : undefined;
}

/**
 * Registers each kind's send as mutation defaults. Must run before the persisted cache is
 * restored: a restored write has only its key and variables, and resumes through these.
 */
export function registerQueuedWrites(client: QueryClient) {
  for (const kind of writeKinds) client.setMutationDefaults([kind.key], writeOptions(kind));
}

/** Forgets the queued writes `userId` didn't make: someone else's are never sent, shown or stored. */
export function dropOthersWrites(client: QueryClient, userId: string) {
  const cache = client.getMutationCache();
  for (const mutation of cache.getAll()) {
    if (!kindFor(mutation.options.mutationKey)) continue;
    const vars = mutation.state.variables as QueuedVariables | undefined;
    if (vars && madeByAnother(vars, userId)) cache.remove(mutation);
  }
}
