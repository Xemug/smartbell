import { onlineManager, QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
  persistQueryClientSave,
  PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { useEffect, useState, type ReactNode } from 'react';

import { claimQueue, sendsEnded, watchConnectivity } from './connectivity';
import { OtherTabNotice } from './OtherTabNotice';
import { createQueryClient, indexedDbPersister, persistOptions, pendingWrites } from './persist';
import { deviceStorage } from './storage';
import { canLockTabs, tabTiming, useTabPlace } from './tabs';

/** One run of the app in this tab: its cache, and the store it is kept in. */
function openSession(client: QueryClient) {
  const persister = indexedDbPersister();
  let restored = () => {};
  return {
    client,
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
      session.persister.close();
      // What was still on its way to be sent finds itself off the queue and ends. A new client, so
      // it can't mistake the same write, restored if the app comes back here, for its own.
      session.client.clear();
      setSession(openSession(createQueryClient()));
    },
  });
  if (place === 'asking') return null;
  if (place !== 'here') return <OtherTabNotice place={place} onTake={take} />;
  return <StoredClient session={session}>{children}</StoredClient>;
}

/** Stops sending and stores everything. False if there are writes the device could not store. */
async function storeForOtherTab({ client, persister, options, whenRestored }: Session) {
  // Holds the writes not yet started; back to the real state when a tab next runs the app here.
  onlineManager.setOnline(false);
  await whenRestored;
  await sendsEnded(client, tabTiming.sends);
  await persistQueryClientSave({ ...options, queryClient: client });
  await persister.flush();
  if (!deviceStorage.failing() || pendingWrites(client).length === 0) return true;
  onlineManager.setOnline(navigator.onLine);
  return false;
}

function StoredClient({ session, children }: { session: Session; children: ReactNode }) {
  const { client, options, restored } = session;
  useEffect(() => watchConnectivity(client), [client]);
  return (
    <PersistQueryClientProvider
      client={client}
      persistOptions={options}
      onSuccess={() => {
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
