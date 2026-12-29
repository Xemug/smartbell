import { useSyncExternalStore } from 'react';

import { isInstalled } from './device';

/** Chrome's own event, not in TypeScript's DOM types. */
interface InstallEvent extends Event {
  prompt: () => Promise<unknown>;
}

let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const set = (next: InstallEvent | null) => {
  offer = next;
  listeners.forEach((listener) => listener());
};

/** Keeps Chrome's install prompt for our own button. Call it as the page loads: it comes early. */
export function watchInstall() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // Not Chrome's bar: we offer it in Tareas.
    set(event as InstallEvent);
  });
  window.addEventListener('appinstalled', () => set(null));
}

/** Shows the browser's install dialog, or null when it can't: installed already, or no Chrome. */
export function useInstall(): (() => Promise<void>) | null {
  const event = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => offer,
  );
  if (!event || isInstalled()) return null;
  return async () => {
    set(null); // The browser lets each event be used once.
    await event.prompt();
  };
}
