import { matchPath } from 'react-router-dom';

import { INVITATION_ROUTE, pendingInvitation } from '../features/config/users/invitationLink';

// Microsoft Clarity: session recordings and heatmaps. Off unless VITE_CLARITY_PROJECT_ID is set
// (production only, docs/hosting.md). `data-clarity-mask` on index.html's <body> hides all content,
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

function load(projectId: string) {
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

/** Loads Clarity once the page itself has loaded, so it doesn't delay opening the app. */
export function startClarity() {
  const projectId = import.meta.env.VITE_CLARITY_PROJECT_ID;
  if (!projectId || openedInvitation()) return;
  window.addEventListener('load', () => load(projectId), { once: true });
}

/** Who and which kind of ranch the recording is of, from now on. */
export function tagClarity(next: ClaritySession) {
  session = next;
  if (running) send();
}
