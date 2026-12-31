import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api/client';
import { AuthContext, type AuthApi } from '../features/auth/useAuth';
import { ActiveRanchProvider } from './ActiveRanchProvider';
import { rememberLinkedRanch } from './linkedRanch';
import { RanchSwitcher } from './RanchSwitcher';
import { activeRanchKey, useActiveRanch } from './useActiveRanch';

const place = { address: null, latitude: null, longitude: null };
const ranchA = {
  id: 'ranch-a',
  name: 'Rancho A',
  role: 'DUENO' as const,
  permissions: [],
  is_owner: true,
  can_edit: true,
  is_demo: false,
  ...place,
};
const ranchB = {
  id: 'ranch-b',
  name: 'Rancho B',
  role: 'TECNICO_CAMPO' as const,
  permissions: ['ANIMALS_VIEW' as const],
  is_owner: false,
  can_edit: false,
  is_demo: false,
  ...place,
};

function authFor(ranches = [ranchA, ranchB]): AuthApi {
  const user = {
    id: 'user-1',
    first_name: 'Ana',
    last_name: null,
    email: 'ana@example.com',
    phone: null,
    photo_url: null,
    usage_recording: true,
    terms: { status: 'ACCEPTED' as const, due_at: null },
  };
  const noop = vi.fn(async () => {});
  return {
    state: {
      status: 'signedIn',
      account: { user, ranches, ranch_creation: 'upsell', is_admin: false },
      created: false,
    },
    signIn: noop,
    signUp: noop,
    signInWith: noop,
    resetPassword: noop,
    sendVerificationEmail: noop,
    refreshIdentity: noop,
    signOut: noop,
    deleteOthersRecords: vi.fn(),
    retry: vi.fn(),
    refreshAccount: noop,
    setUser: vi.fn(),
    uid: () => null,
    canChangePassword: () => true,
    changePassword: noop,
  };
}

/** Two unrelated queries: switching must refetch both, each with the new ranch. */
function Probe() {
  const { can } = useActiveRanch();
  const members = useQuery({
    queryKey: ['members'],
    queryFn: async () => (await api.GET('/api/ranch/members')).data,
  });
  const ranches = useQuery({
    queryKey: ['ranches'],
    queryFn: async () => (await api.GET('/api/ranches')).data,
  });
  return (
    <p>
      {members.data && ranches.data ? 'loaded' : 'loading'}
      {can('ANIMALS_VIEW') ? ' can-view' : ''}
    </p>
  );
}

let calls: { path: string; ranch: string | null }[];

function renderWith(auth = authFor()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>
        <ActiveRanchProvider>
          <RanchSwitcher />
          <Probe />
        </ActiveRanchProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const switcher = () => screen.getByRole('button', { name: /Rancho/ });

beforeEach(() => {
  calls = [];
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      calls.push({
        path: new URL(request.url).pathname,
        ranch: request.headers.get('X-Ranch-Id'),
      });
      return Response.json([]);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ActiveRanchProvider', () => {
  it('starts on the first ranch and sends it with every call', async () => {
    renderWith();
    expect(await screen.findByText('loaded')).toBeInTheDocument();
    expect(switcher()).toHaveTextContent('Rancho A');
    expect(calls.map((call) => call.ranch)).toEqual(['ranch-a', 'ranch-a']);
  });

  it('lists the user ranches and, on a switch, refetches every query with the new ranch', async () => {
    renderWith();
    await screen.findByText('loaded');
    calls = [];

    await userEvent.click(switcher());
    const options = await screen.findAllByRole('menuitemradio');
    expect(options.map((option) => option.textContent)).toEqual(['Rancho A', 'Rancho B']);
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Rancho B' }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(new Set(calls.map((call) => call.path))).toEqual(
      new Set(['/api/ranch/members', '/api/ranches']),
    );
    expect(calls.every((call) => call.ranch === 'ranch-b')).toBe(true);
    expect(switcher()).toHaveTextContent('Rancho B');
    expect(localStorage.getItem(activeRanchKey('user-1'))).toBe('ranch-b');
  });

  it('shows no data from the old ranch while the new one loads', async () => {
    renderWith();
    await screen.findByText('loaded');
    let release = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            release = () => resolve(Response.json([]));
          }),
      ),
    );

    await userEvent.click(switcher());
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Rancho B' }));

    expect(await screen.findByText(/loading/)).toBeInTheDocument();
    release();
  });

  it('reopens on the ranch chosen last time', async () => {
    localStorage.setItem(activeRanchKey('user-1'), 'ranch-b');
    renderWith();
    expect(await screen.findByText(/loaded/)).toBeInTheDocument();
    expect(switcher()).toHaveTextContent('Rancho B');
    expect(calls.every((call) => call.ranch === 'ranch-b')).toBe(true);
  });

  it('opens the ranch an email link names, and remembers it', async () => {
    localStorage.setItem(activeRanchKey('user-1'), 'ranch-a');
    window.history.replaceState(null, '', '/vacas/cow-1?rancho=ranch-b');
    try {
      renderWith();
      expect(await screen.findByText(/loaded/)).toBeInTheDocument();
      expect(switcher()).toHaveTextContent('Rancho B');
      expect(calls.every((call) => call.ranch === 'ranch-b')).toBe(true);
      expect(localStorage.getItem(activeRanchKey('user-1'))).toBe('ranch-b');

      await userEvent.click(switcher());
      await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Rancho A' }));
      expect(switcher()).toHaveTextContent('Rancho A');
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('opens a linked ranch remembered before sign-in', async () => {
    rememberLinkedRanch('?rancho=ranch-b');
    renderWith();
    expect(await screen.findByText(/loaded/)).toBeInTheDocument();
    expect(switcher()).toHaveTextContent('Rancho B');
    expect(sessionStorage.length).toBe(0);
  });

  it('ignores a linked ranch the user is not a member of', async () => {
    window.history.replaceState(null, '', '/?rancho=ranch-other');
    try {
      renderWith();
      await screen.findByText('loaded');
      expect(switcher()).toHaveTextContent('Rancho A');
      expect(calls.every((call) => call.ranch === 'ranch-a')).toBe(true);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('falls back to the first ranch when the stored one is gone', async () => {
    localStorage.setItem(activeRanchKey('user-1'), 'ranch-removed');
    renderWith();
    await screen.findByText('loaded');
    expect(switcher()).toHaveTextContent('Rancho A');
    expect(calls.every((call) => call.ranch === 'ranch-a')).toBe(true);
  });

  it('still sends the ranch on calls made after mount under StrictMode', async () => {
    const queryClient = new QueryClient();
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={authFor()}>
            <ActiveRanchProvider>
              <p>ready</p>
            </ActiveRanchProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      </StrictMode>,
    );
    await screen.findByText('ready');
    calls = [];

    await api.POST('/api/ranch/invitations', {
      body: { email: 'a@b.co', first_name: 'A', role: 'MEDICO', permissions: ['ANIMALS_VIEW'] },
    });

    expect(calls).toEqual([{ path: '/api/ranch/invitations', ranch: 'ranch-a' }]);
  });

  it('stops sending the ranch once the shell unmounts (sign-out)', async () => {
    const { unmount } = renderWith();
    await screen.findByText('loaded');
    unmount();
    calls = [];

    await api.GET('/api/ranches');

    expect(calls).toEqual([{ path: '/api/ranches', ranch: null }]);
  });

  it('keeps sending the ranch after StrictMode remounts its effects (dev)', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <AuthContext.Provider value={authFor()}>
            <ActiveRanchProvider>
              <Probe />
            </ActiveRanchProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      </StrictMode>,
    );
    await screen.findByText('loaded');
    calls = [];

    // A later call, such as a form's save, must still carry it.
    await api.PATCH('/api/ranch', { body: { name: 'B' } });

    expect(calls).toEqual([{ path: '/api/ranch', ranch: 'ranch-a' }]);
  });

  it('answers can() from the active ranch permissions', async () => {
    localStorage.setItem(activeRanchKey('user-1'), 'ranch-b');
    renderWith();
    expect(await screen.findByText('loaded can-view')).toBeInTheDocument();
  });
});
