import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { setTokenGetter } from '../../api/client';
import { AuthError, type AuthBackend } from './backend';
import { createFirebaseBackend } from './firebaseBackend';
import { fetchAccount, openSession, type SessionProfile } from './session';
import { setQueueOwner } from '../../offline/queue';
import { refusedWrites } from '../../offline/refused';
import { AuthContext, type AuthApi, type AuthState, type SignUpData } from './useAuth';

// The API's refusals: the account can't be opened, so the Firebase sign-in is undone.
const accountRefusals = new Set(['email_in_use', 'email_required']);

export function AuthProvider({
  backend,
  children,
}: {
  backend?: AuthBackend;
  children: ReactNode;
}) {
  const [auth] = useState(() => backend ?? createFirebaseBackend());
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  // Sign-up fields the token can't carry, sent with the session call the sign-up triggers.
  const pendingProfile = useRef<SessionProfile>();
  const pendingError = useRef<string>();
  const generation = useRef(0);

  const sync = useCallback(async () => {
    const run = ++generation.current;
    setState({ status: 'loading' });
    const token = await auth.getToken();
    if (run !== generation.current) return;
    if (!token) {
      setState({ status: 'signedOut' });
      return;
    }
    const result = await openSession(token, pendingProfile.current);
    if (run !== generation.current) return;
    if (result.ok) {
      pendingProfile.current = undefined;
      setState({ status: 'signedIn', account: result.account, created: result.created });
    } else if (accountRefusals.has(result.code)) {
      pendingProfile.current = undefined;
      pendingError.current = result.code;
      try {
        await auth.signOut();
      } catch {
        // Firebase still thinks it's signed in, but the app must not sit on the splash.
        if (run === generation.current) setState({ status: 'signedOut', error: result.code });
      }
    } else setState({ status: 'sessionError' });
  }, [auth]);

  useEffect(() => {
    setTokenGetter(() => auth.getToken());
    const unsubscribe = auth.onChange((signedIn) => {
      if (signedIn) {
        void sync();
        return;
      }
      generation.current++;
      // Whatever a failed sign-up left behind must not be sent with the next person's account.
      pendingProfile.current = undefined;
      // The cache and the offline queue: one person's unsent records must not go out with the
      // next person's account.
      // Writes still retrying are held, then dropped if someone else signs in (src/offline).
      setQueueOwner(null);
      queryClient.clear();
      refusedWrites.clear();
      setState({ status: 'signedOut', error: pendingError.current });
      pendingError.current = undefined;
    });
    return () => {
      unsubscribe();
      setTokenGetter(null);
    };
  }, [auth, sync, queryClient]);

  // Queued writes go out only with the account that made them.
  const ownerId = state.status === 'signedIn' ? state.account.user.id : null;
  useEffect(() => setQueueOwner(ownerId), [ownerId]);

  const api = useMemo<AuthApi>(
    () => ({
      state,
      signIn: (email, password) => auth.signIn(email.trim(), password),
      signUp: async ({ name, phone, email, password }: SignUpData) => {
        pendingProfile.current = { first_name: name.trim(), phone: phone || undefined };
        try {
          await auth.signUp(email.trim(), password, name.trim());
        } catch (error) {
          pendingProfile.current = undefined;
          throw error;
        }
      },
      signInWith: (provider) => auth.signInWithProvider(provider),
      resetPassword: async (email) => {
        try {
          await auth.sendPasswordReset(email.trim());
        } catch (error) {
          // Same answer whether or not the account exists, so the form can't probe for emails.
          if (error instanceof AuthError && error.code === 'auth/user-not-found') return;
          throw error;
        }
      },
      sendVerificationEmail: () => auth.sendEmailVerification(),
      refreshIdentity: () => auth.refreshIdentity(),
      signOut: () => auth.signOut(),
      retry: () => void sync(),
      refreshAccount: async () => {
        const run = generation.current;
        const account = await fetchAccount();
        // Signed out (or in as someone else) meanwhile: this answer is stale.
        if (run !== generation.current) return;
        setState((current) => (current.status === 'signedIn' ? { ...current, account } : current));
      },
      setUser: (user) =>
        setState((current) =>
          current.status === 'signedIn' && current.account.user.id === user.id
            ? { ...current, account: { ...current.account, user } }
            : current,
        ),
      canChangePassword: () => auth.hasPassword(),
      changePassword: (current, next) => auth.changePassword(current, next),
    }),
    [auth, state, sync],
  );

  return <AuthContext.Provider value={api}>{children}</AuthContext.Provider>;
}
