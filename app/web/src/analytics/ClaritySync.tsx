import { useEffect } from 'react';

import { useActiveRanch } from '../app/useActiveRanch';
import { useOptionalAuth } from '../features/auth/useAuth';
import { tagClarity } from './clarity';

/** Keeps the Clarity recording tagged with the signed-in person and their ranch. Draws nothing. */
export function ClaritySync() {
  const auth = useOptionalAuth();
  const { activeRanch } = useActiveRanch();
  const uid = auth?.state.status === 'signedIn' ? auth.uid() : null;
  const isDemo = activeRanch.id ? Boolean(activeRanch.is_demo) : undefined;
  useEffect(() => {
    tagClarity({ uid, isDemo });
  }, [uid, isDemo]);
  // Signing out unmounts the shell: the pages after it are nobody's.
  useEffect(() => () => tagClarity({}), []);
  return null;
}
