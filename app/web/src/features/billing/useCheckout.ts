import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { termsUrl } from '../../app/config';
import { useActiveRanch } from '../../app/useActiveRanch';
import { useOnline } from '../../offline/useOnline';
import { useOptionalAuth } from '../auth/useAuth';
import { usePlan } from '../config/users/api';
import { buy, canPayByCard, openShop, type Plan, type Prices, type Shop } from './billing';

/** How often the API is asked for Pro after a payment, and when the wait counts as long. Tests
 * shorten them. */
export const activation = { every: 2000, slowAfter: 45_000, everyWhenSlow: 15_000 };

export type CheckoutPhase =
  | { kind: 'loading' }
  /** No card payments here (not set up, no signal, prices unread): the plans open WhatsApp. */
  | { kind: 'whatsapp' }
  | { kind: 'notOwner' }
  | { kind: 'ready'; prices: Prices }
  /** It can't be told whether they paid, so paying waits until RevenueCat can be read. */
  | { kind: 'unconfirmed' }
  /** Paid; the API doesn't say Pro yet. */
  | { kind: 'activating'; slow: boolean }
  | { kind: 'pro'; manageUrl: string | null };

export interface Checkout {
  phase: CheckoutPhase;
  /** Paid, or found paid, while this screen was open: it says so instead of moving on. */
  paidHere: boolean;
  /** The plan whose checkout is open. */
  buying: Plan | null;
  /** How the last try ended, when it sold nothing. */
  notice: 'closed' | 'failed' | 'notStarted' | null;
  choose: (plan: Plan) => void;
  /** From `unconfirmed`: asks RevenueCat again. */
  check: () => void;
}

/** Buying the membership with a card, from the prices to the API saying Pro. */
export function useCheckout({ onPaid }: { onPaid?: () => void } = {}): Checkout {
  const { i18n } = useTranslation();
  const queryClient = useQueryClient();
  const auth = useOptionalAuth();
  const { activeRanch } = useActiveRanch();
  const online = useOnline();
  const uid = auth?.uid() ?? null;
  const email = auth?.state.status === 'signedIn' ? auth.state.account.user.email : undefined;
  // Pro is the owner's, and covers the ranches they own: only they can buy it.
  const isOwner = activeRanch.role === 'DUENO';
  const sellsHere = isOwner && uid !== null && canPayByCard();

  const [shop, setShop] = useState<Shop | 'failed' | null>(null);
  const [reads, setReads] = useState(0);
  const [paid, setPaid] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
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
  const activating = waiting && hasPro === false;

  useEffect(() => {
    if (!sellsHere || !online) return;
    let current = true;
    openShop(uid).then(
      (read) => {
        if (!current) return;
        setShop(read);
        setUnconfirmed(false);
      },
      (error: unknown) => {
        if (!current) return;
        console.warn('billing: could not open the shop', error);
        setShop('failed');
      },
    );
    return () => {
      current = false;
    };
  }, [sellsHere, online, uid, reads]);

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
    open.current = true;
    setBuying(chosen);
    setNotice(null);
    try {
      const fresh = await refetch();
      if (fresh.data?.has_pro) return;
      if (fresh.isError || !fresh.data) {
        setNotice('notStarted');
        return;
      }
      const result = await buy(uid, chosen, { email, language: i18n.language, termsUrl });
      if (result === 'paid') {
        setPaid(true);
        onPaid?.();
      } else if (result === 'unconfirmed') setUnconfirmed(true);
      else setNotice(result);
    } finally {
      open.current = false;
      setBuying(null);
    }
  };

  const check = useCallback(() => setReads((count) => count + 1), []);

  const phase = ((): CheckoutPhase => {
    if (!isOwner) return { kind: 'notOwner' };
    if (activating) return { kind: 'activating', slow };
    if (hasPro) return { kind: 'pro', manageUrl: record?.manageUrl ?? null };
    if (unconfirmed) return { kind: 'unconfirmed' };
    // Once a checkout is open the page stays as it is, whatever the signal does.
    if (!sellsHere || (!online && buying === null)) return { kind: 'whatsapp' };
    if (plan.isError || shop === 'failed') return { kind: 'whatsapp' };
    if (hasPro === undefined || shop === null) return { kind: 'loading' };
    return shop.prices ? { kind: 'ready', prices: shop.prices } : { kind: 'whatsapp' };
  })();

  return { phase, paidHere, buying, notice, choose: (p) => void choose(p), check };
}
