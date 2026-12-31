import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Events, PayBy, Place } from '../../analytics/events';
import { track } from '../../analytics/mixpanel';
import { useActiveRanch, type Ranch } from '../../app/useActiveRanch';
import { useOnline } from '../../offline/useOnline';
import { useOptionalAuth } from '../auth/useAuth';
import { usePlan } from '../config/users/api';
import { termsUrl } from '../legal/documents';
import { attempt, type Sale } from './attempt';
import { buy, canPayByCard, openShop, type Plan, type Prices, type Shop } from './billing';

/** How often the API is asked for Pro after a payment, and when the wait counts as long. Tests
 * shorten them. */
export const activation = { every: 2000, slowAfter: 45_000, everyWhenSlow: 15_000 };

/** How often RevenueCat is asked about a payment that couldn't be confirmed, and how long after it
 * began "no" is believed. The SDK itself gives up on one after 30 seconds. */
export const doubt = { every: 5000, lasts: 120_000 };

export type CheckoutPhase =
  | { kind: 'loading' }
  /** No card payments here (not set up, no signal, prices unread): the plans open WhatsApp. */
  | { kind: 'whatsapp' }
  /** Pro here is someone else's to buy. `own` is a ranch of theirs, where they can. */
  | { kind: 'notOwner'; hasPro: boolean; own: Ranch | null }
  | { kind: 'ready'; prices: Prices }
  /** The checkout ended, and RevenueCat is being asked whether they paid. */
  | { kind: 'checking' }
  /** It can't be told whether they paid. RevenueCat is asked again until it can. */
  | { kind: 'unconfirmed' }
  /** Paid; the API doesn't say Pro yet. */
  | { kind: 'activating'; slow: boolean }
  | { kind: 'pro'; manageUrl: string | null };

export interface Checkout {
  place: Place;
  phase: CheckoutPhase;
  /** Whether they have Pro was asked, or can't be: `phase` may offer plans before that. */
  asked: boolean;
  /** Paid, or found paid, while this screen was open: it says so instead of moving on. */
  paidHere: boolean;
  /** The plan whose checkout is open. */
  buying: Plan | null;
  /** How the last try ended, when it sold nothing. */
  notice: 'closed' | 'failed' | 'notStarted' | 'notFound' | null;
  choose: (plan: Plan) => void;
}

/** How the plans on screen are paid, or null when they aren't showing. */
export function plansShown({ phase, asked }: Checkout): PayBy | null {
  if (!asked) return null;
  if (phase.kind === 'whatsapp') return { pay_by: 'whatsapp' };
  return phase.kind === 'ready'
    ? { pay_by: 'card', currency: phase.prices.monthly.currency }
    : null;
}

const RESULT = {
  closed: 'closed',
  failed: 'failed',
  notStarted: 'not_started',
  unconfirmed: 'unconfirmed',
} as const satisfies Record<string, Events['Checkout not completed']['result']>;

/** Buying the membership with a card, from the prices to the API saying Pro. */
export function useCheckout({ place, onPaid }: { place: Place; onPaid?: () => void }): Checkout {
  const { i18n } = useTranslation();
  const queryClient = useQueryClient();
  const auth = useOptionalAuth();
  const { activeRanch, ranches } = useActiveRanch();
  const online = useOnline();
  const uid = auth?.uid() ?? null;
  const email = auth?.state.status === 'signedIn' ? auth.state.account.user.email : undefined;
  // Pro is the owner's, and covers the ranches they own: only they can buy it.
  const isOwner = activeRanch.role === 'DUENO';
  const sellsHere = isOwner && uid !== null && canPayByCard();

  const [shop, setShop] = useState<Shop | 'failed' | null>(null);
  const [reads, setReads] = useState(0);
  const [paid, setPaid] = useState(false);
  const [doubtSince, setDoubtSince] = useState(() => attempt.since(uid));
  const [checking, setChecking] = useState(false);
  const [buying, setBuying] = useState<Plan | null>(null);
  const [notice, setNotice] = useState<Checkout['notice']>(null);
  const [slow, setSlow] = useState(false);
  const [paidHere, setPaidHere] = useState(false);
  const open = useRef(false);

  const record = shop === 'failed' ? null : shop;
  const waiting = isOwner && (paid || record?.holdsPro === true);
  const plan = usePlan({
    pollEvery: waiting && (slow ? activation.everyWhenSlow : activation.every),
  });
  const hasPro = plan.data?.has_pro;
  // An answer kept on the device may be from before a Pro they have had for days.
  const activating = waiting && !hasPro && (paid || plan.isFetchedAfterMount);
  const inDoubt = doubtSince !== null && !waiting && !hasPro;

  useEffect(() => {
    if (!sellsHere || !online) return;
    let current = true;
    openShop(uid).then(
      (read) => {
        if (!current) return;
        setShop(read);
        if (doubtSince === null) return;
        // Another tab goes on saying it while its checkout is open, so the latest word counts.
        const latest = Math.max(doubtSince, attempt.since(uid) ?? 0);
        const believed = Date.now() - latest >= doubt.lasts;
        if (!read.holdsPro && !believed) return;
        const sale = read.holdsPro && attempt.takeSale(uid);
        if (sale) track('Membership purchased', sale);
        attempt.end(uid);
        setDoubtSince(null);
        if (!read.holdsPro) setNotice('notFound');
      },
      (error: unknown) => {
        if (!current) return;
        console.warn('billing: could not open the shop', error);
        // What was read before still stands: a payment it showed is not undone.
        setShop((last) => last ?? 'failed');
      },
    );
    return () => {
      current = false;
    };
  }, [sellsHere, online, uid, reads, doubtSince]);

  useEffect(() => {
    if (!inDoubt || !online) return;
    const timer = setInterval(() => setReads((count) => count + 1), doubt.every);
    return () => clearInterval(timer);
  }, [inDoubt, online]);

  useEffect(() => {
    if (!activating) return;
    setPaidHere(true);
    const timer = setTimeout(() => setSlow(true), activation.slowAfter);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [activating]);

  // Pro opens things all over the app (users, ranches, tasks), so everything is read again.
  const unlocked = paidHere && hasPro === true;
  const refreshAccount = auth?.refreshAccount;
  useEffect(() => {
    if (!unlocked) return;
    void queryClient.invalidateQueries();
    setReads((count) => count + 1); // RevenueCat now has the link to cancel.
    refreshAccount?.().catch(() => undefined);
    // Once, when it unlocks: `refreshAccount` changes with the account it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked, queryClient]);

  const { refetch } = plan;
  const choose = async (chosen: Plan) => {
    // A second tap before the buttons are drawn disabled must not open a second checkout.
    if (open.current || uid === null) return;
    setNotice(null);
    const price = record?.prices?.[chosen];
    const what = { plan: chosen, place, currency: price?.currency };
    const sale: Sale = { ...what, amount: price?.amount };
    const unsold = (how: keyof typeof RESULT) =>
      track('Checkout not completed', { ...what, result: RESULT[how] });
    if (!online) {
      setNotice('notStarted');
      unsold('notStarted');
      return;
    }
    // Another tab has a checkout open, or left one in doubt.
    const elsewhere = attempt.since(uid);
    if (elsewhere !== null && Date.now() - elsewhere < doubt.lasts) {
      setDoubtSince(elsewhere);
      unsold('notStarted');
      return;
    }
    open.current = true;
    setBuying(chosen);
    let stillOpen: ReturnType<typeof setInterval> | undefined;
    let opened = false;
    let kept = false;
    try {
      const fresh = await refetch();
      if (fresh.data?.has_pro) return;
      if (fresh.isError || !fresh.data) {
        setNotice('notStarted');
        unsold('notStarted');
        return;
      }
      const result = await buy(uid, chosen, {
        email,
        language: i18n.language,
        termsUrl,
        // Said again while it is open: a card can take longer to type than the doubt lasts.
        onOpen: () => {
          opened = true;
          track('Checkout opened', what);
          attempt.start(uid);
          kept = attempt.keepSale(uid, sale);
          stillOpen = setInterval(() => attempt.start(uid), doubt.lasts / 4);
        },
        onChecking: () => setChecking(true),
      });
      if (result !== 'paid') unsold(result);
      // Paid without a checkout: they already had it, and nothing was sold here. Kept but gone:
      // another tab found the payment first, and counted it.
      else if (opened && (!kept || attempt.takeSale(uid))) track('Membership purchased', sale);
      if (result === 'unconfirmed') {
        // From now, not from when the checkout opened: they may have taken minutes to pay.
        attempt.start(uid);
        setDoubtSince(Date.now());
        return;
      }
      attempt.end(uid);
      if (result === 'paid') {
        setPaid(true);
        setPaidHere(true); // Also when the API knew first, and there is nothing to wait for.
        onPaid?.();
      } else setNotice(result);
    } finally {
      clearInterval(stillOpen);
      open.current = false;
      setChecking(false);
      setBuying(null);
    }
  };

  const phase = ((): CheckoutPhase => {
    if (!isOwner)
      return {
        kind: 'notOwner',
        hasPro: hasPro === true,
        own: ranches.find((ranch) => ranch.role === 'DUENO') ?? null,
      };
    if (activating) return { kind: 'activating', slow };
    if (hasPro) return { kind: 'pro', manageUrl: record?.manageUrl ?? null };
    if (checking) return { kind: 'checking' };
    if (inDoubt) return { kind: 'unconfirmed' };
    if (waiting) return { kind: 'loading' };
    // Once a checkout is open the page stays as it is, whatever the signal does.
    if (!sellsHere || (!online && buying === null)) return { kind: 'whatsapp' };
    if (plan.isError || shop === 'failed') return { kind: 'whatsapp' };
    if (hasPro === undefined || shop === null) return { kind: 'loading' };
    return shop.prices ? { kind: 'ready', prices: shop.prices } : { kind: 'whatsapp' };
  })();

  const asked = !plan.isPending || plan.isPaused;
  return { place, phase, asked, paidHere, buying, notice, choose: (p) => void choose(p) };
}
