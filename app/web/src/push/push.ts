import { api } from '../api/client';
import { within } from '../offline/within';
import { pushSupport } from './device';
import { recall, remember, remembered } from './remember';

/**
 * This device's push subscription. It belongs to whoever is signed in:
 * - they turn it on (`activatePush`), which is the only thing that shows the browser's prompt;
 * - signing out ends it (`leavePush`), here and on the server, so the next person on a shared phone
 *   never gets their alerts;
 * - when the same person signs in again it comes back (`syncPush`): they said yes here once, and the
 *   card that asks is not shown twice.
 */

/** In ms. Tests shorten them. */
export const pushTiming = {
  /** How long the service worker may take to be ready: on a first visit it is still installing. */
  worker: 10_000,
  /** How long the browser may take to subscribe. */
  subscribe: 30_000,
  /** How long the server may take to save the device. */
  save: 15_000,
  /** How long signing out waits for the server to forget the device. */
  leave: 3000,
};

/** This person turned push on in this device, and hasn't since lost it to anyone. */
const onKey = (userId: string) => `smartbell.push.on.${userId}`;

/** The endpoint the server last saved: a subscription it never got brings no push. */
const SAVED_KEY = 'smartbell.push.saved';

// Aborted when the person signs out: a prompt answered after that must not sign up the next one.
let session = new AbortController();
function endSession() {
  session.abort();
  session = new AbortController();
}

const listeners = new Set<() => void>();
/** Calls `listener` whenever this device's subscription may have changed. */
export function onPushChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// One at a time: a sign-out while the device is still subscribing must win. So every job has to end:
// each call to the server has its limit.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = last.then(job, job).finally(() => listeners.forEach((listener) => listener()));
  last = run.catch(() => undefined);
  return run;
}

async function current(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ready') return null;
  // Not `ready`, which never answers where there is no worker (the dev server).
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function keyBytes(key: string): Uint8Array {
  const text = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

function sameKey(used: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!used) return true; // The browser doesn't say.
  const bytes = new Uint8Array(used);
  return bytes.length === wanted.length && bytes.every((byte, i) => byte === wanted[i]);
}

async function subscribe(key: string, activate: boolean, signal: AbortSignal) {
  const wanted = keyBytes(key);
  const { pushManager } = await within(navigator.serviceWorker.ready, pushTiming.worker);
  let subscription = await pushManager.getSubscription();
  if (subscription && !sameKey(subscription.options.applicationServerKey, wanted)) {
    // Made for another server key, which can no longer reach it.
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await within(
    pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted }),
    pushTiming.subscribe,
  );
  if (signal.aborted) return;
  const { endpoint, keys } = subscription.toJSON();
  const { response } = await within(
    api.POST('/api/push/subscriptions', {
      body: {
        endpoint: endpoint ?? '',
        keys: { p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' },
        activate,
      },
      signal: AbortSignal.timeout(pushTiming.save),
    }),
    pushTiming.save,
  );
  if (!response.ok) throw new Error(`push subscription refused: ${response.status}`);
  remember(SAVED_KEY, endpoint);
}

/** Whether this person gets push on this device. */
export async function isPushOn(userId: string): Promise<boolean> {
  if (!remembered(onKey(userId)) || Notification.permission !== 'granted') return false;
  const subscription = await current().catch(() => null);
  return subscription !== null && subscription.endpoint === recall(SAVED_KEY);
}

export type Activation = 'on' | 'denied' | 'dismissed';

/** Asks for permission and subscribes. Call it straight from a tap: Safari refuses it otherwise. */
export async function activatePush(userId: string, key: string): Promise<Activation> {
  const { signal } = session;
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'dismissed';
  await inTurn(async () => {
    if (!signal.aborted) await subscribe(key, true, signal);
    if (signal.aborted) throw new Error('signed out while turning push on');
    remember(onKey(userId));
  });
  return 'on';
}

/**
 * On opening the app: renews this person's subscription, which the browser may have replaced and a
 * sign-out ended, and ends one somebody else left. `key` is null until the server gives it.
 */
export async function syncPush(
  userId: string,
  key: string | null,
  signal: AbortSignal,
): Promise<void> {
  if (pushSupport() !== 'ready') return;
  await inTurn(async () => {
    if (signal.aborted) return;
    if (!remembered(onKey(userId))) await (await current())?.unsubscribe();
    else if (key && Notification.permission === 'granted') await subscribe(key, false, signal);
  });
}

/** Before signing out, while the server still knows who this is. Never throws, never takes long:
 * if the server can't be told, the ended subscription makes it forget the device by itself. */
export async function leavePush(): Promise<void> {
  endSession();
  if (pushSupport() !== 'ready') return;
  const leaving = inTurn(async () => {
    const subscription = await current();
    if (!subscription) return;
    await Promise.allSettled([
      within(
        api.DELETE('/api/push/subscriptions', {
          body: { endpoint: subscription.endpoint },
          signal: AbortSignal.timeout(pushTiming.leave),
        }),
        pushTiming.leave,
      ),
      subscription.unsubscribe(),
    ]);
  });
  await within(leaving, pushTiming.leave).catch(() => undefined);
}

/** Nobody is signed in any more, and nobody chose it (a revoked session). */
export async function dropPush(): Promise<void> {
  endSession();
  if (pushSupport() !== 'ready') return;
  await inTurn(async () => (await current())?.unsubscribe()).catch(() => undefined);
}
