/**
 * This device's copy of "registrar cómo uso la app". The account holds the real answer; this one
 * covers the pages before signing in, and tells the other tabs.
 */
export const USAGE_RECORDING_KEY = 'smartbell.usageRecording';

/** The last answer known here. Null on a new device: then no screen is recorded before the
 * account says, but visitors are counted (UsageRecordingSync). */
export function deviceAllowsRecording(): boolean | null {
  try {
    const kept = localStorage.getItem(USAGE_RECORDING_KEY);
    return kept === 'on' ? true : kept === 'off' ? false : null;
  } catch {
    return null;
  }
}

function forget() {
  try {
    localStorage.removeItem(USAGE_RECORDING_KEY);
  } catch {
    // Nothing can be read either: this device waits for the account every time.
  }
}

export function keepOnDevice(allowed: boolean) {
  try {
    localStorage.setItem(USAGE_RECORDING_KEY, allowed ? 'on' : 'off');
  } catch {
    // Full, perhaps: an old yes must not stay. Refused altogether, there is nothing to forget.
    forget();
  }
}
