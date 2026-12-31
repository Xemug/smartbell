import { useEffect } from 'react';

import { useAuth, type AuthState } from '../features/auth/useAuth';
import { allowClarity, clarityRecording } from './clarity';
import { deviceAllowsRecording, keepOnDevice } from './usageRecording';

/** The account's answer, if it can be trusted yet. A yes kept on the device can't: they may have
 * said no on another one since. */
function accountAnswer(state: AuthState): boolean | undefined {
  if (state.status === 'othersRecords') return state.recorded === false ? false : undefined;
  if (state.status !== 'signedIn') return undefined;
  const answer: boolean | undefined = state.account.user.usage_recording;
  return state.kept && answer ? undefined : answer;
}

/** Applies the person's answer to being recorded: the account's once it is known, this device's last
 * one while nobody is signed in. Nothing starts recording before that. Draws nothing. */
export function UsageRecordingSync() {
  const { state, refreshAccount } = useAuth();
  const signedOut = state.status === 'signedOut';
  const answer = accountAnswer(state);
  useEffect(() => {
    if (answer !== undefined) {
      keepOnDevice(answer);
      allowClarity(answer);
    } else if (signedOut) {
      const kept = deviceAllowsRecording();
      if (kept !== null) allowClarity(kept);
    }
  }, [answer, signedOut]);

  // An installed app stays open for days: coming back to it asks whether they said no elsewhere.
  const signedIn = state.status === 'signedIn';
  useEffect(() => {
    if (!signedIn) return;
    const ask = () => {
      if (document.visibilityState !== 'visible' || !clarityRecording()) return;
      refreshAccount().catch(() => {
        // No answer: asked again the next time.
      });
    };
    document.addEventListener('visibilitychange', ask);
    return () => document.removeEventListener('visibilitychange', ask);
  }, [signedIn, refreshAccount]);
  return null;
}
