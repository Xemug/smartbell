/** A yes kept on this device. Storage can be missing or refuse (private mode): then it is a no. */
export function remembered(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function remember(key: string) {
  try {
    localStorage.setItem(key, '1');
  } catch {
    // Asked again next time.
  }
}
