import { MutationCache, QueryClient, type Mutation } from '@tanstack/react-query';
import type {
  PersistedClient,
  Persister,
  PersistQueryClientOptions,
} from '@tanstack/react-query-persist-client';
import { createStore, del, get, set, type UseStore } from 'idb-keyval';

import { isQueuedKey } from './queue';
import { deviceStorage } from './storage';
import { registerQueuedWrites, writeKinds } from './writes';

/** How long a cached screen is kept on the device. A queued write is kept until it is sent. */
export const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

/**
 * Bump only when what is stored can no longer be read: a restore with another buster drops the
 * whole store, queued writes included. Not the app version: every deploy would lose the queue.
 */
export const BUSTER = 'v1';

const KEY = 'smartbell-query-cache';

/**
 * The query cache and the queued writes, in IndexedDB.
 * - Restored writes come back paused, so `resumePausedMutations` sends them: one stored mid-retry
 *   (not paused at the time) would otherwise sit in the cache, pending, forever.
 * - Past `MAX_AGE` only the cached screens are dropped. The library's own `maxAge` would drop the
 *   writes too, so it is off (see `persistOptions`) and the age is judged here.
 * - A failed save is logged and the user is warned (`deviceStorage`): the write is only in memory
 *   and goes out if the app stays open.
 * - A failed restore leaves the store alone for the rest of the session: no save or remove
 *   overwrites the writes it holds, so a later launch can still send them.
 */
export function indexedDbPersister(
  store: UseStore = createStore('smartbell', 'offline'),
): Persister {
  let unreadable = false;
  return {
    persistClient: async (client) => {
      if (unreadable) return;
      try {
        await set(KEY, client, store);
        deviceStorage.ok();
      } catch (error) {
        console.error('offline queue: could not store the cache', error);
        deviceStorage.failed();
      }
    },
    restoreClient: async () => {
      let client: PersistedClient | undefined;
      try {
        client = await get<PersistedClient>(KEY, store);
      } catch (error) {
        console.error('offline queue: could not read the stored cache', error);
        unreadable = true;
        deviceStorage.failed();
        return undefined;
      }
      if (!client) return undefined;
      for (const mutation of client.clientState.mutations) mutation.state.isPaused = true;
      if (Date.now() - client.timestamp > MAX_AGE) client.clientState.queries = [];
      return client;
    },
    removeClient: async () => {
      if (unreadable) return;
      await del(KEY, store);
    },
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
    // Judged by the persister, which keeps the writes (see `indexedDbPersister`).
    maxAge: Infinity,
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
