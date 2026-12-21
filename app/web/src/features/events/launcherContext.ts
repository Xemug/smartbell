import { createContext, useContext } from 'react';

import type { AnimalDetail } from '../animals/profile/api';
import type { EventKind, LauncherGroup } from './eventTypes';

/** How an event form opened by `openEvent` ended: recorded, queued offline (it is sent when the
 * signal returns; truthy, as it counts as done), or backed out of. */
export type EventOutcome = true | 'queued' | false;

export interface EventLauncherApi {
  /** The launcher for one profile card: its entries, enabled or with the reason they are not. */
  openLauncher: (animal: AnimalDetail, group: LauncherGroup) => void;
  /**
   * Straight into one event's form, e.g. from an automatic task. Resolves true once the event is
   * recorded (the task then closes itself), `'queued'` if it was queued offline, and false if the
   * user backed out. With a `taskId` the snackbar names the animal, as there is no profile behind
   * it.
   */
  openEvent: (animalId: string, kind: EventKind, taskId?: string) => Promise<EventOutcome>;
}

export const EventLauncherContext = createContext<EventLauncherApi | null>(null);

export function useEventLauncher(): EventLauncherApi {
  const api = useContext(EventLauncherContext);
  if (!api) throw new Error('useEventLauncher needs an EventLauncherProvider above it');
  return api;
}
