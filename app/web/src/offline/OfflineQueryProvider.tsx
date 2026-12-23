import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
  persistQueryClientSave,
  PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { useEffect, useMemo, type ReactNode } from 'react';

import { claimQueue, watchConnectivity } from './connectivity';
import { indexedDbPersister, persistOptions } from './persist';

/**
 * The query client, persisted to IndexedDB so cached screens open offline and queued writes
 * survive a reload; restored writes are resumed as soon as they are back. Where IndexedDB is
 * missing (some private modes), the app runs as before, online only.
 */
export function OfflineQueryProvider({
  client,
  children,
}: {
  client: QueryClient;
  children: ReactNode;
}) {
  const options = useMemo(
    () => (typeof indexedDB === 'undefined' ? null : persistOptions(indexedDbPersister())),
    [],
  );
  useEffect(() => watchConnectivity(client), [client]);
  if (!options) return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return (
    <PersistQueryClientProvider
      client={client}
      persistOptions={options}
      onSuccess={() => {
        claimQueue(client);
        // Changes are stored only from here on: this stores the ones made while it was reading,
        // another person's writes just dropped and any made meanwhile.
        void persistQueryClientSave({ ...options, queryClient: client });
      }}
      onError={() => console.error('offline queue: the stored cache could not be restored')}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
