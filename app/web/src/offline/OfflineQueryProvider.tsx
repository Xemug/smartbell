import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useEffect, useMemo, type ReactNode } from 'react';

import { resumeQueuedWrites, watchConnectivity } from './connectivity';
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
      onSuccess={() => resumeQueuedWrites(client)}
      onError={() => console.error('offline queue: the stored cache could not be restored')}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
