/// <reference types="node" />
import { readFileSync } from 'node:fs';

import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActiveRanchApi } from '../app/useActiveRanch';
import type { AuthApi, AuthState } from '../features/auth/useAuth';

const ranch = (is_demo: boolean) =>
  ({
    activeRanch: { id: is_demo ? 'demo' : 'real', name: 'La Esperanza', is_demo },
  }) as ActiveRanchApi;
const auth = {
  state: { status: 'signedIn', account: { user: { id: 'u1', email: 'ana@example.com' } } },
  uid: () => 'firebase-uid',
} as unknown as AuthApi;

/** A fresh page load: the module keeps what it knows between calls. The last page's own listeners
 * go with it. `allowed`: what the person answered, null while it isn't known. */
const closePage = vi.hoisted(() => ({ now: () => {} }));
async function openPage(path: string, projectId = 'abc123', allowed: boolean | null = true) {
  closePage.now();
  const add = vi.spyOn(window, 'addEventListener');
  vi.resetModules();
  vi.stubEnv('VITE_CLARITY_PROJECT_ID', projectId);
  delete window.clarity;
  document.head.replaceChildren();
  window.history.replaceState(null, '', path);
  const { startClarity, allowClarity } = await import('./clarity');
  startClarity();
  const added = add.mock.calls.map(([type, listener]) => [type, listener] as const);
  add.mockRestore();
  closePage.now = () => added.forEach(([type, l]) => window.removeEventListener(type, l));
  if (allowed !== null) allowClarity(allowed);
  return allowClarity;
}
const pageLoaded = () => window.dispatchEvent(new Event('load'));
const tags = () =>
  [...document.querySelectorAll('script')].map((s) => s.src).filter((s) => s.includes('clarity'));

/** Clarity's script arriving: it takes the queued calls. Returns what restarts it, as a new page. */
function clarityArrives() {
  const queued = window.clarity?.q as unknown[][];
  const calls: unknown[][] = [];
  window.clarity = (...args) => calls.push(args);
  const [method, onStart, ...options] = queued[0] ?? [];
  expect([method, ...options]).toEqual(['metadata', false, true]);
  expect(queued).toHaveLength(1);
  (onStart as () => void)();
  return { calls, restart: onStart as () => void };
}

async function shell(ranchIsDemo: boolean) {
  const { ClaritySync } = await import('./ClaritySync');
  // The contexts of this page load, not the ones imported above before the modules were reset.
  const { ActiveRanchContext: Ranch } = await import('../app/useActiveRanch');
  const { AuthContext: Auth } = await import('../features/auth/useAuth');
  const tree = (isDemo: boolean) => (
    <Auth.Provider value={auth}>
      <Ranch.Provider value={ranch(isDemo)}>
        <ClaritySync />
      </Ranch.Provider>
    </Auth.Provider>
  );
  const view = render(tree(ranchIsDemo));
  return { ...view, switchTo: (isDemo: boolean) => view.rerender(tree(isDemo)) };
}

describe('Clarity', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    vi.unstubAllEnvs();
  });

  it('does nothing without a project id', async () => {
    await openPage('/', '');
    pageLoaded();
    await shell(false);
    expect(tags()).toEqual([]);
    expect(window.clarity).toBeUndefined();
  });

  it('loads its tag once, after the page', async () => {
    await openPage('/');
    expect(tags()).toEqual([]);
    pageLoaded();
    pageLoaded();
    expect(tags()).toEqual(['https://www.clarity.ms/tag/abc123']);
  });

  it('tags every page with the uid and the kind of ranch, never the email', async () => {
    await openPage('/');
    const { switchTo, unmount } = await shell(true);
    pageLoaded();
    const { calls, restart } = clarityArrives();
    const demo = [
      ['identify', 'firebase-uid'],
      ['set', 'is_demo', 'true'],
    ];
    expect(calls).toEqual(demo);

    restart(); // Another page: Clarity forgot both.
    expect(calls).toEqual([...demo, ...demo]);

    calls.length = 0;
    switchTo(false);
    expect(calls).toEqual([
      ['identify', 'firebase-uid'],
      ['set', 'is_demo', 'false'],
    ]);

    calls.length = 0;
    unmount(); // Signed out.
    restart();
    expect(calls).toEqual([]);
  });

  it('keeps the app standing when Clarity throws', async () => {
    await openPage('/');
    pageLoaded();
    const { restart } = clarityArrives();
    window.clarity = () => {
      throw new Error('clarity changed');
    };
    await shell(false);
    expect(restart).not.toThrow();
  });

  it('never records a tab that opened an invite: its address holds the token', async () => {
    await openPage('/invitacion/secret-token');
    window.history.pushState(null, '', '/registro'); // Before the page finished loading.
    pageLoaded();
    expect(tags()).toEqual([]);
    await openPage('/'); // Later in the same tab.
    pageLoaded();
    expect(tags()).toEqual([]);
  });

  it('does not record an invite when the browser refuses storage, nor the pages after it', async () => {
    const refuse = () => {
      throw new Error('refused');
    };
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
    const allow = await openPage('/invitacion/secret-token', 'abc123', null);
    pageLoaded();
    window.history.pushState(null, '', '/registro');
    allow(true); // Signed up: the answer comes long after the page loaded.
    set.mockRestore();
    get.mockRestore();
    expect(tags()).toEqual([]);
  });

  it('does not record an invite when the answer comes after the page loaded', async () => {
    const allow = await openPage('/invitacion/secret-token', 'abc123', null);
    pageLoaded();
    allow(true);
    expect(tags()).toEqual([]);

    sessionStorage.clear();
    const allowLater = await openPage('/entrar', 'abc123', null);
    pageLoaded();
    sessionStorage.setItem('smartbell.pendingInvitation', 'secret-token');
    allowLater(true);
    expect(tags()).toEqual([]);
  });

  it('does not record while an invite waits for the sign-in, which reopens it', async () => {
    sessionStorage.setItem('smartbell.pendingInvitation', 'secret-token');
    await openPage('/entrar');
    pageLoaded();
    expect(tags()).toEqual([]);
  });

  it('is started by the app', () => {
    expect(readFileSync('src/main.tsx').toString()).toMatch(/^startClarity\(\);$/m);
    expect(readFileSync('src/App.tsx').toString()).toContain('<UsageRecordingSync />');
  });

  it('masks the whole page', () => {
    expect(readFileSync('index.html').toString()).toContain('<body data-clarity-mask="true">');
  });
});

describe('the recording switch', () => {
  const KEY = 'smartbell.usageRecording';
  const refreshAccount = vi.fn(async () => {});
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    vi.unstubAllEnvs();
    refreshAccount.mockClear();
  });

  const signedIn = (usage_recording?: boolean, kept?: boolean) =>
    ({ status: 'signedIn', account: { user: { id: 'u1', usage_recording } }, kept }) as AuthState;

  /** The app on this page load, whose sign-in then goes through other states. */
  async function app(state: AuthState) {
    const { UsageRecordingSync } = await import('./UsageRecordingSync');
    const { AuthContext: Auth } = await import('../features/auth/useAuth');
    const tree = (now: AuthState) => (
      <Auth.Provider value={{ state: now, refreshAccount } as unknown as AuthApi}>
        <UsageRecordingSync />
      </Auth.Provider>
    );
    const view = render(tree(state));
    return (next: AuthState) => view.rerender(tree(next));
  }
  const newPage = () => openPage('/', 'abc123', null);
  const otherTab = (key: string, newValue: string) =>
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }));

  it('loads nothing on a new device until the account answers yes', async () => {
    await newPage();
    const become = await app({ status: 'loading' });
    pageLoaded();
    expect(tags()).toEqual([]);
    become({ status: 'signedOut' });
    expect(tags()).toEqual([]);
    become(signedIn(true));
    expect(tags()).toHaveLength(1);
  });

  it('loads nothing for an account that switched it off, nor after, on a device that said yes', async () => {
    localStorage.setItem(KEY, 'on');
    await newPage();
    const become = await app({ status: 'loading' });
    pageLoaded();
    become(signedIn(false));
    become({ status: 'signedOut' });
    expect(tags()).toEqual([]);
    expect(localStorage.getItem(KEY)).toBe('off');

    await newPage(); // Reloaded while signed out: the device remembers.
    await app({ status: 'signedOut' });
    pageLoaded();
    expect(tags()).toEqual([]);
  });

  it('forgets an old yes when the no cannot be stored', async () => {
    localStorage.setItem(KEY, 'on');
    await newPage();
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    await app(signedIn(false));
    full.mockRestore();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('does not trust a yes kept on the device until the API repeats it', async () => {
    localStorage.setItem(KEY, 'on');
    await newPage();
    const become = await app(signedIn(true, true));
    pageLoaded();
    expect(tags()).toEqual([]);
    become(signedIn(false)); // They had said no on another device.
    expect(tags()).toEqual([]);
    become(signedIn(true));
    expect(tags()).toHaveLength(1);
  });

  it('waits when a kept account does not say, whatever the device last said', async () => {
    localStorage.setItem(KEY, 'on');
    await newPage();
    await app(signedIn(undefined, true));
    pageLoaded();
    expect(tags()).toEqual([]);
  });

  it('records the pages before signing in where the last answer was yes, loading once', async () => {
    localStorage.setItem(KEY, 'on');
    await newPage();
    const become = await app({ status: 'loading' });
    pageLoaded();
    expect(tags()).toEqual([]); // Someone may be signed in, and may have said no elsewhere.
    become({ status: 'signedOut' });
    expect(tags()).toHaveLength(1);
    become(signedIn(true));
    expect(tags()).toHaveLength(1);
  });

  it('stops for whoever signs in having said no, even before their account opens', async () => {
    localStorage.setItem(KEY, 'on');
    await newPage();
    const become = await app({ status: 'signedOut' });
    pageLoaded();
    const { calls } = clarityArrives();
    become({ status: 'othersRecords', count: 2, recorded: false });
    expect(calls).toEqual([['stop']]);
  });

  it('stops, not reloads, when the switch goes off in another tab', async () => {
    await openPage('/');
    pageLoaded();
    const { calls } = clarityArrives();
    otherTab('smartbell.language', 'en');
    expect(calls).toEqual([]);
    otherTab(KEY, 'off');
    expect(calls).toEqual([['stop']]);
  });

  it('asks again on coming back to the app, only while it records', async () => {
    await newPage();
    const become = await app(signedIn(true));
    const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));
    comeBack();
    expect(refreshAccount).not.toHaveBeenCalled();
    pageLoaded();
    comeBack();
    expect(refreshAccount).toHaveBeenCalledTimes(1);
    become(signedIn(false));
    comeBack();
    expect(refreshAccount).toHaveBeenCalledTimes(1);
  });
});
