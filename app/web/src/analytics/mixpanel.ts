import type { Mixpanel as Typed } from 'mixpanel-browser';

import type { Events } from './events';

// Mixpanel: the steps farmers take (docs/analytics/tracking-plan.md). Off unless VITE_MIXPANEL_TOKEN
// is set (docs/hosting.md), and loaded only once `allowMixpanel` says it may be. Until then events
// wait here, with the time they happened and whoever was signed in.

/** Its types leave out how to stop. */
type Mixpanel = Typed & { stop_batch_senders(): void };

const token = () => import.meta.env.VITE_MIXPANEL_TOKEN || '';

/** Kept while waiting: an app open for days without signal must not pile them up. */
const MAX_WAITING = 200;

/** Never sent. Mixpanel adds addresses by itself: an invite's holds its secret token, and the Vacas
 * search has what was typed. */
const ADDRESSES = [
  '$current_url',
  '$referrer',
  '$referring_domain',
  '$initial_referrer',
  '$initial_referring_domain',
  // What they typed in a search engine, when its address says so.
  'mp_keyword',
];

/** The ad that brought them, read now: the app has left the address it opened with by the time
 * Mixpanel loads. */
const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
function campaignOf(search: string): Record<string, string> | null {
  const params = new URLSearchParams(search);
  const found = UTM.flatMap((key) => {
    const value = params.get(key);
    return value ? [[key, value] as const] : [];
  });
  return found.length > 0 ? Object.fromEntries(found) : null;
}
let campaign = campaignOf(window.location.search);

/** Whether this person lets us. Null while that isn't known. */
let allowed: boolean | null = null;
let mixpanel: Mixpanel | null = null;
let loading = false;
/** Stopped by a no, so a later yes has to start it again. */
let stopped = false;
interface Step {
  run: (mp: Mixpanel) => void;
  isEvent: boolean;
}
let waiting: Step[] = [];
/** The Firebase uid, as in RevenueCat. Null for a visitor. */
let person: string | null = null;
let isDemo = false;

/** Events from now on are this person's. Mixpanel keeps the last one on the device, so another's
 * is forgotten first; a visitor's own steps join the account they sign in to. */
function become(mp: Mixpanel, uid: string | null) {
  const last = mp.get_property('$user_id') as string | undefined;
  if (last && last !== uid) mp.reset();
  if (campaign) {
    mp.register(campaign);
    campaign = null;
  }
  if (uid && last !== uid) mp.identify(uid);
}

function flush() {
  if (!mixpanel || !allowed) return;
  const now = waiting;
  waiting = [];
  for (const step of now) {
    try {
      step.run(mixpanel);
    } catch {
      // Counting is never worth breaking the app for.
    }
  }
}

async function load() {
  if (mixpanel || loading) return;
  loading = true;
  try {
    // The core loader: no session recorder, which is most of the library.
    const { default: library } =
      (await import('mixpanel-browser/src/loaders/loader-module-core')) as unknown as {
        default: Mixpanel;
      };
    // Switched off meanwhile.
    if (!allowed) return;
    // Kept apart: its types don't know `track_marketing`, and would refuse it inline.
    const config = {
      autocapture: false,
      track_pageview: false,
      // `campaign` above does it, with the ad's names only and none of its click ids.
      track_marketing: false,
      skip_first_touch_marketing: true,
      save_referrer: false,
      property_blacklist: ADDRESSES,
      // Not a cookie (unless the browser refuses storage), which would travel to our own server with every request.
      persistence: 'localStorage' as const,
    };
    library.init(token(), config);
    mixpanel = library;
  } catch {
    // No signal, or blocked: tried again with the next event.
  } finally {
    loading = false;
  }
  flush();
}

function add(step: Step) {
  if (!token() || allowed === false) return;
  waiting.push(step);
  // The oldest event goes, never who the rest belong to.
  if (waiting.length > MAX_WAITING) {
    waiting.splice(
      waiting.findIndex(({ isEvent }) => isEvent),
      1,
    );
  }
  if (!allowed) return;
  if (mixpanel) flush();
  else void load();
}

/** Deletes what the library kept on the device to send, from this page or an earlier one. It can
 * still write some just after stopping, so this runs again before it starts. */
function forgetUnsent() {
  try {
    for (const kind of ['ev', 'pp', 'gr']) localStorage.removeItem(`__mpq_${token()}_${kind}`);
  } catch {
    // Storage refused: nothing was kept.
  }
}

/** The person's answer: yes, no, or null while it isn't known, when events wait. A no drops what
 * hasn't been sent, and nothing goes out after it. */
export function allowMixpanel(answer: boolean | null) {
  if (!token() || answer === allowed) return;
  const before = allowed;
  allowed = answer;
  if (answer === false) {
    waiting = [];
    stopped = true;
    try {
      mixpanel?.stop_batch_senders();
    } catch {
      // As above.
    }
    forgetUnsent();
    return;
  }
  // What was dropped may have included who this is.
  if (before === false) {
    const uid = person;
    waiting.push({ run: (mp) => become(mp, uid), isEvent: false });
  }
  if (!answer) return;
  if (stopped) {
    stopped = false;
    forgetUnsent();
    try {
      mixpanel?.start_batch_senders();
    } catch {
      // As above.
    }
  }
  if (mixpanel) flush();
  else void load();
}

/** Whether Mixpanel is in this page, stopped or not. */
export const mixpanelLoaded = () => mixpanel !== null || loading;

/** Whether it may be sending now. */
export const mixpanelSending = () => token() !== '' && allowed === true;

/** Who is using the app: their Firebase uid, or null once nobody is signed in. */
export function setPerson(uid: string | null) {
  person = uid;
  add({ run: (mp) => become(mp, uid), isEvent: false });
}

/** Whether the ranch on screen is the demo one. */
export function setDemo(demo: boolean) {
  isDemo = demo;
}

/** Counts one step. The three shared details go with each event, not in Mixpanel's own memory,
 * which signing out clears. */
export function track<E extends keyof Events>(
  event: E,
  ...[details]: Events[E] extends null ? [] : [Events[E]]
) {
  const properties = {
    ...(details as object | undefined),
    platform: 'web',
    is_demo: isDemo,
    app_version: import.meta.env.VITE_APP_VERSION || 'dev',
    time: Date.now() / 1000,
  };
  add({ run: (mp) => mp.track(event, properties), isEvent: true });
}
