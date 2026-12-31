import { useEffect } from 'react';

import { useAuth } from '../features/auth/useAuth';
import { allowClarity } from './clarity';
import { deviceAllowsRecording, keepOnDevice } from './usageRecording';

/** Applies the person's answer to being recorded: the account's once it is open, this device's
 * while nobody is signed in. Until either is known nothing records. Draws nothing. */
export function UsageRecordingSync() {
  const { state } = useAuth();
  const signedOut = state.status === 'signedOut';
  // Missing in an account kept on the device by an older version: wait for the real one.
  const answer: boolean | undefined =
    state.status === 'signedIn' ? state.account.user.usage_recording : undefined;
  useEffect(() => {
    if (answer !== undefined) {
      keepOnDevice(answer);
      allowClarity(answer);
    } else if (signedOut) {
      const kept = deviceAllowsRecording();
      if (kept !== null) allowClarity(kept);
    }
  }, [answer, signedOut]);
  return null;
}
