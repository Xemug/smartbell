import { useSyncExternalStore } from 'react';

/** A queued write the server refused after the user had left its form. Kept until discarded. */
export interface RefusedWrite {
  /** The write's client id. */
  id: string;
  kind: string;
  /** What it was, already in words: "Celo · Vaca 00001". */
  label: string;
  /** The refusal's code, translated when shown (`offline.reasons.<code>`). */
  code: string;
  /** The API's own sentence, shown when the code has no translation. */
  detail: string | null;
  /** ISO time of the refusal. */
  at: string;
}

const STORAGE_KEY = 'smartbell.refusedWrites';
const listeners = new Set<() => void>();
let cache: RefusedWrite[] | null = null;

function read(): RefusedWrite[] {
  if (cache) return cache;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    cache = Array.isArray(parsed) ? (parsed as RefusedWrite[]) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(next: RefusedWrite[]) {
  cache = next;
  try {
    if (next.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage full or blocked: the list still lasts for this session.
  }
  listeners.forEach((listener) => listener());
}

export const refusedWrites = {
  list: read,
  add(item: RefusedWrite) {
    write([...read().filter((other) => other.id !== item.id), item]);
  },
  discard(id: string) {
    write(read().filter((item) => item.id !== id));
  },
  /** On sign-out: the next person must not see them. */
  clear() {
    write([]);
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Tests: forget the in-memory copy so the next read comes from storage. */
  reset() {
    cache = null;
  },
};

export function useRefusedWrites(): RefusedWrite[] {
  return useSyncExternalStore(refusedWrites.subscribe, refusedWrites.list, refusedWrites.list);
}
