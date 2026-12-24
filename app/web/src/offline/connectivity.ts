import { onlineManager, type QueryClient } from '@tanstack/react-query';

import { getQueueOwner } from './owner';
import { refusedWrites } from './refused';
import { dropOthersWrites } from './writes';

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

/** Resolves when no write is on its way to the server, or after `limit` ms. */
export function sendsEnded(client: QueryClient, limit: number): Promise<void> {
  const cache = client.getMutationCache();
  const sending = () =>
    cache.getAll().some(({ state }) => state.status === 'pending' && !state.isPaused);
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(end, limit);
    const stop = cache.subscribe(() => {
      if (!sending()) end();
    });
    if (!sending()) end();
  });
}

/**
 * Someone is signed in and the queue is theirs: what another person left on the device goes, and
 * their own writes are sent. Runs when their account opens, which waits for the stored writes to be
 * read and, if any record is another's, for the user to accept losing it (AuthProvider.tsx). It also
 * runs when the stored writes are read: with no account open yet, they stay held.
 */
export function claimQueue(client: QueryClient) {
  const owner = getQueueOwner();
  if (owner !== null) {
    dropOthersWrites(client, owner);
    refusedWrites.claim(owner);
  }
  resumeQueuedWrites(client);
}
