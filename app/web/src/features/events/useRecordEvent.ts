import { useQueuedWrite } from '../../offline/useQueuedWrite';
import type { AnimalDetail } from '../animals/profile/api';
import type { EventKind } from './eventTypes';
import type { EventCreate } from './recordEventWrite';

export type { EventCreate } from './recordEventWrite';

interface Options {
  /** Opened from a task or alert: the snackbar names the animal, as there is no profile behind. */
  fromTask?: boolean;
  /** Once it is saved (`queued` false), or queued to be sent when the signal returns (`queued`
   * true). Runs even if the form was closed meanwhile. */
  onRecorded?: (queued: boolean) => void;
  /** After the server refused it (the snackbar says why). Runs even if the form was closed
   * meanwhile. */
  onFailed?: () => void;
}

/**
 * Records one event for an animal, or one event and its follow-ups in order (`[event, ...changes]`,
 * e.g. a pregnancy check and the diet change it brings), through the offline queue
 * (`recordEventWrite`, src/offline): the confirmation snackbar (event-flows 1.11, also on phones)
 * and a refresh of everything that shows the animal.
 *
 * With no signal, or no answer, the write is queued: the "saved offline" snackbar shows and the
 * form closes as if saved; it is sent when the signal returns. If the server refuses the event,
 * the form stays as it was so the user can correct it. If it refuses a follow-up, the event itself
 * is recorded, so the save counts as done and the snackbar says which changes did not go through.
 */
export function useRecordEvent(
  animal: AnimalDetail,
  kind: EventKind,
  { fromTask = false, onRecorded, onFailed }: Options = {},
) {
  const write = useQueuedWrite('recordEvent', {
    onSent: () => onRecorded?.(false),
    onQueued: () => onRecorded?.(true),
    onRefused: () => onFailed?.(),
  });
  return {
    mutate: (bodies: EventCreate | EventCreate[]) =>
      write.submit({ animal, kind, fromTask, bodies }),
    isPending: write.isPending,
  };
}
