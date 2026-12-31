import { matchPath } from 'react-router-dom';

import { INVITATION_ROUTE, pendingInvitation } from '../features/config/users/invitationLink';
import { USAGE_RECORDING_KEY } from './usageRecording';

// Microsoft Clarity: session recordings and heatmaps. Off unless VITE_CLARITY_PROJECT_ID is set
// (production only, docs/hosting.md), and loaded only once `allowClarity` says this person hasn't
// switched it off (UsageRecordingSync). `data-clarity-mask` on index.html's <body> hides all content,
// dialogs included, whatever masking mode the Clarity dashboard has. It does not hide addresses: the
// page's own, and that of any link clicked. An address with a secret must open from a button.
//
// Loaded by hand rather than with @microsoft/clarity: that package has no `metadata`, used below.

type Clarity = ((...args: unknown[]) => void) & { q?: unknown[] };

declare global {
  interface Window {
    clarity?: Clarity;
  }
}

export interface ClaritySession {
  /** The Firebase uid, as in RevenueCat. Never an email. */
  uid?: string | null;
  /** Whether the active ranch is the demo one. */
  isDemo?: boolean;
}

const NOT_RECORDED_KEY = 'smartbell.notRecorded';

let session: ClaritySession = {};
/** Clarity has started, so a change must be sent now instead of with the next page. */
let running = false;

/** Whether this person lets us. Null until that is known, and then nothing loads. */
let allowed: boolean | null = null;
let pageLoaded = false;
/** The script was asked for. Once stopped it isn't started again: recording waits for a new page. */
let loaded = false;
/** This page load opened an invite, remembered here in case the browser refuses storage. */
let invited = false;

/** Clarity sends the page's address, and an invite's holds its secret token. Back can reopen the
 * invite without a page load, so a tab that opened one is never recorded. */
function openedInvitation(): boolean {
  const here = matchPath(INVITATION_ROUTE, window.location.pathname) !== null;
  try {
    if (here) sessionStorage.setItem(NOT_RECORDED_KEY, '1');
    // A pending invite reopens by itself after signing in.
    return (
      here || pendingInvitation() !== null || sessionStorage.getItem(NOT_RECORDED_KEY) !== null
    );
  } catch {
    return here; // Storage refused: at least this page load isn't recorded.
  }
}

function send() {
  try {
    if (session.uid) window.clarity?.('identify', session.uid);
    if (session.isDemo !== undefined) window.clarity?.('set', 'is_demo', String(session.isDemo));
  } catch {
    // Recordings are never worth breaking the app for.
  }
}

function load() {
  const projectId = import.meta.env.VITE_CLARITY_PROJECT_ID;
  if (!projectId || !allowed || !pageLoaded || loaded || invited || openedInvitation()) return;
  loaded = true;
  // Calls wait in `q` until the script arrives; without signal or blocked, they just stay there.
  const queue: Clarity = (...args) => {
    (queue.q ??= []).push(args);
  };
  window.clarity ??= queue;
  // Clarity starts over, forgetting who this is, on every change of address and after a long idle.
  // This runs each time: `false` for without waiting, `true` for on every start.
  window.clarity(
    'metadata',
    () => {
      running = true;
      send();
    },
    false,
    true,
  );
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.clarity.ms/tag/${encodeURIComponent(projectId)}`;
  document.head.append(script);
}

/** Gets Clarity ready. It waits for the page itself to load, so it doesn't delay opening the app,
 * and for `allowClarity`. */
export function startClarity() {
  if (!import.meta.env.VITE_CLARITY_PROJECT_ID) return;
  invited = openedInvitation();
  window.addEventListener(
    'load',
    () => {
      pageLoaded = true;
      load();
    },
    { once: true },
  );
  // Switched off in another tab. This one may hold records not stored yet, so it isn't reloaded.
  window.addEventListener('storage', ({ key, newValue }) => {
    if (key === USAGE_RECORDING_KEY && newValue === 'off') allowClarity(false);
  });
}

/** The person's answer. A no ends a recording under way: Clarity's `stop` holds until the next page
 * load, moving around the app included, and from then on it isn't loaded at all. */
export function allowClarity(answer: boolean) {
  allowed = answer;
  if (answer) {
    load();
    return;
  }
  if (!loaded) return;
  running = false;
  try {
    window.clarity?.('stop');
  } catch {
    // Recordings are never worth breaking the app for.
  }
}

/** Whether Clarity's script is in this page, stopped or not. */
export const clarityLoaded = () => loaded;

/** Whether it may be recording now. */
export const clarityRecording = () => loaded && allowed === true;

/** Who and which kind of ranch the recording is of, from now on. */
export function tagClarity(next: ClaritySession) {
  session = next;
  if (running) send();
}
