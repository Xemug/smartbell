import {
  dehydrate,
  hydrate,
  onlineManager,
  QueryClientProvider,
  type DehydratedState,
  type QueryClient,
} from '@tanstack/react-query';
import {
  persistQueryClientSave,
  PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { useEffect, useState, type ReactNode } from 'react';

import { claimQueue, sendsEnded, watchConnectivity } from './connectivity';
import { OtherTabNotice } from './OtherTabNotice';
import { createQueryClient, indexedDbPersister, persistOptions, pendingWrites } from './persist';
import { isQueued, type QueuedVariables } from './queue';
import { canLockTabs, tabTiming, useTabPlace } from './tabs';

type Writes = DehydratedState['mutations'];

/**
 * One run of the app in this tab: its cache, and the store it is kept in. `carried` are the writes
 * of the run before that only this tab has; they join the queue once the stored one is read.
 */
function openSession(client: QueryClient, carried: Writes = []) {
  const persister = indexedDbPersister();
  let restored = () => {};
  return {
    client,
    carried,
    persister,
    options: persistOptions(persister),
    /** Settles once the stored cache has been read: saving before would overwrite it. */
    whenRestored: new Promise<void>((resolve) => {
      restored = resolve;
    }),
    restored,
  };
}
type Session = ReturnType<typeof openSession>;

/** The queued writes the device does not hold: this tab has the only copy. */
function unstored({ client, persister, carried }: Session): Writes {
  const writes = pendingWrites(client).filter(
    ({ state }) => !persister.holds((state.variables as QueuedVariables).id),
  );
  const { mutations } = dehydrate(client, {
    shouldDehydrateQuery: () => false,
    shouldDehydrateMutation: (mutation) => writes.some((write) => write === mutation),
  });
  // Paused, so that they are sent when the queue resumes.
  const paused = mutations.map((write) => ({
    ...write,
    state: { ...write.state, isPaused: true },
  }));
  return [...carried, ...paused];
}

function bringBack(session: Session) {
  const { client, carried } = session;
  session.carried = [];
  const mutations = carried.filter(
    ({ state }) => !isQueued(client, state.variables as QueuedVariables),
  );
  hydrate(client, { queries: [], mutations });
}

/**
 * The query client, persisted to IndexedDB so cached screens open offline and queued writes
 * survive a reload; restored writes are resumed as soon as they are back. Only one tab runs it at a
 * time (tabs.ts), where the browser can tell. Where IndexedDB is missing (some private modes), the
 * app runs as before, online only.
 */
export function OfflineQueryProvider({
  client,
  children,
}: {
  client: QueryClient;
  children: ReactNode;
}) {
  const [stores] = useState(() => typeof indexedDB !== 'undefined');
  const [locks] = useState(canLockTabs);
  if (!stores) return <OnlineClient client={client}>{children}</OnlineClient>;
  const Kept = locks ? OneTabClient : EveryTabClient;
  return <Kept client={client}>{children}</Kept>;
}

interface ClientProps {
  client: QueryClient;
  children: ReactNode;
}

function OnlineClient({ client, children }: ClientProps) {
  useEffect(() => watchConnectivity(client), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function EveryTabClient({ client, children }: ClientProps) {
  const [session] = useState(() => openSession(client));
  return <StoredClient session={session}>{children}</StoredClient>;
}

function OneTabClient({ client, children }: ClientProps) {
  const [session, setSession] = useState(() => openSession(client));
  const { place, take } = useTabPlace({
    handOver: () => storeForOtherTab(session),
    leave: () => {
      const carried = unstored(session);
      session.persister.close();
      // What was still on its way to be sent finds itself off the queue and ends. A new client, so
      // it can't mistake the same write, restored if the app comes back here, for its own.
      session.client.clear();
      setSession(openSession(createQueryClient(), carried));
    },
  });
  if (place === 'asking') return null;
  if (place !== 'here')
    return <OtherTabNotice place={place} holding={session.carried.length > 0} onTake={take} />;
  return <StoredClient session={session}>{children}</StoredClient>;
}

/** Stops sending and stores everything. False if there are writes the device could not store. */
async function storeForOtherTab(session: Session) {
  const { client, persister, options, whenRestored } = session;
  // Holds the writes not yet started; back to the real state when a tab next runs the app here.
  onlineManager.setOnline(false);
  let stored = false;
  try {
    await whenRestored;
    await sendsEnded(client, tabTiming.sends);
    await persistQueryClientSave({ ...options, queryClient: client });
    await persister.flush();
    stored = unstored(session).length === 0;
  } finally {
    if (!stored) onlineManager.setOnline(navigator.onLine);
  }
  return stored;
}

function StoredClient({ session, children }: { session: Session; children: ReactNode }) {
  const { client, options, restored } = session;
  useEffect(() => watchConnectivity(client), [client]);
  return (
    <PersistQueryClientProvider
      client={client}
      persistOptions={options}
      onSuccess={() => {
        bringBack(session);
        restored();
        claimQueue(client);
        // Changes are stored only from here on: this stores the ones made while it was reading,
        // another person's writes just dropped and any made meanwhile.
        void persistQueryClientSave({ ...options, queryClient: client });
      }}
      onError={() => {
        restored();
        console.error('offline queue: the stored cache could not be restored');
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
