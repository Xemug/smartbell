import { createContext, useContext } from 'react';

import type { SignInMethod } from '../../analytics/events';
import type { SocialProvider } from './backend';
import type { Account } from './session';

/** A new account, or someone signing in by hand; reopening the app is neither. One object for each,
 * so it is counted once. The method is unknown when the page was reloaded halfway. */
export interface SignIn {
  method?: SignInMethod;
  created: boolean;
}

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut'; error?: string }
  /** `kept`: the account as last read on this device, until the API answers. */
  | { status: 'signedIn'; account: Account; created: boolean; kept?: boolean; signIn?: SignIn }
  /** The session answered, but the device holds `count` records someone else made, which opening
   * this account deletes. Nothing opens until the user accepts that or signs out. `recorded`: this
   * account's answer to usage recording. */
  | { status: 'othersRecords'; count: number; recorded?: boolean }
  /** Firebase signed in but our API could not open the account; the user can retry. */
  | { status: 'sessionError' };

export interface SignUpData {
  name: string;
  phone: string;
  email: string;
  password: string;
}

export interface AuthApi {
  state: AuthState;
  signIn(email: string, password: string): Promise<void>;
  signUp(data: SignUpData): Promise<void>;
  signInWith(provider: SocialProvider): Promise<void>;
  resetPassword(email: string): Promise<void>;
  /** Sends the confirm-your-email link; accepting an invite needs a confirmed address. */
  sendVerificationEmail(): Promise<void>;
  /** Picks up a just-confirmed email in the token the API sees. */
  refreshIdentity(): Promise<void>;
  signOut(): Promise<void>;
  /** From `othersRecords`: opens the account, which deletes the others' records. */
  deleteOthersRecords(): void;
  retry(): void;
  /** Re-reads the account (profile and ranches) after an edit, so the shell shows it. */
  refreshAccount(): Promise<void>;
  /** Swaps in a profile the API just returned, without another round trip. */
  setUser(user: Account['user']): void;
  /** The Firebase uid, which is also who the user is in RevenueCat. */
  uid(): string | null;
  canChangePassword(): boolean;
  changePassword(current: string, next: string): Promise<void>;
}

export const AuthContext = createContext<AuthApi | null>(null);

export function useAuth(): AuthApi {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth needs an AuthProvider above it');
  return auth;
}

/** For chrome that also renders without auth, such as the shell in its own tests. */
export function useOptionalAuth(): AuthApi | null {
  return useContext(AuthContext);
}
