import {
  onlineManager,
  type Mutation,
  type MutationOptions,
  type QueryClient,
} from '@tanstack/react-query';

import i18n from '../i18n';
import { notify } from '../ui/useSnackbar';
import { WriteDropped, WriteRefused, WriteRetryable } from './errors';
import { isAnothers, signedInOwner } from './owner';
import { refusedWrites } from './refused';

/**
 * The offline write queue (docs/spikes/offline.md §3). A queued write is a TanStack mutation with
 * a key per kind of write (`['recordEvent']`, `['milkHerdLog']`, …) whose variables are plain data:
 * they are persisted to IndexedDB with the query cache and sent again after a reload, so nothing
 * a send needs may live in a closure. See README.md in this folder.
 */

/** What every queued write's variables carry. */
export interface QueuedVariables {
  /** The write's own client id (each body it posts carries its own id too). */
  id: string;
  /** The ranch it was made in, sent as `X-Ranch-Id` even if the user switched ranch since. */
  ranchId: string | null;
  /** Who made it. It is held while no one is signed in and dropped if someone else signs in. */
  userId: string | null;
}

/**
 * Before every send: a write is only ever sent with its own maker's account. It waits here while no
 * one is signed in, so it goes out as soon as its maker is back. One a sign-out took off the queue
 * stays off: its maker was told it is lost, and may have recorded it again.
 */
async function checkOwner(client: QueryClient, vars: QueuedVariables) {
  if (vars.userId && (await signedInOwner()) !== vars.userId) throw new WriteDropped();
  if (!isQueued(client, vars)) throw new WriteDropped();
}

/** False once it was discarded, or taken off by a sign-out or by another tab. */
export function isQueued(client: QueryClient, vars: QueuedVariables): boolean {
  return client
    .getMutationCache()
    .getAll()
    .some(({ state }) => (state.variables as Partial<QueuedVariables> | undefined)?.id === vars.id);
}

export interface SentContext<V, R> {
  client: QueryClient;
  vars: V;
  result: R;
  /** True when the user had already left the form: the write was queued or restored. */
  queued: boolean;
}

export interface WriteKind<I, V extends QueuedVariables, R> {
  /** The mutation key, and the refused list's `kind`. Persisted: never rename one. */
  key: string;
  /** Turns the form's input into the persisted variables, giving every body a client id. */
  prepare(input: I, base: Omit<QueuedVariables, 'userId'> & { today: string }): Omit<V, 'userId'>;
  /**
   * The record it changes. Writes with the same scope are sent one at a time, in the order they were
   * made; the others go out in parallel. Two writes that can touch one record must share it.
   */
  scope(vars: V): string;
  /** Sends it. Throws a `WriteRetryable` to be sent again, a `WriteRefused` to end it. */
  send(vars: V): Promise<R>;
  /** One line naming it in the pending and refused lists: "Celo · Vaca 00001". */
  describe(vars: V): string;
  /** After the server took it: the confirmation snackbar and the refresh. */
  onSent(context: SentContext<V, R>): Promise<void> | void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyWriteKind = WriteKind<any, any, any>;

export function defineWrite<I, V extends QueuedVariables, R>(kind: WriteKind<I, V, R>) {
  return kind;
}

/** Waits between sends: doubling from `base`, up to `max`. Tests shorten it. */
export const retryTiming = { base: 1000, max: 60_000 };

/** Sends again only what the server didn't judge; a refusal is final. */
export function shouldRetry(_failures: number, error: unknown): boolean {
  return error instanceof WriteRetryable;
}

/** The refusal in words: our translation of its code, else the API's sentence. */
export function refusalReason(error: unknown): string {
  const t = i18n.t.bind(i18n);
  if (error instanceof WriteRefused) {
    const key = `offline.reasons.${error.code}`;
    if (i18n.exists(key)) return t(key);
    if (error.detail) return error.detail;
  }
  return t('offline.reasons.unknown');
}

/** A write the user had left was refused: it goes on the list to review, never retried. */
export function refuse(kind: AnyWriteKind, vars: QueuedVariables, error: unknown) {
  // Its maker is gone and someone else is signed in: not theirs to see.
  if (error instanceof WriteDropped || isAnothers(vars)) return;
  const label = kind.describe(vars);
  refusedWrites.add({
    id: vars.id,
    userId: vars.userId,
    kind: kind.key,
    label,
    code: error instanceof WriteRefused ? error.code : 'unknown',
    detail: error instanceof WriteRefused ? error.detail : null,
    at: new Date().toISOString(),
  });
  notify({
    kind: 'error',
    message: i18n.t('offline.refused', { what: label, reason: refusalReason(error) }),
  });
}

/** The scope a write is sent in, from its variables. Kinds never share one. */
export function writeScope(kind: AnyWriteKind, vars: QueuedVariables) {
  return { id: `${kind.key}:${kind.scope(vars)}` };
}

/**
 * The options every queued write runs with. Registered as mutation defaults when the app starts,
 * so a write restored after a reload can be sent: its own form's callbacks are gone by then, so
 * these treat it as queued. Its scope depends on its variables, so it is not here: a new write gets
 * it in `useQueuedWrite`, a restored one in `persist.ts`.
 */
export function writeOptions(kind: AnyWriteKind): MutationOptions<unknown, Error, QueuedVariables> {
  return {
    mutationKey: [kind.key],
    // Waits for the signal; the app's other mutations fail at once without it (persist.ts).
    networkMode: 'online',
    mutationFn: async (vars, { client }) => {
      await checkOwner(client, vars);
      return kind.send(vars);
    },
    retry: shouldRetry,
    retryDelay: (failures) => Math.min(retryTiming.base * 2 ** failures, retryTiming.max),
    // Not awaited: the next write in its scope goes out now, not once the screens are refreshed.
    onSuccess: (result, vars, _context, { client }) =>
      void afterSend(() => kind.onSent({ client, vars, result, queued: true })),
    onError: (error, vars, _onMutate, { client }) => {
      if (isQueued(client, vars)) refuse(kind, vars, error);
    },
  };
}

/**
 * Runs what follows a send. It must not throw: TanStack would then call `onError`, and a write the
 * server stored would be listed as refused.
 */
export async function afterSend(work: () => unknown): Promise<void> {
  try {
    await work();
  } catch (error) {
    console.error('offline queue: after a send', error);
  }
}

export function isQueuedKey(key: readonly unknown[] | undefined, kinds: readonly AnyWriteKind[]) {
  return !!key && kinds.some((kind) => kind.key === key[0]);
}

/**
 * Whether a write can't go out now: no signal, or a send that failed. One that only waits its turn
 * is held up if the write at the head of its scope is; at the head itself, it is about to go.
 */
function heldUp(client: QueryClient, mutation: Mutation): boolean {
  const { failureCount, isPaused } = mutation.state;
  if (failureCount > 0) return true;
  if (!isPaused) return false;
  if (!onlineManager.isOnline()) return true;
  const scope = mutation.options.scope?.id;
  const head = client
    .getMutationCache()
    .getAll()
    .find((other) => other.options.scope?.id === scope && other.state.status === 'pending');
  return !!head && head !== mutation && heldUp(client, head);
}

/**
 * Calls `onQueued` once if the write couldn't go out at once: paused because the app is offline,
 * failed with a retryable error, or behind a write that is. Behind one still being sent, it just
 * waits. Stops listening when it ends either way. `onGone` is called if it is taken off the queue
 * first (discarded): it may then never end.
 */
export function watchQueued(
  client: QueryClient,
  id: string,
  onQueued: () => void,
  onGone: () => void,
): () => void {
  let own: Mutation | undefined;
  const check = () => {
    if (!own || !heldUp(client, own)) return;
    stop();
    onQueued();
  };
  const stopWrites = client.getMutationCache().subscribe((event) => {
    if (event.type === 'removed' && event.mutation === own) {
      stop();
      return onGone();
    }
    if (event.type !== 'updated') return;
    const vars = event.mutation.state.variables as Partial<QueuedVariables> | undefined;
    if (vars?.id === id) {
      own = event.mutation;
      if (own.state.status !== 'pending') return stop();
    }
    check();
  });
  const stopOnline = onlineManager.subscribe(check);
  const stop = () => {
    stopWrites();
    stopOnline();
  };
  return stop;
}
