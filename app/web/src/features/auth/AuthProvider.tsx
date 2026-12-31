import { onlineManager, useIsRestoring, useQueryClient } from '@tanstack/react-query';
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
import { claimQueue } from '../../offline/connectivity';
import { getQueueOwner, setQueueOwner } from '../../offline/owner';
import { refusedWrites } from '../../offline/refused';
import { useOthersRecords } from '../../offline/usePendingWrites';
import { within } from '../../offline/within';
import { dropPush, leavePush } from '../../push/push';
import type { SignInMethod } from '../../analytics/events';
import { AuthContext, type AuthApi, type AuthState, type SignUpData } from './useAuth';

// The API's refusals: the account can't be opened, so the Firebase sign-in is undone.
const accountRefusals = new Set(['email_in_use', 'email_required']);

/** While the app runs on the kept account, how often the real one is asked for again. */
const REOPEN_EVERY = 60_000;
/** With an account kept on the device, how long the API may take before the app opens with it. */
const SESSION_WAIT = 8000;

export function AuthProvider({
  backend,
  children,
}: {
  backend?: AuthBackend;
  children: ReactNode;
}) {
  const [auth] = useState(() => backend ?? createFirebaseBackend());
  const queryClient = useQueryClient();
  // What the sign-in came to. The app sees `state`, below.
  const [session, setState] = useState<AuthState>({ status: 'loading' });
  // The user whose account is open: they had nothing of anyone else's to delete, or accepted it.
  const [openFor, setOpenFor] = useState<string | null>(null);
  // Sign-up fields the token can't carry, sent with the session call the sign-up triggers.
  const pendingProfile = useRef<SessionProfile>();
  const pendingError = useRef<string>();
  // How the person is signing in, from their tap until the account opens.
  const method = useRef<SignInMethod>();
  const generation = useRef(0);

  // The user asked to sign out, and was warned of what that loses (useGuardedSignOut).
  const deliberate = useRef(false);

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
        if (!quiet) setState({ status: 'signedIn', account, created: false, kept: true });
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
        const { account, created } = result;
        const signIn = method.current || created ? { method: method.current, created } : undefined;
        method.current = undefined;
        setState({ status: 'signedIn', account, created, signIn });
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
      const chosen = deliberate.current;
      deliberate.current = false;
      if (signedIn) {
        void sync();
        return;
      }
      generation.current++;
      // Whatever a failed sign-up left behind must not be sent with the next person's account.
      pendingProfile.current = undefined;
      method.current = undefined;
      // Unsent records are held while no one is signed in, and never go out with the next person's
      // account. A sign-out nobody chose (a revoked session, a refused account) keeps them on the
      // device for their maker; only the screens go.
      setQueueOwner(null);
      setOpenFor(null);
      // Whoever uses this device next must not get this person's alerts.
      void dropPush();
      if (chosen) {
        queryClient.clear();
        refusedWrites.clear();
      } else {
        queryClient.getQueryCache().clear();
        refusedWrites.hold();
      }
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

  // Opening an account deletes what others left on the device, so first the stored records must have
  // been read, and the user must accept losing any that aren't theirs. Once open, never asked again.
  const restoring = useIsRestoring();
  const signedInId = session.status === 'signedIn' ? session.account.user.id : null;
  const waiting = signedInId !== openFor ? signedInId : null;
  const others = useOthersRecords(waiting);
  const state = useMemo<AuthState>(() => {
    if (waiting === null) return session;
    if (restoring) return { status: 'loading' };
    if (others === 0) return session;
    const recorded =
      session.status === 'signedIn' ? session.account.user.usage_recording : undefined;
    return { status: 'othersRecords', count: others, recorded };
  }, [session, waiting, restoring, others]);

  // Kept as it is now, edits included, to open the app without signal.
  const account = state.status === 'signedIn' ? state.account : null;
  useEffect(() => {
    if (account) keptAccount.write(auth.uid(), account);
  }, [account, auth]);

  // Queued writes go out only with the account that made them: theirs now, anyone else's never.
  const ownerId = state.status === 'signedIn' ? state.account.user.id : null;
  useEffect(() => {
    setQueueOwner(ownerId);
    if (!ownerId) return;
    claimQueue(queryClient);
    setOpenFor(ownerId);
  }, [ownerId, queryClient]);

  /** Runs a sign-in the person asked for, remembering how. */
  const signInBy = useCallback(async (by: SignInMethod, work: () => Promise<void>) => {
    method.current = by;
    try {
      await work();
    } catch (error) {
      // Unless they gave up on it and are already signing in another way.
      if (method.current === by) method.current = undefined;
      throw error;
    }
  }, []);

  const api = useMemo<AuthApi>(
    () => ({
      state,
      signIn: (email, password) => signInBy('email', () => auth.signIn(email.trim(), password)),
      signUp: async ({ name, phone, email, password }: SignUpData) => {
        pendingProfile.current = { first_name: name.trim(), phone: phone || undefined };
        try {
          await signInBy('email', () => auth.signUp(email.trim(), password, name.trim()));
        } catch (error) {
          pendingProfile.current = undefined;
          throw error;
        }
      },
      signInWith: (provider) => signInBy(provider, () => auth.signInWithProvider(provider)),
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
      signOut: async () => {
        await leavePush(); // While the API still knows who this is.
        // On the session-error screen no one is in yet: what the device holds may be another's.
        deliberate.current = getQueueOwner() !== null;
        try {
          await auth.signOut();
        } catch (error) {
          deliberate.current = false;
          throw error;
        }
      },
      deleteOthersRecords: () => setOpenFor(signedInId),
      retry: () => void sync(),
      refreshAccount: async () => {
        const run = generation.current;
        const account = await fetchAccount();
        // Signed out (or in as someone else) meanwhile: this answer is stale.
        if (run !== generation.current) return;
        setState((current) =>
          current.status === 'signedIn' ? { ...current, account, kept: false } : current,
        );
      },
      setUser: (user) =>
        setState((current) =>
          current.status === 'signedIn' && current.account.user.id === user.id
            ? { ...current, account: { ...current.account, user }, kept: false }
            : current,
        ),
      uid: () => auth.uid(),
      canChangePassword: () => auth.hasPassword(),
      changePassword: (current, next) => auth.changePassword(current, next),
    }),
    [auth, state, signedInId, sync, signInBy],
  );

  return <AuthContext.Provider value={api}>{children}</AuthContext.Provider>;
}
