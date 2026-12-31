import { useEffect, useRef } from 'react';

import type { Events } from './events';
import { track } from './mixpanel';

/** Counts a screen opening, once per visit, as soon as `details` are given: null while the screen
 * isn't showing yet. Development runs effects twice; the ref keeps it at one. */
export function useTrackOpen<E extends keyof Events>(
  event: E,
  details: Events[E] extends null ? Record<string, never> | null : Events[E] | null,
) {
  const counted = useRef(false);
  const ready = details !== null;
  useEffect(() => {
    if (!ready || counted.current) return;
    counted.current = true;
    (track as (event: E, details: unknown) => void)(event, details);
    // The details of the moment it opened: later ones don't count again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, event]);
}
