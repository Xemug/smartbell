/** What this browser can do about notifications. */
export type PushSupport =
  | 'ready'
  /** An iPhone or iPad's browser: push works only once the app is on the Home Screen (iOS 16.4+). */
  | 'install'
  | 'unsupported';

function isIos(): boolean {
  // An iPad says it is a Mac, but no Mac has a touch screen.
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1)
  );
}

/** Opened from its own icon, not in a browser tab. */
export function isInstalled(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

export function pushSupport(): PushSupport {
  if (isIos() && !isInstalled()) return 'install';
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
    ? 'ready'
    : 'unsupported';
}
