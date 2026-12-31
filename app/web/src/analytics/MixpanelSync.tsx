import { useEffect, useRef } from 'react';

import { useActiveRanch } from '../app/useActiveRanch';
import { useAuth, type SignIn } from '../features/auth/useAuth';
import { pendingInvitation } from '../features/config/users/invitationLink';
import type { SignInMethod } from './events';
import { setDemo, setPerson, track } from './mixpanel';

const SIGN_UP = {
  google: 'User > Sign Up Google',
  apple: 'User > Sign Up Apple',
  email: 'User > Sign Up Regular',
} as const satisfies Record<SignInMethod, string>;

/** Tells Mixpanel who is signed in, and counts their sign-in or new account. Draws nothing. */
export function MixpanelPerson() {
  const { state, uid } = useAuth();
  const signedIn = state.status === 'signedIn';
  const signedOut = state.status === 'signedOut';
  const id = signedIn ? uid() : null;
  useEffect(() => {
    if (id || signedOut) setPerson(id);
  }, [id, signedOut]);

  const signIn = signedIn ? state.signIn : undefined;
  const counted = useRef<SignIn>();
  useEffect(() => {
    if (!signIn || counted.current === signIn) return;
    counted.current = signIn;
    const { method, created } = signIn;
    if (created) {
      const invited = pendingInvitation() !== null;
      track('User > Sign Up General', { method, invited });
      if (method) track(SIGN_UP[method], { invited });
    } else if (method) track('Login', { method });
  }, [signIn]);
  return null;
}

/** Marks what happens in the demo ranch. Draws nothing. */
export function MixpanelRanch() {
  const { activeRanch } = useActiveRanch();
  const demo = Boolean(activeRanch.is_demo);
  useEffect(() => setDemo(demo), [demo]);
  // Signing out unmounts the shell. False, not unknown: the reports leave out what has neither.
  useEffect(() => () => setDemo(false), []);
  return null;
}
