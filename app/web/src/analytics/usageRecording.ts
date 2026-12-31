/**
 * This device's copy of "registrar cómo uso la app". The account holds the real answer; this one
 * covers the pages before signing in, and tells the other tabs.
 */
export const USAGE_RECORDING_KEY = 'smartbell.usageRecording';

/** The last answer known here. Null on a new device: then nothing records before the account says. */
export function deviceAllowsRecording(): boolean | null {
  try {
    const kept = localStorage.getItem(USAGE_RECORDING_KEY);
    return kept === 'on' ? true : kept === 'off' ? false : null;
  } catch {
    return null;
  }
}

export function keepOnDevice(allowed: boolean) {
  try {
    localStorage.setItem(USAGE_RECORDING_KEY, allowed ? 'on' : 'off');
  } catch {
    // Storage refused: this device waits for the account every time.
  }
}
