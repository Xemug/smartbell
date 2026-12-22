import { useSyncExternalStore } from 'react';

import i18n from '../i18n';
import { notify } from '../ui/useSnackbar';

/**
 * Whether the device is keeping the offline queue. When IndexedDB refuses a save (storage full,
 * the iOS "connection lost" error) a queued write lives only in memory: the user must be told to
 * keep the app open, not that it is "saved".
 */
let failing = false;
const listeners = new Set<() => void>();

export const deviceStorage = {
  failing: () => failing,
  /** A save failed. Warns once per failure streak; the chip keeps saying so until one succeeds. */
  failed() {
    if (failing) return;
    failing = true;
    listeners.forEach((listener) => listener());
    notify({ kind: 'error', message: i18n.t('offline.storageFailed'), duration: 30_000 });
  },
  ok() {
    if (!failing) return;
    failing = false;
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useDeviceStorageFailing(): boolean {
  return useSyncExternalStore(
    deviceStorage.subscribe,
    deviceStorage.failing,
    deviceStorage.failing,
  );
}
