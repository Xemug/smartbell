import { useMutation } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';

import { api, setTermsRequiredListener } from '../../api/client';
import { HOME_PATH } from '../../app/navigation';
import { useActiveRanch } from '../../app/useActiveRanch';
import { SignalButton } from '../../offline/SignalButton';
import { useGuardedSignOut } from '../../offline/useGuardedSignOut';
import { useOnline } from '../../offline/useOnline';
import { recall, remember } from '../../push/remember';
import { Banner } from '../../ui/Banner';
import { Button } from '../../ui/Button';
import { Checkbox } from '../../ui/Checkbox';
import { Illustration } from '../../ui/icons/Illustration';
import { useOptionalAuth, type AuthApi } from '../auth/useAuth';
import type { Account } from '../auth/session';
import { refusal } from '../config/api';
import { useOpenDemo } from '../onboarding/demo/useDemoRanch';
import { MEMBERSHIP_PATH, OFFER_PATH } from '../onboarding/paths';
import { termsVersion } from './documents';
import { LegalLink } from './LegalLink';
import { LegalNotice } from './LegalText';

type User = Account['user'];

const ASK_AGAIN_AFTER = 7 * 24 * 60 * 60 * 1000;
const putOffKey = (userId: string) => `smartbell.terms.putOff.${userId}`;
const putOffLately = (userId: string) =>
  Date.now() - Number(recall(putOffKey(userId)) ?? 0) < ASK_AGAIN_AFTER;

/** Screens of the demo ranch that are about the real one: paying, and adding ranches. */
const REAL_PATHS = [OFFER_PATH, MEMBERSHIP_PATH, '/config/ranchos'];

/** Without signal nobody can accept, so whoever could still wait when last heard from goes in. */
function isRequired({ status, due_at: due }: User['terms'], online: boolean): boolean {
  return status === 'REQUIRED' || (online && !!due && Date.parse(due) <= Date.now());
}

/**
 * Asks for the terms in place of the app. Without them a new account has only the demo ranch, and
 * the API holds to that too. Whoever had an account before can put it off, 7 days at a time, until
 * their 30 days are up. If that happens while a screen is open, they are asked on leaving it: a
 * half-filled form stays, and what they save waits in the queue.
 */
export function TermsGate({ children }: { children: ReactNode }) {
  const auth = useOptionalAuth();
  const online = useOnline();
  const { activeRanch } = useActiveRanch();
  const { pathname } = useLocation();
  const user = auth?.state.status === 'signedIn' ? auth.state.account.user : null;
  // Who may put it off is asked only as the app opens: later, it would take a half-filled form away.
  // Without signal they couldn't accept.
  const [ask, setAsk] = useState(
    () => online && user?.terms?.status === 'PENDING' && !putOffLately(user.id),
  );
  // An account kept on the device by an older version has no terms.
  const pending = user?.terms && user.terms.status !== 'ACCEPTED' ? user.terms : null;
  const required = !!pending && isRequired(pending, online);
  const allowed =
    !pending || (required ? activeRanch.is_demo && !REAL_PATHS.includes(pathname) : !ask);
  const here = `${activeRanch.id} ${pathname}`;
  // The screen they were let into last.
  const [openAt, setOpenAt] = useState<string | null>(null);
  if (allowed && openAt !== here) setOpenAt(here);

  // The API may close the ranch before this device's clock says so.
  const refresh = auth?.refreshAccount;
  const heard = pending?.status === 'REQUIRED';
  useEffect(() => {
    if (!refresh || heard) return;
    let asked = false;
    setTermsRequiredListener(() => {
      if (asked) return;
      asked = true;
      void refresh().catch(() => {
        asked = false;
      });
    });
    return () => setTermsRequiredListener(null);
  }, [refresh, heard]);

  if (!auth || !user || allowed || openAt === here) return children;
  return <AcceptTerms auth={auth} user={user} required={required} onPutOff={() => setAsk(false)} />;
}

function AcceptTerms({
  auth,
  user,
  required,
  onPutOff,
}: {
  auth: AuthApi;
  user: User;
  required: boolean;
  onPutOff: () => void;
}) {
  const { t, i18n } = useTranslation();
  const online = useOnline();
  const navigate = useNavigate();
  const { activeRanch } = useActiveRanch();
  const demo = useOpenDemo();
  const signOut = useGuardedSignOut(() => void auth.signOut());
  const [checked, setChecked] = useState(false);
  const [missing, setMissing] = useState(false);
  const answer = useMutation({
    networkMode: 'always',
    mutationFn: async (accept: boolean) => {
      const { data, error, response } = await api.PUT('/api/users/me/terms', {
        body: { accept, version: termsVersion },
      });
      if (!data) throw refusal(error, response);
      return data;
    },
    onSuccess: (updated) => auth.setUser(updated),
  });

  const notNow = () => {
    if (!required) {
      // They go in whether or not this is saved: if not, their 30 days start the next time.
      answer.mutate(false);
      remember(putOffKey(user.id), String(Date.now()));
      onPutOff();
    } else if (activeRanch.is_demo) navigate(HOME_PATH);
    else demo.open();
  };

  const due = user.terms.due_at;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-4 bg-neutral-1 px-4 py-8">
      <Illustration name="logo" alt="" className="mx-auto h-16" />
      <h1 className="text-center text-primary ramp-page-title">{t('legal.accept.title')}</h1>
      <p className="text-center type-body-lg">
        {t(required ? 'legal.accept.body' : 'legal.accept.bodyOptional')}
      </p>
      {!required && (
        <p className="text-center text-secondary-text type-body-md">
          {due
            ? t('legal.accept.until', {
                date: new Date(due).toLocaleDateString(i18n.language, { dateStyle: 'long' }),
              })
            : t('legal.accept.thirtyDays')}
        </p>
      )}
      <LegalNotice defaultOpen />
      <Checkbox
        value={checked}
        onChange={(value) => {
          setChecked(value);
          if (value) setMissing(false);
        }}
        aria-label={t('legal.accept.boxFull')}
        label={
          <span className="block type-body-md">
            <Trans
              i18nKey="legal.accept.box"
              components={{
                terms: <LegalLink name="terms">{null}</LegalLink>,
                privacy: <LegalLink name="privacy">{null}</LegalLink>,
              }}
            />
          </span>
        }
        error={missing ? t('legal.accept.missing') : undefined}
      />
      {answer.isError && <Banner tone="error">{t('legal.accept.error')}</Banner>}
      {demo.isError && <Banner tone="error">{t('demo.openError')}</Banner>}
      {!online && <p className="text-secondary-text type-body-sm">{t('offline.needsSignal')}</p>}
      <SignalButton
        size="lg"
        fullWidth
        loading={answer.isPending}
        disabled={demo.isPending}
        onClick={() => (checked ? answer.mutate(true) : setMissing(true))}
      >
        {t('legal.accept.continue')}
      </SignalButton>
      <Button
        variant="outline"
        size="lg"
        fullWidth
        loading={demo.isPending}
        disabled={answer.isPending}
        onClick={notNow}
      >
        {t(required ? 'legal.accept.demo' : 'legal.accept.later')}
      </Button>
      <Button variant="ghost" onClick={signOut.request}>
        {t('shell.logout')}
      </Button>
      {signOut.dialog}
    </main>
  );
}
