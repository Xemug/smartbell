import { onlineManager, useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';

import { setActiveRanchId } from '../api/client';
import { takeLinkedRanch } from './linkedRanch';
import { useOptionalAuth } from '../features/auth/useAuth';
import { cacheRanch } from '../offline/cacheRanch';
import { ActiveRanchContext, activeRanchKey, type Permission, type Ranch } from './useActiveRanch';

// Only the shell's own tests render it without an AuthProvider; they get these stubs.
const stubRanches: Ranch[] = [
  { id: 'rancho-1', name: 'Rancho San José' },
  { id: 'rancho-2', name: 'Rancho El Mezquite' },
];
const noRanch: Ranch = { id: '', name: '' };

// Storage can be missing or refuse (private mode); the first ranch is then the fallback.
function readStored(key: string | null): string | null {
  if (!key) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string | null, id: string) {
  if (!key) return;
  try {
    localStorage.setItem(key, id);
  } catch {
    // Not remembered across reloads; the switch itself still works.
  }
}

export function ActiveRanchProvider({ children }: { children: ReactNode }) {
  const auth = useOptionalAuth();
  const queryClient = useQueryClient();
  const account = auth?.state.status === 'signedIn' ? auth.state.account : null;
  const storageKey = account ? activeRanchKey(account.user.id) : null;
  // Keyed by user: whoever signs in next starts from their own stored choice.
  const [chosen, setChosen] = useState<{ key: string | null; id: string | null }>({
    key: storageKey,
    id: readStored(storageKey),
  });
  const storedId = chosen.key === storageKey ? chosen.id : readStored(storageKey);
  // Read once: the linked ranch wins until the person switches ranch themselves.
  const [linkedId, setLinkedId] = useState(takeLinkedRanch);

  const ranches = useMemo<Ranch[]>(() => account?.ranches ?? stubRanches, [account]);
  const linked = account && ranches.some((ranch) => ranch.id === linkedId) ? linkedId : null;
  // Opened without signal, the app stays on the ranch it has on the device, whatever a link says:
  // the other one's screens would be empty and these would be lost.
  const restoring = useIsRestoring();
  const keptFor = restoring ? undefined : cacheRanch.of(queryClient);
  const [pinned, setPinned] = useState(() => !onlineManager.isOnline());
  const keptId = pinned && ranches.some((ranch) => ranch.id === keptFor) ? keptFor : null;
  const activeId = keptId ?? linked ?? storedId;
  const activeRanch = ranches.find((ranch) => ranch.id === activeId) ?? ranches[0] ?? noRanch;
  // Remembered like a switch, so the app reopens on it.
  useEffect(() => {
    if (linked) writeStored(storageKey, linked);
  }, [linked, storageKey]);
  // Set during render, not in an effect: children's queries start in their effects, which run
  // before this component's own, and must already carry the right ranch.
  const currentId = account ? activeRanch.id || null : null;
  setActiveRanchId(currentId);
  // StrictMode replays effects (setup, cleanup, setup), and the unmount cleanup below then clears
  // the ranch: set it again on setup. No cleanup here, so a ranch change never leaves a gap.
  useEffect(() => setActiveRanchId(currentId), [currentId]);
  // Signing out unmounts the shell: the next account's first calls must not carry this ranch.
  useEffect(() => () => setActiveRanchId(null), []);

  // The cached screens may be another ranch's: restored from the device when an email link opened
  // this one, or read before the account lost that ranch. They go before anything shows them.
  const [, recheck] = useState(0);
  const foreign = currentId !== null && keptFor !== undefined && keptFor !== currentId;
  useLayoutEffect(() => {
    if (restoring || !currentId) return;
    if (foreign) queryClient.removeQueries();
    cacheRanch.set(queryClient, currentId);
    if (foreign) recheck((n) => n + 1);
  }, [restoring, currentId, foreign, queryClient]);

  const setActiveRanch = useCallback(
    (id: string) => {
      // Only this ranch's data is on the device: without signal a switch would leave nothing.
      if (!onlineManager.isOnline()) return;
      if (id === activeRanch.id || !ranches.some((ranch) => ranch.id === id)) return;
      setPinned(false);
      setLinkedId(null);
      setChosen({ key: storageKey, id });
      writeStored(storageKey, id);
      setActiveRanchId(id);
      // Reset, not invalidate: the old ranch's data must not show while the new one loads.
      void queryClient.resetQueries();
      cacheRanch.set(queryClient, id);
    },
    [activeRanch.id, ranches, storageKey, queryClient],
  );

  const api = useMemo(
    () => ({
      ranches,
      activeRanch,
      setActiveRanch,
      can: (permission: Permission) => activeRanch.permissions?.includes(permission) ?? false,
      unreadCount: account ? 0 : 4, // The real count arrives with `messages`.
      userName: account ? account.user.first_name : 'María López',
    }),
    [account, ranches, activeRanch, setActiveRanch],
  );
  return (
    <ActiveRanchContext.Provider value={api}>
      {foreign ? null : children}
    </ActiveRanchContext.Provider>
  );
}
