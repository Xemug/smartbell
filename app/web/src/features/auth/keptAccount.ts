import type { Account } from './session';

/**
 * The signed-in account as last read from the API, kept on the device so the app opens without
 * signal (its ranches and permissions decide what every screen shows). Tied to the identity
 * provider's user: it is never opened for anyone else, and signing out forgets it.
 */
const KEY = 'smartbell.account';

export const keptAccount = {
  read(uid: string | null): Account | null {
    if (!uid) return null;
    try {
      const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
        uid?: unknown;
        account?: Account;
      } | null;
      return kept?.uid === uid && kept.account?.user && Array.isArray(kept.account.ranches)
        ? kept.account
        : null;
    } catch {
      return null; // Storage refused, or not ours: the app then needs the signal to open.
    }
  },
  write(uid: string | null, account: Account) {
    if (!uid) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ uid, account }));
    } catch {
      // Storage refused (private mode): the app opens online only.
    }
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // As above.
    }
  },
};
