import { MutationCache, QueryClient, type Mutation, type Query } from '@tanstack/react-query';
import type {
  PersistedClient,
  Persister,
  PersistQueryClientOptions,
} from '@tanstack/react-query-persist-client';
import { createStore, del, get, set, type UseStore } from 'idb-keyval';

import { noAnswer } from './errors';
import { isQueuedKey, writeScope, type QueuedVariables } from './queue';
import { deviceStorage } from './storage';
import { within } from './within';
import { kindFor, registerQueuedWrites, writeKinds } from './writes';

/** How long a cached screen is kept on the device. A queued write is kept until it is sent. */
export const MAX_AGE = 7 * 24 * 60 * 60 * 1000;

/**
 * Bump only when what is stored can no longer be read: a restore with another buster drops the
 * whole store, queued writes included. Not the app version: every deploy would lose the queue.
 */
export const BUSTER = 'v1';

const KEY = 'smartbell-query-cache';

/** A change in the cached screens is stored at most this often; a queued write, at once. */
const SAVE_EVERY = 2000;

/** How long the store may take to be read: no account opens until then. Tests shorten it. */
export const readTiming = { limit: 3000 };

/**
 * The query cache and the queued writes, in IndexedDB.
 * - Restored writes come back paused, so `resumePausedMutations` sends them: one stored mid-retry
 *   (not paused at the time) would otherwise sit in the cache, pending, forever.
 * - Their scope is worked out again from their variables: one stored by a version of the app without
 *   scopes has none, and would be sent out of order.
 * - Past `MAX_AGE` only the cached screens are dropped. The library's own `maxAge` would drop the
 *   writes too, so it is off (see `persistOptions`) and the age is judged here.
 * - Every cache change asks for a save, and each save writes the whole store: filling it with a herd
 *   would write it a thousand times over. So a save that only changes screens waits its turn
 *   (`SAVE_EVERY`, or until the app is hidden), and one that changes the queued writes never does.
 * - If the whole store doesn't fit, the queued writes are stored without the screens.
 * - A failed save is logged and the user is warned (`deviceStorage`): the write is only in memory
 *   and goes out if the app stays open.
 * - A failed restore, or one that takes over `readTiming.limit`, leaves the store alone for the rest
 *   of the session: no save or remove overwrites the writes it holds, so a later launch can still
 *   send them.
 * - When another tab takes the app over (tabs.ts), `flush` stores what waits and `close` ends it:
 *   the store is the other tab's from then on.
 * - `carried` are writes only this tab has, from before another took over: they are restored among
 *   the stored ones, in the order all were made.
 */
export function indexedDbPersister(
  store: UseStore = createStore('smartbell', 'offline'),
  carried: StoredWrite[] = [],
): Persister & {
  flush: () => Promise<void>;
  close: () => void;
  /** Whether the store holds this write, by its id. */
  holds: (id: string) => boolean;
} {
  let unreadable = false;
  let closed = false;
  let waiting: PersistedClient | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let savedAt = -Infinity;
  /** The queued writes in the last save that worked. */
  let savedWrites: string | null = null;

  /** The ids of the queued writes the store holds. */
  let held = new Set<string>();

  let saves = 0;

  const save = async (client: PersistedClient) => {
    const run = ++saves;
    clearTimeout(timer);
    waiting = null;
    savedAt = performance.now();
    const writes = writesIn(client);
    savedWrites = writes;
    const whole = { ...client.clientState, queries: client.clientState.queries.map(asRead) };
    try {
      await set(KEY, { ...client, clientState: whole }, store);
      held = idsIn(client);
      deviceStorage.ok();
      return;
    } catch (error) {
      console.error('offline queue: could not store the cache', error);
    }
    // A newer save has more recent writes: this one must not land on top of it.
    if (run !== saves) return;
    try {
      await set(KEY, { ...client, clientState: { ...whole, queries: [] } }, store);
      held = idsIn(client);
      deviceStorage.ok();
    } catch (error) {
      console.error('offline queue: could not store the queued writes', error);
      deviceStorage.failed();
    }
  };
  const flush = async () => {
    if (waiting && !unreadable && !closed) await save(waiting);
  };
  const saveWaiting = () => void flush();
  const saveIfHidden = () => {
    // The system may end a hidden app without another word.
    if (document.visibilityState === 'hidden') saveWaiting();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', saveIfHidden);
    window.addEventListener('pagehide', saveWaiting);
  }

  return {
    flush,
    holds: (id) => held.has(id),
    close: () => {
      closed = true;
      // A save that failed must not be tried again without the screens.
      saves++;
      clearTimeout(timer);
      waiting = null;
      if (typeof document === 'undefined') return;
      document.removeEventListener('visibilitychange', saveIfHidden);
      window.removeEventListener('pagehide', saveWaiting);
    },
    persistClient: async (client) => {
      if (unreadable || closed) return;
      const rest = savedAt + SAVE_EVERY - performance.now();
      // Emptied by a sign-out: that person's screens go now.
      const emptied = client.clientState.queries.length === 0;
      if (rest <= 0 || emptied || writesIn(client) !== savedWrites) return save(client);
      if (!waiting) timer = setTimeout(saveWaiting, rest);
      waiting = client;
    },
    restoreClient: async () => {
      let client: PersistedClient | undefined;
      try {
        client = await within(get<PersistedClient>(KEY, store), readTiming.limit);
      } catch (error) {
        console.error('offline queue: could not read the stored cache', error);
        unreadable = true;
        deviceStorage.failed();
      }
      // Closed while reading: these writes are the other tab's to send.
      if (closed) return undefined;
      if (client) held = idsIn(client);
      if (carried.length) client = withCarried(client, carried);
      if (!client) return undefined;
      for (const mutation of client.clientState.mutations) {
        mutation.state.isPaused = true;
        const kind = kindFor(mutation.mutationKey);
        if (kind) mutation.scope = writeScope(kind, mutation.state.variables as QueuedVariables);
      }
      // Each screen by its own age: refreshing the herd daily must not keep an old one forever.
      client.clientState.queries = client.clientState.queries.filter(
        (query) => Date.now() - query.state.dataUpdatedAt <= MAX_AGE,
      );
      return client;
    },
    removeClient: async () => {
      saves++;
      clearTimeout(timer);
      waiting = null;
      savedWrites = null;
      if (unreadable || closed) return;
      await del(KEY, store);
    },
  };
}

export type StoredWrite = PersistedClient['clientState']['mutations'][number];

function withCarried(client: PersistedClient | undefined, carried: StoredWrite[]): PersistedClient {
  const { queries, mutations } = client?.clientState ?? { queries: [], mutations: [] };
  return {
    timestamp: Date.now(),
    buster: BUSTER,
    clientState: {
      queries,
      mutations: [...mutations, ...carried].sort(
        (a, b) => a.state.submittedAt - b.state.submittedAt,
      ),
    },
  };
}

const idsIn = (client: PersistedClient) =>
  new Set(client.clientState.mutations.map(({ state }) => (state.variables as QueuedVariables).id));

const writesIn = (client: PersistedClient) =>
  JSON.stringify(
    client.clientState.mutations.map(({ mutationKey, state }) => [
      mutationKey,
      state.submittedAt,
      state.variables,
    ]),
  );

type StoredQuery = PersistedClient['clientState']['queries'][number];

/** A screen whose last refresh got no answer is stored as it was last read, to be read again. */
function asRead(query: StoredQuery): StoredQuery {
  const { state } = query;
  if (state.status === 'success' && !state.fetchFailureReason) return query;
  return {
    ...query,
    state: {
      ...state,
      status: 'success',
      error: null,
      fetchFailureCount: 0,
      fetchFailureReason: null,
      isInvalidated: true,
    },
  };
}

/** A read screen is kept even if its last refresh got no answer: that is when it is needed. One the
 * server has refused since (a deleted animal, a permission lost) is not. */
export function shouldPersistQuery(query: Query) {
  const { data, status, error } = query.state;
  return data !== undefined && (status === 'success' || noAnswer(error));
}

/** Only writes still waiting are kept; one that ended has told its outcome already. */
export function shouldPersistMutation(mutation: Mutation<unknown, Error, unknown>) {
  return (
    mutation.state.status === 'pending' && isQueuedKey(mutation.options.mutationKey, writeKinds)
  );
}

/** The queued writes not sent yet. */
export function pendingWrites(client: QueryClient) {
  return client.getMutationCache().findAll({ predicate: shouldPersistMutation });
}

export function persistOptions(
  persister: Persister,
): Omit<PersistQueryClientOptions, 'queryClient'> {
  return {
    persister,
    // Judged by the persister, which keeps the writes (see `indexedDbPersister`).
    maxAge: Infinity,
    buster: BUSTER,
    dehydrateOptions: {
      shouldDehydrateMutation: shouldPersistMutation,
      shouldDehydrateQuery: shouldPersistQuery,
    },
  };
}

/**
 * The app's client. Queries live as long as they are persisted, so a cow seen this week still
 * opens (with her launcher) offline. Queued writes are registered before anything is restored.
 *
 * Any other mutation runs whether or not there is signal, so without it it fails at once and its
 * screen says so. TanStack's default would hold it, its dialog spinning, and send it unasked when
 * the signal returns.
 */
export function createQueryClient() {
  const client = new QueryClient({
    mutationCache: new MutationCache(),
    defaultOptions: {
      // A refusal won't change by asking again.
      queries: { gcTime: MAX_AGE, retry: (failures, error) => failures < 3 && noAnswer(error) },
      mutations: { networkMode: 'always' },
    },
  });
  registerQueuedWrites(client);
  return client;
}
