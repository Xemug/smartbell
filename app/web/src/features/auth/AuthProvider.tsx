import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { setTokenGetter } from '../../api/client';
import { AuthError, type AuthBackend } from './backend';
import { createFirebaseBackend } from './firebaseBackend';
import { noAnswer } from '../../offline/errors';
import { keptAccount } from './keptAccount';
import {
  fetchAccount,
  openSession,
  type Account,
  type SessionProfile,
  type SessionResult,
} from './session';
import { setQueueOwner } from '../../offline/queue';
import { refusedWrites } from '../../offline/refused';
import { AuthContext, type AuthApi, type AuthState, type SignUpData } from './useAuth';

// The API's refusals: the account can't be opened, so the Firebase sign-in is undone.
const accountRefusals = new Set(['email_in_use', 'email_required']);

/** While the app runs on the kept account, how often the real one is asked for again. */
const REOPEN_EVERY = 60_000;
/** With an account kept on the device, how long the API may take before the app opens with it. */
const SESSION_WAIT = 8000;

/** Rejects if `work` takes longer than `ms`. */
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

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

  // Opened with the kept account: the real one is read as soon as there is signal.
  const openedOffline = useRef(false);

  /** Opens the session. `quiet` re-reads an account opened offline, without leaving the app. */
  const sync = useCallback(
    async ({ quiet = false } = {}) => {
      const run = ++generation.current;
      if (!quiet) {
        openedOffline.current = false;
        setState({ status: 'loading' });
      }
      // Without signal the app opens with the account as last read, if it is this same user's.
      const kept = pendingProfile.current ? null : keptAccount.read(auth.uid());
      const openKept = (account: Account) => {
        openedOffline.current = true;
        if (!quiet) setState({ status: 'signedIn', account, created: false });
      };
      if (kept && !onlineManager.isOnline()) {
        openKept(kept);
        return;
      }
      let result: SessionResult;
      try {
        const token = await (kept ? within(auth.getToken(), SESSION_WAIT) : auth.getToken());
        if (run !== generation.current) return;
        if (!token) {
          setState({ status: 'signedOut' });
          return;
        }
        result = await openSession(
          token,
          pendingProfile.current,
          kept ? AbortSignal.timeout(SESSION_WAIT) : undefined,
        );
      } catch {
        // An expired token can't be renewed without signal either.
        result = { ok: false, code: 'network' };
      }
      if (run !== generation.current) return;
      if (!result.ok && kept && noAnswer(result)) {
        openKept(kept);
        return;
      }
      openedOffline.current = false;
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
    },
    [auth],
  );

  useEffect(() => {
    const reopen = () => {
      if (openedOffline.current && onlineManager.isOnline() && !document.hidden)
        void sync({ quiet: true });
    };
    const stopOnline = onlineManager.subscribe(reopen);
    document.addEventListener('visibilitychange', reopen);
    // The phone may say it has signal all along while the API doesn't answer.
    const again = setInterval(reopen, REOPEN_EVERY);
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
      keptAccount.clear();
      openedOffline.current = false;
      setState({ status: 'signedOut', error: pendingError.current });
      pendingError.current = undefined;
    });
    return () => {
      unsubscribe();
      stopOnline();
      clearInterval(again);
      document.removeEventListener('visibilitychange', reopen);
      setTokenGetter(null);
    };
  }, [auth, sync, queryClient]);

  // Kept as it is now, edits included, to open the app without signal.
  const account = state.status === 'signedIn' ? state.account : null;
  useEffect(() => {
    if (account) keptAccount.write(auth.uid(), account);
  }, [account, auth]);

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
