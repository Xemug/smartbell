/** What was kept on this device. Storage can be missing or refuse (private mode): then nothing. */
export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** A yes kept on this device. */
export const remembered = (key: string): boolean => recall(key) === '1';

export function remember(key: string, value = '1') {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Asked again next time.
  }
}
