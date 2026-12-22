import { onlineManager, type QueryClient } from '@tanstack/react-query';

/**
 * When the queue tries again. TanStack's `onlineManager` already listens to the browser's
 * `online`/`offline` events and resumes paused writes when the signal returns. This adds:
 * - the real state at start-up (it assumes online until told otherwise);
 * - a resume when the app comes back to the foreground: WKWebView's `online` event is unreliable,
 *   and a phone that slept may have missed it.
 *
 * The Capacitor build (mobile-store-release) should also feed `onlineManager` from
 * `@capacitor/network` (`onlineManager.setEventListener`) and call `resumeQueuedWrites` from the
 * `App` plugin's `resume` event.
 */
export function watchConnectivity(client: QueryClient): () => void {
  if (typeof navigator !== 'undefined') onlineManager.setOnline(navigator.onLine);
  const onVisible = () => {
    if (document.visibilityState === 'visible') resumeQueuedWrites(client);
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onVisible);
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', onVisible);
  };
}

export function resumeQueuedWrites(client: QueryClient) {
  if (onlineManager.isOnline()) void client.resumePausedMutations();
}
