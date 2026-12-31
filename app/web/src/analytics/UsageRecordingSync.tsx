import { useEffect, useRef } from 'react';

import { useAuth, type AuthState } from '../features/auth/useAuth';
import { allowClarity, clarityRecording } from './clarity';
import { allowMixpanel, mixpanelSending } from './mixpanel';
import { deviceAllowsRecording, keepOnDevice, USAGE_RECORDING_KEY } from './usageRecording';

/** The account's answer, if it can be trusted yet. A yes kept on the device can't: they may have
 * said no on another one since. */
function accountAnswer(state: AuthState): boolean | undefined {
  if (state.status === 'othersRecords') return state.recorded === false ? false : undefined;
  if (state.status !== 'signedIn') return undefined;
  const answer: boolean | undefined = state.account.user.usage_recording;
  return state.kept && answer ? undefined : answer;
}

/** Applies the person's answer to being recorded: the account's once it is known, this device's last
 * one while nobody is signed in. Nothing starts recording before that. Mixpanel also counts visitors
 * on a device that never answered (founder, 2026-12-31). Draws nothing. */
export function UsageRecordingSync() {
  const { state, refreshAccount } = useAuth();
  const signedOut = state.status === 'signedOut';
  const answer = accountAnswer(state);
  // For a device that couldn't store it.
  const last = useRef<boolean>();
  useEffect(() => {
    if (answer !== undefined) {
      last.current = answer;
      keepOnDevice(answer);
      allowClarity(answer);
      allowMixpanel(answer);
    } else if (signedOut) {
      const kept = deviceAllowsRecording();
      if (kept !== null) allowClarity(kept);
      allowMixpanel(kept ?? last.current ?? true);
    } else allowMixpanel(null); // Someone is signing in: what they do waits for their answer.
  }, [answer, signedOut]);

  // Switched off in another tab. Clarity listens for itself.
  useEffect(() => {
    const heard = ({ key, newValue }: StorageEvent) => {
      if (key === USAGE_RECORDING_KEY && newValue === 'off') allowMixpanel(false);
    };
    window.addEventListener('storage', heard);
    return () => window.removeEventListener('storage', heard);
  }, []);

  // An installed app stays open for days: coming back to it asks whether they said no elsewhere.
  const signedIn = state.status === 'signedIn';
  useEffect(() => {
    if (!signedIn) return;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      if (!clarityRecording() && !mixpanelSending()) return;
      refreshAccount().catch(() => {
        // No answer: asked again the next time.
      });
    };
    document.addEventListener('visibilitychange', ask);
    return () => document.removeEventListener('visibilitychange', ask);
  }, [signedIn, refreshAccount]);
  return null;
}
