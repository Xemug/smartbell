import { useSyncExternalStore } from 'react';

import { track } from '../../../analytics/mixpanel';
import { HOME_PATH } from '../../../app/navigation';
import { recall, remember } from '../../../push/remember';
import { TASKS_PATH } from '../../tasks/taskList';

/**
 * The stops, in order (founder, 2026-12-23): Inicio (three of its parts), Tareas, and recording an
 * event. The part of the screen a stop is about carries `data-tour="<its id>"`.
 */
export const STOPS = [
  { id: 'heats', path: HOME_PATH },
  { id: 'pregnancies', path: HOME_PATH },
  { id: 'herd', path: HOME_PATH, desktopOnly: true }, // The donut, which phones don't have.
  { id: 'tasks', path: TASKS_PATH },
  { id: 'event', path: TASKS_PATH },
] as const;

export type StopId = (typeof STOPS)[number]['id'];

export interface Tour {
  /** `idle`: never started on this device. `recorded` and `queued` (without signal): the heat of the
   * last stop is in, and the ending shows until it is closed. */
  status: 'idle' | 'running' | 'paused' | 'recorded' | 'queued' | 'done';
  stop: StopId;
}

const SAVED = ['running', 'paused', 'recorded', 'queued', 'done'] as const;

// Kept per demo ranch on the device: a reload goes on where it was. The map stands in for a
// storage that is missing or refuses.
const kept = new Map<string, string>();
const listeners = new Set<() => void>();
const keyOf = (ranchId: string) => `smartbell.tour.${ranchId}`;

const read = (ranchId: string) => kept.get(ranchId) ?? recall(keyOf(ranchId)) ?? '';

function write(ranchId: string, { status, stop }: Tour) {
  const value = `${status}:${stop}`;
  kept.set(ranchId, value);
  remember(keyOf(ranchId), value);
  listeners.forEach((listener) => listener());
}

function parse(value: string): Tour {
  const [status, id] = value.split(':');
  const stop = STOPS.find((each) => each.id === id)?.id;
  const known = SAVED.find((each) => each === status);
  return stop && known ? { status: known, stop } : { status: 'idle', stop: STOPS[0].id };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTour(ranchId: string): Tour {
  return parse(useSyncExternalStore(subscribe, () => read(ranchId)));
}

export const goToStop = (ranchId: string, stop: StopId) =>
  write(ranchId, { status: 'running', stop });

export const startTour = (ranchId: string) => goToStop(ranchId, STOPS[0].id);

export const pauseTour = (ranchId: string) =>
  write(ranchId, { ...parse(read(ranchId)), status: 'paused' });

export const finishTour = (ranchId: string) => write(ranchId, { status: 'done', stop: 'event' });

/** The last stop, when there is no heat left to record. */
export function endTour(ranchId: string) {
  finishTour(ranchId);
  track('Demo tour finished');
}

/** A heat was recorded, from the card or from its task: at the last stop, that ends the tour. */
export function heatRecorded(ranchId: string, outcome: true | 'queued') {
  const { status, stop } = parse(read(ranchId));
  if (status !== 'running' || stop !== 'event') return;
  write(ranchId, { status: outcome === 'queued' ? 'queued' : 'recorded', stop });
  track('Demo tour finished');
}

/** Goes on where it was left, or starts over once done. Returns the screen it goes on at. */
export function resumeTour(ranchId: string): string {
  const { status, stop } = parse(read(ranchId));
  const next = status === 'running' || status === 'paused' ? stop : STOPS[0].id;
  goToStop(ranchId, next);
  return STOPS.find((each) => each.id === next)?.path ?? HOME_PATH;
}
