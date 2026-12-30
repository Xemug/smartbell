/// <reference types="node" />
import { readFileSync } from 'node:fs';

import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActiveRanchApi } from '../app/useActiveRanch';
import type { AuthApi } from '../features/auth/useAuth';

const ranch = (is_demo: boolean) =>
  ({
    activeRanch: { id: is_demo ? 'demo' : 'real', name: 'La Esperanza', is_demo },
  }) as ActiveRanchApi;
const auth = {
  state: { status: 'signedIn', account: { user: { id: 'u1', email: 'ana@example.com' } } },
  uid: () => 'firebase-uid',
} as unknown as AuthApi;

/** A fresh page load: the module keeps what it knows between calls. */
async function openPage(path: string, projectId = 'abc123') {
  vi.resetModules();
  vi.stubEnv('VITE_CLARITY_PROJECT_ID', projectId);
  delete window.clarity;
  document.head.replaceChildren();
  window.history.replaceState(null, '', path);
  const { startClarity } = await import('./clarity');
  startClarity();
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

  it('does not record an invite when the browser refuses storage', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('refused');
    });
    await openPage('/invitacion/secret-token');
    pageLoaded();
    vi.restoreAllMocks();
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
  });

  it('masks the whole page', () => {
    expect(readFileSync('index.html').toString()).toContain('<body data-clarity-mask="true">');
  });
});
