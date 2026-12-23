import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { invitationPath, pendingInvitation } from '../config/users/invitationLink';
import { OthersRecordsDialog } from './OthersRecordsDialog';
import { SplashScreen } from './SplashScreen';
import { useAuth } from './useAuth';
import { useGuardedSignOut } from '../../offline/useGuardedSignOut';
import { rememberLinkedRanch } from '../../app/linkedRanch';

export const FIRST_COW_PATH = '/primera-vaca';
const HOME_PATH = '/bienvenida';

function SessionError() {
  const { t } = useTranslation();
  const { retry, signOut } = useAuth();
  const guarded = useGuardedSignOut(() => void signOut());
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-4">
      <EmptyState illustration="cow-sad" title={t('auth.sessionError')} />
      <Button onClick={retry}>{t('auth.retry')}</Button>
      <Button variant="ghost" onClick={guarded.request}>
        {t('shell.logout')}
      </Button>
      {guarded.dialog}
    </main>
  );
}

/** The app itself: signed-out visitors go to the V4 Home, keeping where they were headed. */
export function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <SplashScreen />;
  // Asked on the Home, without this page: it may be the previous person's.
  if (state.status === 'othersRecords') return <Navigate to={HOME_PATH} replace />;
  if (state.status === 'sessionError') return <SessionError />;
  if (state.status === 'signedOut') {
    // An email link's ranch outlives the sign-in, even if the return path is lost on the way.
    rememberLinkedRanch(location.search);
    return <Navigate to={HOME_PATH} replace state={{ from: location }} />;
  }
  return <Outlet />;
}

function safeReturnPath(state: unknown): string {
  const from = (state as { from?: { pathname?: unknown; search?: unknown } } | null)?.from;
  const path = from?.pathname;
  // Only an in-app path: never a protocol-relative "//host" that would leave the site.
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return '/';
  // The query comes along: an email link's `?rancho=` picks the ranch it is about.
  const search = typeof from?.search === 'string' && from.search.startsWith('?') ? from.search : '';
  return path + search;
}

/** Home, log-in and sign-up. A new account goes to the first-cow step, others back in, and an
 * invitee back to their invite. */
export function GuestOnly() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <SplashScreen />;
  if (state.status === 'othersRecords') {
    // The page to return to may be the previous person's, so it is forgotten: whoever goes on starts
    // at their own home. Going back stays on the Home, which says the records are still here.
    if (location.pathname !== HOME_PATH || location.state)
      return <Navigate to={HOME_PATH} replace />;
    return (
      <>
        <SplashScreen />
        <OthersRecordsDialog />
      </>
    );
  }
  if (state.status === 'signedIn') {
    // Someone who came from an invite link goes back to it to accept, new account or not.
    const invitation = pendingInvitation();
    const to = invitation
      ? invitationPath(invitation)
      : state.created
        ? FIRST_COW_PATH
        : safeReturnPath(location.state);
    return <Navigate to={to} replace />;
  }
  if (state.status === 'sessionError') return <SessionError />;
  return <Outlet />;
}
