import 'fake-indexeddb/auto';

import { onlineManager, useIsRestoring, type QueryClient } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { createStore, get } from 'idb-keyval';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveRanchId } from '../api/client';
import { AuthProvider } from '../features/auth/AuthProvider';
import type { AuthBackend } from '../features/auth/backend';
import { LoginPage } from '../features/auth/LoginPage';
import { useAuth } from '../features/auth/useAuth';
import { SnackbarProvider } from '../ui/SnackbarProvider';
import { OfflineQueryProvider } from './OfflineQueryProvider';
import { setQueueOwner } from './owner';
import { PendingWritesChip } from './PendingWritesChip';
import { createQueryClient } from './persist';
import { retryTiming } from './queue';
import { refusedWrites, type RefusedWrite } from './refused';
import { useQueuedWrite } from './useQueuedWrite';

/** The identity provider. `set(null)` is a sign-out nobody chose: a revoked session. */
class FakeBackend implements AuthBackend {
  private listener: (signedIn: boolean) => void = () => {};
  constructor(public user: string | null = null) {}
  set(user: string | null) {
    this.user = user;
    this.listener(user !== null);
  }
  onChange(listener: (signedIn: boolean) => void) {
    this.listener = listener;
    queueMicrotask(() => listener(this.user !== null));
    return () => {};
  }
  getToken = async () => this.user;
  uid = () => this.user;
  signIn = async (email: string) => this.set(email);
  signUp = async (email: string) => this.set(email);
  signInWithProvider = async () => {};
  sendPasswordReset = async () => {};
  sendEmailVerification = async () => {};
  refreshIdentity = async () => {};
  hasPassword = () => true;
  changePassword = async () => {};
  signOut = vi.fn(async () => this.set(null));
}

let sent: { liters: unknown; as: string | null }[];
/** Emails the API refuses to open an account for. */
let refusedAccounts: string[];
/** The API answers 503 to every write. */
let failing: boolean;
let submit: (liters: number) => void;
let open: QueryClient | null = null;

function Screens() {
  const { state, signOut } = useAuth();
  // Changes are stored only once what the device holds has been read.
  const restoring = useIsRestoring();
  const write = useQueuedWrite('milkHerdLog');
  submit = (liters) => void write.submit({ date: '2026-12-20', total_liters: liters });
  if (state.status === 'signedOut') return <LoginPage />;
  if (state.status !== 'signedIn') return <p>{state.status}</p>;
  return (
    <>
      {!restoring && <p>Hola {state.account.user.id}</p>}
      <PendingWritesChip />
      <button type="button" onClick={() => void signOut().catch(() => {})}>
        Salir
      </button>
    </>
  );
}

function openApp(backend: FakeBackend): QueryClient {
  const client = createQueryClient();
  open = client;
  render(
    <OfflineQueryProvider client={client}>
      <SnackbarProvider>
        <AuthProvider backend={backend}>
          <MemoryRouter>
            <Screens />
          </MemoryRouter>
        </AuthProvider>
      </SnackbarProvider>
    </OfflineQueryProvider>,
  );
  return client;
}

/** The page is gone; only what the device stored is left. */
function closeApp() {
  cleanup();
  open?.clear();
  setQueueOwner(null);
  refusedWrites.reset();
}

const signal = (online: boolean) => act(() => onlineManager.setOnline(online));
const storedWrites = async () =>
  (await get<PersistedClient>('smartbell-query-cache', createStore('smartbell', 'offline')))
    ?.clientState.mutations.length ?? 0;
const queuedWrites = (client: QueryClient) => client.getMutationCache().getAll().length;
const refusal = (userId?: string): RefusedWrite => ({
  id: `r-${userId}`,
  userId,
  kind: 'recordEvent',
  label: `Celo de ${userId}`,
  code: 'deleted',
  detail: null,
  at: '2026-12-21T10:00:00Z',
});

/** Ana, signed in, with three litres logged without signal and one record refused. */
async function anaWithRecords(backend: FakeBackend) {
  const client = openApp(backend);
  await screen.findByText('Hola ana@example.com');
  signal(false);
  act(() => [10, 20, 30].forEach((liters) => submit(liters)));
  act(() => refusedWrites.add(refusal('ana@example.com')));
  await waitFor(async () => expect(await storedWrites()).toBe(3));
  return client;
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  sent = [];
  refusedAccounts = [];
  failing = false;
  retryTiming.base = 5;
  localStorage.clear();
  refusedWrites.reset();
  setActiveRanchId('ranch-1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const as = request.headers.get('Authorization')?.replace('Bearer ', '') ?? null;
      if (request.url.endsWith('/api/auth/session')) {
        if (as && refusedAccounts.includes(as))
          return Response.json({ detail: 'email_in_use' }, { status: 409 });
        return Response.json({ user: { id: as }, ranches: [], created: false });
      }
      const body = JSON.parse(await request.text()) as { total_liters?: unknown };
      sent.push({ liters: body.total_liters, as });
      if (failing) return Response.json({ detail: 'down' }, { status: 503 });
      return Response.json({ logs: [], warnings: [] });
    }),
  );
});

afterEach(() => {
  closeApp();
  retryTiming.base = 1000;
  onlineManager.setOnline(true);
  setActiveRanchId(null);
});

const NOTICE = 'Tienes 4 registros sin enviar. Entra con la misma cuenta para enviarlos.';

describe('a sign-out the user did not choose', () => {
  it('drops the screens, and keeps the queued writes and the refused list', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = await anaWithRecords(backend);
    client.setQueryData(['animals', 'herd'], { animals: [] });

    act(() => backend.set(null));

    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('ana@example.com');
    expect(client.getQueryData(['animals', 'herd'])).toBeUndefined();
    expect(queuedWrites(client)).toBe(3);
    expect(refusedWrites.list()).toHaveLength(1);
    signal(true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toEqual([]);
    expect(await storedWrites()).toBe(3);
  });

  it('sends them in order when the same user is back, also after a reload', async () => {
    const backend = new FakeBackend('ana@example.com');
    await anaWithRecords(backend);
    act(() => backend.set(null));
    await screen.findByText(NOTICE);
    closeApp();

    onlineManager.setOnline(true);
    const later = new FakeBackend();
    const client = openApp(later);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(sent).toEqual([]);

    act(() => later.set('ana@example.com'));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent.map(({ liters }) => liters)).toEqual([10, 20, 30]);
    expect(sent.every(({ as }) => as === 'ana@example.com')).toBe(true);
    expect(await screen.findByRole('button', { name: '1 sin registrar' })).toBeInTheDocument();
    await waitFor(async () => expect(await storedWrites()).toBe(0));
    expect(client.getMutationCache().findAll({ status: 'pending' })).toEqual([]);
  });

  it('deletes them, unsent and unseen, when someone else signs in', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = await anaWithRecords(backend);
    act(() => backend.set(null));
    await screen.findByText(NOTICE);
    signal(true);

    act(() => backend.set('beto@example.com'));
    expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
    await waitFor(() => expect(queuedWrites(client)).toBe(0));
    await waitFor(async () => expect(await storedWrites()).toBe(0));
    expect(refusedWrites.list()).toEqual([]);
    expect(localStorage.getItem('smartbell.refusedWrites')).toBeNull();
    expect(screen.queryByRole('button', { name: /pendiente|sin registrar/ })).toBeNull();
    expect(sent).toEqual([]);
  });

  it('keeps them when the account that signs in is refused', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = await anaWithRecords(backend);
    act(() => backend.set(null));
    signal(true);
    refusedAccounts = ['ana@gmail.example'];
    // Ana comes back with Google, and the API won't open that account.
    act(() => backend.set('ana@gmail.example'));
    await waitFor(() => expect(backend.signOut).toHaveBeenCalled());
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(queuedWrites(client)).toBe(3);
    expect(sent).toEqual([]);

    act(() => backend.set('ana@example.com'));
    await waitFor(() => expect(sent).toHaveLength(3));
  });

  it('says nothing on the sign-in screen when there is nothing held', async () => {
    openApp(new FakeBackend());
    expect(await screen.findByRole('button', { name: 'Ingresar' })).toBeInTheDocument();
    expect(screen.queryByText(/sin enviar/)).toBeNull();
  });
});

describe('a sign-out the user chose', () => {
  it('drops the writes and the refused list, from the device too', async () => {
    const client = await anaWithRecords(new FakeBackend('ana@example.com'));
    await userEvent.click(screen.getByRole('button', { name: 'Salir' }));
    expect(await screen.findByRole('button', { name: 'Ingresar' })).toBeInTheDocument();
    expect(screen.queryByText(/sin enviar/)).toBeNull();
    expect(queuedWrites(client)).toBe(0);
    expect(refusedWrites.list()).toEqual([]);
    await waitFor(async () => expect(await storedWrites()).toBe(0));
  });

  it('is final for a write between two sends, even if the same user signs back in', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = openApp(backend);
    await screen.findByText('Hola ana@example.com');
    failing = true;
    act(() => submit(10));
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole('button', { name: 'Salir' }));
    await screen.findByRole('button', { name: 'Ingresar' });
    expect(queuedWrites(client)).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    failing = false;
    sent = [];
    act(() => backend.set('ana@example.com'));
    await screen.findByText('Hola ana@example.com');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toEqual([]);
  });

  it('that failed does not make the next one count as chosen', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = await anaWithRecords(backend);
    backend.signOut.mockRejectedValueOnce(new Error('storage'));
    await userEvent.click(screen.getByRole('button', { name: 'Salir' }));
    act(() => backend.set(null));
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(queuedWrites(client)).toBe(3);
  });
});

describe('a refused record stored by an older build, which says no maker', () => {
  it('is theirs if the app opens signed in, and goes at a sign-out', async () => {
    refusedWrites.add(refusal());
    openApp(new FakeBackend('ana@example.com'));
    expect(await screen.findByRole('button', { name: '1 sin registrar' })).toBeInTheDocument();
    expect(refusedWrites.list()).toMatchObject([{ userId: 'ana@example.com' }]);
    closeApp();

    localStorage.clear();
    refusedWrites.add(refusal());
    openApp(new FakeBackend());
    await screen.findByRole('button', { name: 'Ingresar' });
    expect(refusedWrites.list()).toEqual([]);
  });
});
