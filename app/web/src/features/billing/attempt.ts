/**
 * When this person last opened a checkout whose end isn't known, kept on the device: a reload, or
 * another tab, must not offer to pay again while that payment may still go through.
 */
const key = (uid: string) => `smartbell.payment.${uid}`;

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
  end(uid: string) {
    try {
      localStorage.removeItem(key(uid));
    } catch {
      // As above.
    }
  },
};
