import { MutationCache, QueryClient, type Mutation } from '@tanstack/react-query';
import type {
  PersistedClient,
  Persister,
  PersistQueryClientOptions,
} from '@tanstack/react-query-persist-client';
import { createStore, del, get, set, type UseStore } from 'idb-keyval';

import { isQueuedKey } from './queue';
import { registerQueuedWrites, writeKinds } from './writes';

/** How long a cached screen or a queued write is kept on the device. */
export const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

/**
 * Bump only when what is stored can no longer be read: a restore with another buster drops the
 * whole store, queued writes included. Not the app version: every deploy would lose the queue.
 */
export const BUSTER = 'v1';

const KEY = 'smartbell-query-cache';

/**
 * The query cache and the queued writes, in IndexedDB. Restored writes come back paused, so
 * `resumePausedMutations` sends them: one stored mid-retry (not paused at the time) would
 * otherwise sit in the cache, pending, forever.
 */
export function indexedDbPersister(
  store: UseStore = createStore('smartbell', 'offline'),
): Persister {
  return {
    persistClient: (client) => set(KEY, client, store),
    restoreClient: async () => {
      const client = await get<PersistedClient>(KEY, store);
      if (!client) return undefined;
      for (const mutation of client.clientState.mutations) mutation.state.isPaused = true;
      return client;
    },
    removeClient: () => del(KEY, store),
  };
}

/** Only writes still waiting are kept; one that ended has told its outcome already. */
export function shouldPersistMutation(mutation: Mutation<unknown, Error, unknown>) {
  return (
    mutation.state.status === 'pending' && isQueuedKey(mutation.options.mutationKey, writeKinds)
  );
}

export function persistOptions(
  persister: Persister,
): Omit<PersistQueryClientOptions, 'queryClient'> {
  return {
    persister,
    maxAge: MAX_AGE,
    buster: BUSTER,
    dehydrateOptions: { shouldDehydrateMutation: shouldPersistMutation },
  };
}

/**
 * The app's client. Queries live as long as they are persisted, so a cow seen this week still
 * opens (with her launcher) offline. Queued writes are registered before anything is restored.
 */
export function createQueryClient() {
  const client = new QueryClient({
    mutationCache: new MutationCache(),
    defaultOptions: { queries: { gcTime: MAX_AGE } },
  });
  registerQueuedWrites(client);
  return client;
}
