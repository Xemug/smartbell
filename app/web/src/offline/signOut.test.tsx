import 'fake-indexeddb/auto';

import { onlineManager, useIsRestoring, type QueryClient } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createStore, get } from 'idb-keyval';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveRanchId } from '../api/client';
import { AuthProvider } from '../features/auth/AuthProvider';
import { AuthError, type AuthBackend } from '../features/auth/backend';
import { RequireAuth } from '../features/auth/guards';
import { RANCH_PATH } from '../features/onboarding/paths';
import { LoginPage } from '../features/auth/LoginPage';
import { OthersRecordsDialog } from '../features/auth/OthersRecordsDialog';
import { guestRoute } from '../features/auth/routes';
import { WelcomePage } from '../features/auth/WelcomePage';
import { useAuth } from '../features/auth/useAuth';
import { InvitationPage } from '../features/config/users/InvitationPage';
import { SnackbarProvider } from '../ui/SnackbarProvider';
import { OfflineQueryProvider } from './OfflineQueryProvider';
import { setQueueOwner } from './owner';
import { PendingWritesChip } from './PendingWritesChip';
import { createQueryClient, readTiming } from './persist';
import { retryTiming } from './queue';
import { refusedWrites, type RefusedWrite } from './refused';
import { useGuardedSignOut } from './useGuardedSignOut';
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
/** The API answers 503 to everything. */
let failing: boolean;
/** The API refuses every write. */
let refusing: boolean;
let submit: (liters: number, date?: string) => void;
let open: QueryClient | null = null;
/** The session call made the account. */
let created: boolean;
/** Which screen a signed-out user sees. */
let welcome: boolean;

function Screens() {
  const { state, signOut } = useAuth();
  // Changes are stored only once what the device holds has been read.
  const restoring = useIsRestoring();
  const write = useQueuedWrite('milkHerdLog');
  const guarded = useGuardedSignOut(() => void signOut());
  submit = (liters, date = '2026-12-20') => void write.submit({ date, total_liters: liters });
  if (state.status === 'signedOut') return welcome ? <WelcomePage /> : <LoginPage />;
  if (state.status === 'sessionError')
    return (
      <>
        <button type="button" onClick={guarded.request}>
          Salir sin entrar
        </button>
        {guarded.dialog}
      </>
    );
  if (state.status === 'othersRecords') return <OthersRecordsDialog />;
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

function openApp(
  backend: FakeBackend,
  screens = (
    <MemoryRouter>
      <Screens />
    </MemoryRouter>
  ),
): QueryClient {
  const client = createQueryClient();
  open = client;
  render(
    <OfflineQueryProvider client={client}>
      <SnackbarProvider>
        <AuthProvider backend={backend}>{screens}</AuthProvider>
      </SnackbarProvider>
    </OfflineQueryProvider>,
  );
  return client;
}

/** The app with its real guards, sign-in, sign-up and invitation pages. */
function openRoutes(backend: FakeBackend, path: string) {
  const router = createMemoryRouter(
    [
      guestRoute,
      { path: '/invitacion/:token', element: <InvitationPage /> },
      {
        element: <RequireAuth />,
        children: ['/', '/vacas', RANCH_PATH].map((path) => ({ path, element: <Screens /> })),
      },
    ],
    { initialEntries: [path] },
  );
  openApp(backend, <RouterProvider router={router} />);
  return router;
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

/** Ana's session is revoked with four records on the device, and the app is closed. */
async function anasRecordsHeld() {
  const backend = new FakeBackend('ana@example.com');
  await anaWithRecords(backend);
  act(() => backend.set(null));
  await screen.findByText(NOTICE);
  closeApp();
  onlineManager.setOnline(true);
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
  refusing = false;
  welcome = false;
  created = false;
  retryTiming.base = 5;
  localStorage.clear();
  sessionStorage.clear();
  refusedWrites.reset();
  setActiveRanchId('ranch-1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const as = request.headers.get('Authorization')?.replace('Bearer ', '') ?? null;
      if (request.url.endsWith('/api/auth/session')) {
        if (failing) return Response.json({ detail: 'down' }, { status: 503 });
        if (as && refusedAccounts.includes(as))
          return Response.json({ detail: 'email_in_use' }, { status: 409 });
        return Response.json({ user: { id: as }, ranches: [], created });
      }
      if (request.url.endsWith('/api/invitations/tok-1'))
        return Response.json({
          ranch_name: 'Rancho San José',
          invited_by: 'Ana',
          email: 'beto@example.com',
          role: 'MEDICO',
          status: 'pending',
        });
      const body = JSON.parse(await request.text()) as { total_liters?: unknown };
      sent.push({ liters: body.total_liters, as });
      if (failing) return Response.json({ detail: 'down' }, { status: 503 });
      if (refusing) return Response.json({ detail: 'deleted' }, { status: 409 });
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
const question = () =>
  screen.findByRole('alertdialog', { name: 'Hay registros sin enviar de otra cuenta' });
const goBack = async () => userEvent.click(await screen.findByRole('button', { name: 'Regresar' }));
const goOn = async () =>
  userEvent.click(await screen.findByRole('button', { name: 'Continuar y borrarlos' }));
/** Time enough for anything wrongly sent or deleted to show. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
/** Nothing of Ana's was sent or deleted, in memory or on the device. */
async function expectAllHeld() {
  expect(sent).toEqual([]);
  expect(open && queuedWrites(open)).toBe(3);
  expect(await storedWrites()).toBe(3);
  expect(refusedWrites.list()).toHaveLength(1);
  expect(localStorage.getItem('smartbell.refusedWrites')).toContain('r-ana@example.com');
}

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

  it('keeps a record the server refused', async () => {
    const backend = new FakeBackend('ana@example.com');
    openApp(backend);
    await screen.findByText('Hola ana@example.com');
    signal(false);
    act(() => submit(10));
    refusing = true;
    signal(true);
    await waitFor(() => expect(refusedWrites.list()).toHaveLength(1));
    act(() => backend.set(null));
    expect(await screen.findByText(/^Tienes 1 registro sin enviar/)).toBeInTheDocument();
    expect(refusedWrites.list()).toMatchObject([{ userId: 'ana@example.com', code: 'deleted' }]);
  });

  it('keeps them after an earlier sign-out that was chosen', async () => {
    const backend = new FakeBackend('ana@example.com');
    openApp(backend);
    await screen.findByText('Hola ana@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Salir' }));
    await screen.findByRole('button', { name: 'Ingresar' });
    act(() => backend.set('ana@example.com'));
    await screen.findByText('Hola ana@example.com');
    signal(false);
    act(() => submit(10));
    act(() => backend.set(null));
    expect(await screen.findByText(/^Tienes 1 registro sin enviar/)).toBeInTheDocument();
  });

  // The app opens signed in, so the session is there before the stored writes have been read.
  it('sends them when they are read from the device after the sign-in', async () => {
    await anasRecordsHeld();
    openApp(new FakeBackend('ana@example.com'));
    await screen.findByText('Hola ana@example.com');
    await waitFor(() => expect(sent).toHaveLength(3));
    await waitFor(async () => expect(await storedWrites()).toBe(0));
    expect(refusedWrites.list()).toHaveLength(1);
  });

  it('keeps every write when sending them is what finds the session revoked', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = openApp(backend);
    await screen.findByText('Hola ana@example.com');
    signal(false);
    // Three days: three scopes, so all are sent at the same time.
    act(() => ['18', '19', '20'].forEach((day) => submit(10, `2026-12-${day}`)));
    // Firebase signs the user out, then rejects each call that asked for the token.
    const getToken = backend.getToken;
    backend.getToken = async () => {
      if (backend.user) backend.set(null);
      throw new AuthError('auth/user-token-expired');
    };
    signal(true);
    expect(await screen.findByText(/^Tienes 3 registros sin enviar/)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(refusedWrites.list()).toEqual([]);
    expect(queuedWrites(client)).toBe(3);

    backend.getToken = getToken;
    act(() => backend.set('ana@example.com'));
    await waitFor(() => expect(sent).toHaveLength(3));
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

  it('keeps them when someone who never got in signs out', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = await anaWithRecords(backend);
    act(() => backend.set(null));
    signal(true);
    failing = true;
    act(() => backend.set('beto@example.com'));
    await userEvent.click(await screen.findByRole('button', { name: 'Salir sin entrar' }));
    // Nothing of his to lose, so he isn't asked about Ana's records.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(queuedWrites(client)).toBe(3);
    expect(refusedWrites.list()).toHaveLength(1);
  });

  it('says so on the welcome screen, where the user lands, and only then', async () => {
    welcome = true;
    const backend = new FakeBackend();
    openApp(backend);
    expect(await screen.findByRole('link', { name: 'Iniciar Sesión' })).toBeInTheDocument();
    expect(screen.queryByText(/sin enviar/)).toBeNull();
    closeApp();

    const ana = new FakeBackend('ana@example.com');
    await anaWithRecords(ana);
    act(() => ana.set(null));
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('ana@example.com');
  });

  it('says nothing on the sign-in screen when there is nothing held', async () => {
    openApp(new FakeBackend());
    expect(await screen.findByRole('button', { name: 'Ingresar' })).toBeInTheDocument();
    expect(screen.queryByText(/sin enviar/)).toBeNull();
  });
});

describe("someone else's sign-in, with records held on the device", () => {
  it('asks first, and until it is answered sends, deletes and opens nothing', async () => {
    const backend = new FakeBackend('ana@example.com');
    await anaWithRecords(backend);
    act(() => backend.set(null));
    await screen.findByText(NOTICE);
    signal(true);

    act(() => backend.set('beto@example.com'));
    const dialog = await question();
    expect(dialog).toHaveTextContent('guarda 4 registros sin enviar de otra cuenta');
    expect(document.body).not.toHaveTextContent(/ana|beto|@|Celo|Registro global/i);
    // A stray Enter must keep the records.
    expect(screen.getByRole('button', { name: 'Regresar' })).toHaveFocus();
    await settle();
    await expectAllHeld();
    expect(screen.queryByText(/Hola/)).toBeNull();
  });

  it.each([
    ['a write', () => submit(10)],
    ['a refused record', () => refusedWrites.add(refusal('ana@example.com'))],
  ])('asks for %s alone', async (_, record) => {
    const backend = new FakeBackend('ana@example.com');
    openApp(backend);
    await screen.findByText('Hola ana@example.com');
    signal(false);
    act(record);
    act(() => backend.set(null));
    signal(true);
    act(() => backend.set('beto@example.com'));
    expect(await question()).toHaveTextContent('guarda 1 registro sin enviar de otra cuenta');
    expect(screen.getByRole('button', { name: 'Continuar y borrarlo' })).toBeInTheDocument();
  });

  it.each([
    ['Regresar', goBack],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ])('%s signs them out and keeps every record for its maker', async (_, leave) => {
    const backend = new FakeBackend('ana@example.com');
    await anaWithRecords(backend);
    act(() => backend.set(null));
    signal(true);
    act(() => backend.set('beto@example.com'));
    await question();
    await leave();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(backend.signOut).toHaveBeenCalledTimes(1);
    await settle();
    await expectAllHeld();

    act(() => backend.set('ana@example.com'));
    await waitFor(() => expect(sent.map(({ liters }) => liters)).toEqual([10, 20, 30]));
    expect(sent.every(({ as }) => as === 'ana@example.com')).toBe(true);
    expect(await screen.findByRole('button', { name: '1 sin registrar' })).toBeInTheDocument();
  });

  it('can be answered again if the sign-out fails', async () => {
    await anasRecordsHeld();
    const backend = new FakeBackend('beto@example.com');
    backend.signOut.mockRejectedValueOnce(new Error('storage'));
    openApp(backend);
    await goBack();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regresar' })).toBeEnabled());
    await expectAllHeld();
    await goBack();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
  });

  it('Continuar y borrarlos opens the account and deletes them, unsent and unseen', async () => {
    const backend = new FakeBackend('ana@example.com');
    const client = await anaWithRecords(backend);
    act(() => backend.set(null));
    signal(true);
    act(() => backend.set('beto@example.com'));
    await goOn();
    expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
    expect(queuedWrites(client)).toBe(0);
    await waitFor(async () => expect(await storedWrites()).toBe(0));
    expect(refusedWrites.list()).toEqual([]);
    expect(localStorage.getItem('smartbell.refusedWrites')).toBeNull();
    expect(screen.queryByRole('button', { name: /pendiente|sin registrar/ })).toBeNull();
    await settle();
    expect(sent).toEqual([]);

    // His own go out as always, and he isn't asked again.
    act(() => submit(40));
    await waitFor(() => expect(sent).toEqual([{ liters: 40, as: 'beto@example.com' }]));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks again at a later sign-in, for records made since', async () => {
    await anasRecordsHeld();
    const backend = new FakeBackend('beto@example.com');
    openApp(backend);
    await goOn();
    await screen.findByText('Hola beto@example.com');
    act(() => backend.set(null));
    act(() => backend.set('ana@example.com'));
    await screen.findByText('Hola ana@example.com');
    signal(false);
    act(() => submit(50));
    act(() => backend.set(null));
    signal(true);
    act(() => backend.set('beto@example.com'));
    expect(await question()).toHaveTextContent('guarda 1 registro sin enviar');
    await settle();
    expect(sent).toEqual([]);
  });

  it('asks when the stored queue is read only after the session answers', async () => {
    await anasRecordsHeld();
    // Only the queue is held, so nothing hints at it until it has been read.
    localStorage.clear();
    refusedWrites.reset();
    let read = () => {};
    const reading = new Promise<void>((resolve) => (read = resolve));
    const original = IDBObjectStore.prototype.get;
    const slow = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      const real = original.call(this, key);
      const late = { result: undefined as unknown } as IDBRequest;
      real.onsuccess = () =>
        void reading.then(() => {
          Object.assign(late, { result: real.result as unknown });
          late.onsuccess?.(new Event('success'));
        });
      return late;
    });
    openApp(new FakeBackend('beto@example.com'));
    await settle();
    expect(vi.mocked(fetch)).toHaveBeenCalled();
    expect(slow).toHaveBeenCalled();
    expect(screen.getByText('loading')).toBeInTheDocument();
    slow.mockRestore();

    read();
    expect(await question()).toHaveTextContent('guarda 3 registros');
    expect(await storedWrites()).toBe(3);
    await goOn();
    expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
    await waitFor(async () => expect(await storedWrites()).toBe(0));
    expect(sent).toEqual([]);
  });

  it('opens without asking when the stored queue cannot be read, and leaves it alone', async () => {
    await anasRecordsHeld();
    localStorage.clear();
    refusedWrites.reset();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(() => {
      throw new Error('unreadable');
    });
    openApp(new FakeBackend('beto@example.com'));
    expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
    broken.mockRestore();
    logged.mockRestore();
    expect(await storedWrites()).toBe(3);
  });

  it('opens without asking when reading the stored queue never ends, and leaves it alone', async () => {
    await anasRecordsHeld();
    localStorage.clear();
    refusedWrites.reset();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hung = vi
      .spyOn(IDBObjectStore.prototype, 'get')
      .mockImplementation(() => ({}) as IDBRequest);
    const { limit } = readTiming;
    readTiming.limit = 200;
    try {
      openApp(new FakeBackend('beto@example.com'));
      await settle();
      expect(screen.getByText('loading')).toBeInTheDocument();
      expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
      // His own are sent, and nothing he does is stored over hers.
      act(() => submit(40));
      await waitFor(() => expect(sent).toEqual([{ liters: 40, as: 'beto@example.com' }]));
      await settle();
    } finally {
      readTiming.limit = limit;
      hung.mockRestore();
      logged.mockRestore();
    }
    expect(await storedWrites()).toBe(3);
    closeApp();

    // Once it can be read again, the next launch asks.
    openApp(new FakeBackend('beto@example.com'));
    expect(await question()).toHaveTextContent('guarda 3 registros');
  });

  it('asks again after a reload, having deleted nothing', async () => {
    await anasRecordsHeld();
    openApp(new FakeBackend('beto@example.com'));
    await question();
    closeApp();
    openApp(new FakeBackend('beto@example.com'));
    expect(await question()).toHaveTextContent('guarda 4 registros');
    await settle();
    await expectAllHeld();
  });

  it('never asks the same person, nor anyone when nothing is held', async () => {
    const asked = vi.fn();
    const watch = new MutationObserver(() => {
      if (screen.queryByRole('alertdialog')) asked();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    openApp(new FakeBackend('beto@example.com'));
    await screen.findByText('Hola beto@example.com');
    closeApp();
    await anasRecordsHeld();
    openApp(new FakeBackend('ana@example.com'));
    await screen.findByText('Hola ana@example.com');
    await waitFor(() => expect(sent).toHaveLength(3));
    watch.disconnect();
    expect(asked).not.toHaveBeenCalled();
  });
});

describe('the same question, on the real pages', () => {
  const at = (router: ReturnType<typeof openRoutes>) => router.state.location.pathname;

  it("a log-in goes on to its own home, not the previous person's page, or back to the Home", async () => {
    await anasRecordsHeld();
    const backend = new FakeBackend();
    const router = openRoutes(backend, '/vacas');
    await userEvent.click(await screen.findByRole('link', { name: 'Iniciar Sesión' }));
    await screen.findByRole('button', { name: 'Ingresar' });
    act(() => backend.set('beto@example.com'));
    await question();
    expect(at(router)).toBe('/bienvenida');
    await goBack();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    await waitFor(() => expect(at(router)).toBe('/bienvenida'));

    act(() => backend.set('beto@example.com'));
    await goOn();
    expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
    expect(at(router)).toBe('/');
  });

  it('an app that opens signed in asks before any page, and going back ends at the Home', async () => {
    await anasRecordsHeld();
    const visited: string[] = [];
    const backend = new FakeBackend('beto@example.com');
    const router = openRoutes(backend, '/vacas');
    await question();
    expect(screen.queryByText(/Hola/)).toBeNull();
    await goBack();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(at(router)).toBe('/bienvenida');

    act(() => backend.set('beto@example.com'));
    await question();
    router.subscribe(({ location }) => visited.push(location.pathname));
    await goOn();
    expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
    expect(visited).toEqual(['/']);
  });

  it('a sign-up goes on to the questions about the ranch', async () => {
    await anasRecordsHeld();
    created = true;
    const backend = new FakeBackend();
    const router = openRoutes(backend, '/registro');
    await screen.findByRole('button', { name: 'Crear Cuenta' });
    act(() => backend.set('beto@example.com'));
    await goOn();
    expect(await screen.findByText('Hola beto@example.com')).toBeInTheDocument();
    expect(at(router)).toBe(RANCH_PATH);
    expect(refusedWrites.list()).toEqual([]);
  });

  it('a sign-up from an invitation link goes on to the invitation', async () => {
    await anasRecordsHeld();
    created = true;
    const backend = new FakeBackend();
    const router = openRoutes(backend, '/invitacion/tok-1');
    await userEvent.click(await screen.findByRole('link', { name: 'Crear cuenta' }));
    await screen.findByRole('button', { name: 'Crear Cuenta' });
    act(() => backend.set('beto@example.com'));
    await goOn();
    expect(await screen.findByRole('button', { name: 'Aceptar invitación' })).toBeInTheDocument();
    expect(at(router)).toBe('/invitacion/tok-1');
  });

  it('an invitation opened signed in asks there, and is still pending after going back', async () => {
    await anasRecordsHeld();
    const backend = new FakeBackend('beto@example.com');
    const router = openRoutes(backend, '/invitacion/tok-1');
    await question();
    expect(screen.queryByText('Aceptar invitación')).toBeNull();
    await waitFor(() => expect(sessionStorage.length).toBe(1));
    await goBack();
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(at(router)).toBe('/bienvenida');

    act(() => backend.set('beto@example.com'));
    await goOn();
    expect(await screen.findByRole('button', { name: 'Aceptar invitación' })).toBeInTheDocument();
    expect(at(router)).toBe('/invitacion/tok-1');
  });
});

describe('a token that cannot be renewed for want of signal', () => {
  it('leaves the write queued, to be sent when it can be', async () => {
    const backend = new FakeBackend('ana@example.com');
    openApp(backend);
    await screen.findByText('Hola ana@example.com');
    const getToken = backend.getToken;
    const noSignal = vi.fn(() => Promise.reject(new AuthError('auth/network-request-failed')));
    backend.getToken = noSignal;
    act(() => submit(10));
    await waitFor(() => expect(noSignal.mock.calls.length).toBeGreaterThan(1));
    expect(refusedWrites.list()).toEqual([]);
    expect(screen.getByRole('button', { name: '1 pendiente' })).toBeInTheDocument();
    backend.getToken = getToken;
    await waitFor(() => expect(sent).toHaveLength(1));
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
