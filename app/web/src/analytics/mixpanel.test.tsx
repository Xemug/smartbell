/// <reference types="node" />
import { readFileSync } from 'node:fs';

import { render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActiveRanchApi } from '../app/useActiveRanch';
import type { AuthApi, AuthState } from '../features/auth/useAuth';
import { herdSize, openedFrom, readOpenedFrom } from './events';

/** Mixpanel's library: what it was told, and the person it keeps on the device between pages. */
const library = vi.hoisted(() => ({
  calls: [] as unknown[][],
  user: undefined as string | undefined,
  config: undefined as Record<string, unknown> | undefined,
  fails: false,
  throws: false,
}));
vi.mock('mixpanel-browser/src/loaders/loader-module-core', () => {
  const says =
    (name: string) =>
    (...args: unknown[]) => {
      if (library.throws) throw new Error('mixpanel changed');
      library.calls.push([name, ...args]);
    };
  return {
    default: {
      init: (token: string, config: Record<string, unknown>) => {
        if (library.fails) throw new Error('blocked');
        library.config = config;
        library.calls.push(['init', token]);
      },
      get_property: () => library.user,
      identify: (uid: string) => {
        says('identify')(uid);
        library.user = uid;
      },
      reset: () => {
        says('reset')();
        library.user = undefined;
      },
      register: says('register'),
      track: says('track'),
      stop_batch_senders: says('stop'),
      start_batch_senders: says('start'),
    },
  };
});

/** A fresh page load: the module keeps what it knows between calls. */
async function openPage({ token = 'mp-token', path = '/', version = '1a2b3c4d' } = {}) {
  vi.resetModules();
  vi.stubEnv('VITE_MIXPANEL_TOKEN', token);
  vi.stubEnv('VITE_APP_VERSION', version);
  window.history.replaceState(null, '', path);
  library.calls = [];
  return import('./mixpanel');
}
/** Long enough for the library to have been imported, if anything asked for it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const names = () => library.calls.map(([name]) => name);
const events = () => library.calls.filter(([name]) => name === 'track').map(([, event]) => event);
const details = (event: string) =>
  library.calls.find(([name, each]) => name === 'track' && each === event)?.[2];

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllEnvs();
  Object.assign(library, { calls: [], user: undefined, config: undefined });
  Object.assign(library, { fails: false, throws: false });
});
afterEach(() => vi.useRealTimers());

describe('Mixpanel', () => {
  it('does nothing without a token', async () => {
    const mp = await openPage({ token: '' });
    mp.allowMixpanel(true);
    mp.setPerson('uid-1');
    mp.track('Viewed > Animal list');
    await settle();

    expect(library.calls).toEqual([]);
    expect(mp.mixpanelLoaded()).toBe(false);
    expect(mp.mixpanelSending()).toBe(false);
  });

  it('is not even loaded for someone who said no', async () => {
    const mp = await openPage();
    mp.allowMixpanel(false);
    mp.track('Viewed > Animal list');
    await settle();

    expect(library.calls).toEqual([]);
    expect(mp.mixpanelLoaded()).toBe(false);
  });

  it('keeps events until the answer is known, then sends them with the time they happened', async () => {
    const mp = await openPage();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T10:00:00Z') });
    mp.track('Viewed > Task list');
    vi.setSystemTime(new Date('2026-12-31T10:05:00Z'));
    await settle();
    expect(library.calls).toEqual([]);

    mp.allowMixpanel(true);
    await waitFor(() => expect(events()).toEqual(['Viewed > Task list']));
    expect(details('Viewed > Task list')).toEqual({
      platform: 'web',
      is_demo: false,
      app_version: '1a2b3c4d',
      time: Date.parse('2026-12-31T10:00:00Z') / 1000,
    });
  });

  it('drops what was waiting when the answer is no', async () => {
    const mp = await openPage();
    mp.setPerson('uid-1');
    mp.track('Viewed > Task list');
    mp.allowMixpanel(false);
    mp.allowMixpanel(true);
    mp.track('Viewed > Animal list');

    await waitFor(() => expect(events()).toEqual(['Viewed > Animal list']));
    // Whose it is wasn't dropped with them.
    expect(names()).toEqual(['init', 'identify', 'track']);
  });

  it('stops at a no and starts again at a yes', async () => {
    const mp = await openPage();
    mp.allowMixpanel(true);
    await waitFor(() => expect(names()).toEqual(['init']));
    mp.allowMixpanel(false);
    mp.track('Viewed > Animal list');
    await settle();
    expect(names()).toEqual(['init', 'stop']);
    expect(mp.mixpanelSending()).toBe(false);

    mp.allowMixpanel(true);
    mp.track('Viewed > Task list');
    expect(events()).toEqual(['Viewed > Task list']);
    expect(names()).toContain('start');
  });

  it('forgets at a no what an earlier page left to send, even without the library', async () => {
    const kept = '__mpq_mp-token_ev';
    localStorage.setItem(kept, '[]');
    const mp = await openPage();
    mp.allowMixpanel(false);
    expect(localStorage.getItem(kept)).toBeNull();

    localStorage.setItem(kept, '[]'); // Written late, after stopping.
    mp.allowMixpanel(true);
    expect(localStorage.getItem(kept)).toBeNull();
  });

  it('sends no address: an invite’s holds its token', async () => {
    const mp = await openPage();
    mp.allowMixpanel(true);
    await waitFor(() => expect(library.config).toBeDefined());

    expect(library.config).toMatchObject({
      autocapture: false,
      track_pageview: false,
      save_referrer: false,
      persistence: 'localStorage',
    });
    expect(library.config?.property_blacklist).toEqual(
      expect.arrayContaining(['$current_url', '$referrer', '$initial_referrer', 'mp_keyword']),
    );
  });

  it('remembers the ad they came from, though the app has left its address', async () => {
    const mp = await openPage({ path: '/?utm_source=facebook&utm_campaign=leche&fbclid=secret' });
    window.history.replaceState(null, '', '/bienvenida');
    mp.setPerson(null);
    mp.allowMixpanel(true);

    await waitFor(() =>
      expect(library.calls).toContainEqual([
        'register',
        { utm_source: 'facebook', utm_campaign: 'leche' },
      ]),
    );
  });

  it('joins a visitor’s steps to the account, and never mixes two people', async () => {
    const mp = await openPage();
    mp.allowMixpanel(true);
    mp.setPerson(null);
    mp.track('Signup start', { invited: false });
    mp.setPerson('uid-1');
    mp.setPerson('uid-1'); // Read again: still them.
    await waitFor(() => expect(names()).toEqual(['init', 'track', 'identify']));

    mp.setPerson(null); // Signed out.
    mp.track('Onboarding > Slides start');
    mp.setPerson('uid-2');
    expect(names().slice(3)).toEqual(['reset', 'track', 'identify']);
  });

  it('forgets whoever used the device before, when the page opens for another', async () => {
    library.user = 'uid-1';
    const mp = await openPage();
    mp.allowMixpanel(true);
    mp.setPerson('uid-2');

    await waitFor(() => expect(names()).toEqual(['init', 'reset', 'identify']));
  });

  it('marks what happens in the demo ranch', async () => {
    const mp = await openPage();
    mp.allowMixpanel(true);
    mp.setDemo(true);
    mp.track('Viewed > Animal list');
    mp.setDemo(false); // Before the library arrived.
    mp.track('Viewed > Task list');

    await waitFor(() => expect(events()).toHaveLength(2));
    expect(details('Viewed > Animal list')).toMatchObject({ is_demo: true });
    expect(details('Viewed > Task list')).toMatchObject({ is_demo: false });
  });

  it('tries again with the next event when it could not be loaded', async () => {
    library.fails = true;
    const mp = await openPage();
    mp.allowMixpanel(true);
    mp.track('Viewed > Animal list');
    await settle();
    expect(events()).toEqual([]);

    library.fails = false;
    mp.track('Viewed > Task list');
    await waitFor(() => expect(events()).toEqual(['Viewed > Animal list', 'Viewed > Task list']));
  });

  it('does not pile up events forever while it waits', async () => {
    const mp = await openPage();
    mp.setPerson('uid-1');
    for (let n = 0; n < 250; n++) mp.track('Viewed > Animal list');
    mp.allowMixpanel(true);

    await waitFor(() => expect(events()).toHaveLength(199));
    expect(names()[1]).toBe('identify'); // Still known whose they are.
  });

  it('keeps the app standing when Mixpanel throws', async () => {
    const mp = await openPage();
    mp.allowMixpanel(true);
    await waitFor(() => expect(names()).toEqual(['init']));
    library.throws = true;

    expect(() => {
      mp.setPerson('uid-1');
      mp.track('Viewed > Animal list');
      mp.allowMixpanel(false);
    }).not.toThrow();
  });
});

describe('who and where', () => {
  type SignedIn = Extract<AuthState, { status: 'signedIn' }>;
  const signedIn = (signIn?: SignedIn['signIn'], usage_recording = true) =>
    ({
      status: 'signedIn',
      account: { user: { id: 'u1', email: 'ana@example.com', first_name: 'Ana', usage_recording } },
      signIn,
    }) as AuthState;

  /** The app on this page load, in development's double-effects mode. */
  async function app(state: AuthState) {
    const { UsageRecordingSync } = await import('./UsageRecordingSync');
    const { MixpanelPerson } = await import('./MixpanelSync');
    const { AuthContext: Auth } = await import('../features/auth/useAuth');
    const refreshAccount = vi.fn(async () => {});
    const tree = (now: AuthState) => (
      <StrictMode>
        <Auth.Provider
          value={{ state: now, refreshAccount, uid: () => 'firebase-uid' } as unknown as AuthApi}
        >
          <UsageRecordingSync />
          <MixpanelPerson />
        </Auth.Provider>
      </StrictMode>
    );
    const view = render(tree(state));
    return { become: (next: AuthState) => view.rerender(tree(next)), refreshAccount };
  }

  it('counts a new account once, by its method, as the uid and nothing else', async () => {
    await openPage();
    const { become } = await app({ status: 'signedOut' });
    const created = signedIn({ method: 'google', created: true });
    become(created);
    become({ ...created } as AuthState); // The account read again.

    await waitFor(() => expect(events()).toHaveLength(2));
    await settle();
    expect(events()).toEqual(['User > Sign Up General', 'User > Sign Up Google']);
    expect(details('User > Sign Up General')).toMatchObject({ method: 'google', invited: false });
    expect(library.calls.filter(([name]) => name === 'identify')).toEqual([
      ['identify', 'firebase-uid'],
    ]);
    expect(JSON.stringify(library.calls)).not.toMatch(/Ana|ana@/);
  });

  it('says when the new account came from an invitation', async () => {
    await openPage();
    sessionStorage.setItem('smartbell.pendingInvitation', 'secret-token');
    await app(signedIn({ method: 'email', created: true }));

    await waitFor(() => expect(events()).toHaveLength(2));
    expect(details('User > Sign Up Regular')).toMatchObject({ invited: true });
    expect(JSON.stringify(library.calls)).not.toContain('secret-token');
  });

  it('counts a log-in, but not the app opening already signed in', async () => {
    await openPage();
    const { become } = await app(signedIn());
    await waitFor(() => expect(names()).toContain('identify'));
    expect(events()).toEqual([]);

    become({ status: 'signedOut' });
    become(signedIn({ method: 'apple', created: false }));
    expect(events()).toEqual(['Login']);
    expect(details('Login')).toMatchObject({ method: 'apple' });
  });

  it('counts a visitor on a new device, and not on one that said no', async () => {
    let mp = await openPage();
    await app({ status: 'signedOut' });
    mp.track('Onboarding > Slides start');
    await waitFor(() => expect(events()).toEqual(['Onboarding > Slides start']));

    localStorage.setItem('smartbell.usageRecording', 'off');
    mp = await openPage();
    await app({ status: 'signedOut' });
    mp.track('Onboarding > Slides start');
    await settle();
    expect(library.calls).toEqual([]);
  });

  it('sends nothing of a log-in to an account that said no', async () => {
    await openPage();
    await app(signedIn({ method: 'email', created: false }, false));
    await settle();

    expect(library.calls).toEqual([]);
  });

  it('stops when the switch goes off in another tab, and asks again on coming back', async () => {
    await openPage();
    const { refreshAccount } = await app(signedIn());
    await waitFor(() => expect(names()).toContain('init'));
    const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));
    comeBack();
    expect(refreshAccount).toHaveBeenCalledTimes(1);

    window.dispatchEvent(
      new StorageEvent('storage', { key: 'smartbell.usageRecording', newValue: 'off' }),
    );
    expect(names()).toContain('stop');
    comeBack();
    expect(refreshAccount).toHaveBeenCalledTimes(1);
  });

  it('knows the demo ranch while its shell is on screen', async () => {
    const mp = await openPage();
    mp.allowMixpanel(true);
    const { MixpanelRanch } = await import('./MixpanelSync');
    const { ActiveRanchContext: Ranch } = await import('../app/useActiveRanch');
    const view = render(
      <Ranch.Provider value={{ activeRanch: { id: 'demo', is_demo: true } } as ActiveRanchApi}>
        <MixpanelRanch />
      </Ranch.Provider>,
    );
    mp.track('Viewed > Animal list');
    view.unmount();
    mp.track('Onboarding > Slides start');

    await waitFor(() => expect(events()).toHaveLength(2));
    expect(details('Viewed > Animal list')).toMatchObject({ is_demo: true });
    expect(details('Onboarding > Slides start')).toMatchObject({ is_demo: false });
  });

  it('is in the app and its shell', () => {
    expect(readFileSync('src/App.tsx').toString()).toContain('<MixpanelPerson />');
    expect(readFileSync('src/app/AppShell.tsx').toString()).toContain('<MixpanelRanch />');
  });
});

describe('the details', () => {
  it.each([
    [1, '1-19'],
    [19, '1-19'],
    [20, '20-49'],
    [49, '20-49'],
    [50, '50-79'],
    [79, '50-79'],
    [80, '80-150'],
    [150, '80-150'],
    [151, '151+'],
  ])('put %i cows in the range %s', (cows, range) => expect(herdSize(cows)).toBe(range));

  it('read where the membership was opened from, whatever the link carried', () => {
    expect(readOpenedFrom(openedFrom('tasks'))).toBe('tasks');
    for (const state of [null, undefined, 'x', { openedFrom: 'ana@example.com' }]) {
      expect(readOpenedFrom(state)).toBe('other');
    }
  });
});
