import type { CheckoutTry } from '../../analytics/events';

/**
 * When this person last opened a checkout whose end isn't known, kept on the device: a reload, or
 * another tab, must not offer to pay again while that payment may still go through.
 */
const key = (uid: string) => `smartbell.payment.${uid}`;
const saleKey = (uid: string) => `smartbell.payment.sale.${uid}`;

/** What was being bought, to count the sale if it turns out paid later. */
export type Sale = CheckoutTry & { amount?: number };

export const attempt = {
  /** When it started, or null when there is none. */
  since(uid: string | null): number | null {
    if (!uid) return null;
    try {
      const at = Number(localStorage.getItem(key(uid)));
      // One from the future (the clock was moved) would never end.
      return at > 0 && at <= Date.now() ? at : null;
    } catch {
      return null;
    }
  },
  start(uid: string) {
    try {
      localStorage.setItem(key(uid), String(Date.now()));
    } catch {
      // Storage refused (private mode): only this screen remembers it.
    }
  },
  /** Whether it could be kept. */
  keepSale(uid: string, sale: Sale): boolean {
    try {
      localStorage.setItem(saleKey(uid), JSON.stringify(sale));
      return true;
    } catch {
      return false;
    }
  },
  /** Taken, not read: with two tabs open, only the first counts it. */
  takeSale(uid: string): Sale | null {
    try {
      const kept = localStorage.getItem(saleKey(uid));
      localStorage.removeItem(saleKey(uid));
      return kept ? (JSON.parse(kept) as Sale) : null;
    } catch {
      return null;
    }
  },
  end(uid: string) {
    try {
      localStorage.removeItem(key(uid));
      localStorage.removeItem(saleKey(uid));
    } catch {
      // As above.
    }
  },
};
