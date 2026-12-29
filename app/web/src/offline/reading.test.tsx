import 'fake-indexeddb/auto';

import { onlineManager, QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
  type PersistedClient,
} from '@tanstack/react-query-persist-client';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, get } from 'idb-keyval';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveRanchId } from '../api/client';
import { ActiveRanchProvider } from '../app/ActiveRanchProvider';
import { RanchSwitcher } from '../app/RanchSwitcher';
import type { Permission } from '../app/useActiveRanch';
import { AnimalListPage } from '../features/animals/list/AnimalListPage';
import { HERD_LIMIT, herdQuery, localPage, type Herd } from '../features/animals/list/herd';
import type { Animal } from '../features/animals/list/api';
import { AnimalProfilePage } from '../features/animals/profile/AnimalProfilePage';
import { profileKeys, type AnimalDetail } from '../features/animals/profile/api';
import { detail, event } from '../features/animals/profile/testData';
import { AuthContext, type AuthApi } from '../features/auth/useAuth';
import { EventLauncherProvider } from '../features/events/EventLauncher';
import { GroupDetailPage } from '../features/groups/GroupDetailPage';
import { TaskDetailPage } from '../features/tasks/TaskDetailPage';
import { TasksHomePage } from '../features/tasks/TasksHomePage';
import { tasksOf } from '../features/tasks/taskList';
import { task } from '../features/tasks/testData';
import { SnackbarProvider } from '../ui/SnackbarProvider';
import { cacheRanch } from './cacheRanch';
import { OfflineRefresh } from './OfflineRefresh';
import { createQueryClient, indexedDbPersister, persistOptions } from './persist';
import { setQueueOwner } from './owner';
import { PROFILE_LIMIT, profilesToKeep, refreshOfflineData } from './refresh';
import { refreshTiming } from './refreshTiming';

const NORTE = '11111111-1111-4111-8111-111111111111';
const group = (id: string, name: string, fields: object = {}) => ({
  id,
  name,
  description: null,
  type: 'CUSTOM',
  preset: null,
  selection: 'MANUAL',
  auto_filter: null,
  kpi_indicator: null,
  animal_count: 1,
  kpi_value: null,
  ...fields,
});
const GROUPS = [
  group('g-general', 'General', { type: 'PRESET', preset: 'GENERAL' }),
  group(NORTE, 'Lote norte'),
];
const ALL: Permission[] = [
  'ANIMALS_VIEW',
  'ANIMALS_CREATE',
  'ANIMALS_EDIT',
  'ANIMALS_DELETE',
  'EVENTS_RECORD',
  'GROUPS_VIEW_EDIT',
];

/** The server's animals, by id; tests change them. */
let server: Map<string, AnimalDetail>;
let calls: string[];
/** Paths that answer this status. */
let refuse: Record<string, number>;
let network: boolean;

/** The list row of a detail: the same fields without the projection. */
const row = (animal: AnimalDetail): Animal => {
  const copy: Partial<AnimalDetail> = { ...animal };
  delete copy.projection;
  return copy as Animal;
};

const cow = (id: string, control_id: string, fields: Partial<AnimalDetail> = {}) =>
  detail({ id, control_id, ...fields });

function answer(url: URL): Response {
  const path = url.pathname;
  if (refuse[path])
    return Response.json({ detail: 'Service Unavailable' }, { status: refuse[path] });
  if (path === '/api/animals') {
    const herd: Herd = { animals: [...server.values()].map(row), complete: true };
    const query = Object.fromEntries(url.searchParams) as Record<string, string>;
    return Response.json(
      localPage(
        herd,
        GROUPS as never,
        {
          ...query,
          page: Number(query.page ?? 1),
          page_size: Number(query.page_size ?? 10),
        } as never,
      ),
    );
  }
  const one = /^\/api\/animals\/([^/]+)(\/events|\/services)?$/.exec(path);
  if (one) {
    const animal = server.get(one[1] ?? '');
    if (!animal) return Response.json({ detail: 'animal_not_found' }, { status: 404 });
    if (one[2] === '/services') return Response.json([]);
    if (one[2]) return Response.json([event('ILLNESS', { illness: 'MASTITIS' })]);
    return Response.json(animal);
  }
  if (path === '/api/groups') return Response.json(GROUPS);
  if (path === '/api/groups/heifers') return Response.json([]);
  if (path === '/api/tasks')
    return Response.json({
      items: url.searchParams.get('overdue')
        ? [task({ id: 't-old', title: 'Revisar cerca', due_date: '2026-12-18' })]
        : [task({ id: 't-1', title: 'Hacer inventario', notes: 'Solo antibióticos' })],
      next_cursor: null,
    });
  return Response.json({ detail: 'not_mocked' }, { status: 404 });
}

const ranch = (id: string, name: string) => ({
  id,
  name,
  address: null,
  latitude: null,
  longitude: null,
  role: 'DUENO' as const,
  permissions: ALL,
  is_owner: true,
  can_edit: true,
  is_demo: false,
});
const AUTH = {
  state: {
    status: 'signedIn',
    account: {
      user: { id: 'u-1', first_name: 'Ana', last_name: null, email: 'ana@example.com' },
      ranches: [ranch('r-1', 'Rancho Uno'), ranch('r-2', 'Rancho Dos')],
      ranch_creation: 'upsell',
      is_admin: false,
    },
    created: false,
  },
} as unknown as AuthApi;

const authWith = (ranches: ReturnType<typeof ranch>[]) =>
  ({
    state: { ...AUTH.state, account: { ...(AUTH.state as { account: object }).account, ranches } },
  }) as unknown as AuthApi;

const renderAt = (client: QueryClient, path: string, refresh = false) =>
  render(tree(client, path, refresh));

function tree(client: QueryClient, path: string, refresh = false, auth = AUTH) {
  return (
    <QueryClientProvider client={client}>
      <SnackbarProvider>
        <AuthContext.Provider value={auth}>
          <MemoryRouter initialEntries={[path]}>
            <ActiveRanchProvider>
              <EventLauncherProvider>
                <RanchSwitcher />
                {refresh && <OfflineRefresh />}
                <Routes>
                  <Route path="/" element={<TasksHomePage />} />
                  <Route path="/tareas/:id" element={<TaskDetailPage />} />
                  <Route path="/vacas" element={<AnimalListPage />} />
                  <Route path="/vacas/:id" element={<AnimalProfilePage />} />
                  <Route path="/grupos/:id" element={<GroupDetailPage />} />
                </Routes>
              </EventLauncherProvider>
            </ActiveRanchProvider>
          </MemoryRouter>
        </AuthContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>
  );
}

const refreshAll = (client: QueryClient, touched = new Set<string>()) => {
  setActiveRanchId('r-1');
  return refreshOfflineData(client, {
    ranchId: 'r-1',
    can: (permission) => ALL.includes(permission),
    signal: new AbortController().signal,
    touched,
  });
};

/** A phone that read the ranch with signal, lost it, and was started again. */
async function reopenedOffline(name: string) {
  const options = persistOptions(indexedDbPersister(createStore(name, 'offline')));
  const before = createQueryClient();
  expect(await refreshAll(before)).toBe(true);
  cacheRanch.set(before, 'r-1');
  await persistQueryClientSave({ ...options, queryClient: before });
  before.clear();
  network = false;
  onlineManager.setOnline(false);
  const after = createQueryClient();
  await persistQueryClientRestore({ ...options, queryClient: after });
  calls = [];
  return after;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 20, 14, 5));
  localStorage.clear();
  onlineManager.setOnline(true);
  setQueueOwner(null);
  network = true;
  refuse = {};
  calls = [];
  server = new Map(
    [
      cow('a-1', '00001', { group_id: NORTE, projection: { dim: 84 } as never }),
      cow('a-2', '00002', { name: 'Lola', repro_state: 'GESTANTE' }),
      cow('b-1', 'T-01', {
        kind: 'TORO',
        sex: 'MACHO',
        repro_state: null,
        bull_availability: 'EN_RANCHO',
      }),
    ].map((animal) => [animal.id, animal]),
  );
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (!network) throw new TypeError('Failed to fetch');
      calls.push(`${request.method} ${url.pathname}`);
      return answer(url);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
  setActiveRanchId(null);
  Object.assign(refreshTiming, { start: 2000, afterWrite: 5000, minGap: 5 * 60_000 });
});

describe('reopened without signal', () => {
  it('opens the profile of a cow nobody had opened, with her age said and server actions off', async () => {
    renderAt(await reopenedOffline('t-profile'), '/vacas/a-1');
    expect(await screen.findByRole('heading', { name: /00001/ })).toBeInTheDocument();
    expect(screen.getByText('Datos de las 14:05.')).toBeInTheDocument();
    expect(screen.getByText(/84/)).toBeInTheDocument();

    const remove = screen.getByRole('button', { name: 'Eliminar' });
    expect(remove).toBeDisabled();
    expect(remove).toHaveAccessibleDescription('Necesitas señal para hacer esto.');
    // Events go through the queue: her launcher still opens.
    await userEvent.click(screen.getByRole('button', { name: 'Registrar: Salud' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Enfermedad');
    expect(calls).toEqual([]);
  });

  it('lists, searches and filters the herd', async () => {
    renderAt(await reopenedOffline('t-list'), '/vacas');
    expect(await screen.findByRole('link', { name: '00001' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '00002' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Toros 1' })).toBeInTheDocument();
    expect(screen.getByText('Datos de las 14:05.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Dar de baja 00001/ })).toBeDisabled();

    await userEvent.type(screen.getByRole('searchbox'), 'lol');
    await waitFor(() => expect(screen.queryByRole('link', { name: '00001' })).toBeNull());
    expect(screen.getByRole('link', { name: '00002' })).toBeInTheDocument();
  });

  it('says a list the device cannot tell is not there, instead of an empty one', async () => {
    renderAt(await reopenedOffline('t-bajas'), '/vacas?filtro=bajas&valor=MUERTE');
    expect(await screen.findByText(/no está guardado en este teléfono/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it("opens a potrero with its members, and a cow outside the device's says so", async () => {
    const client = await reopenedOffline('t-group');
    const view = renderAt(client, `/grupos/${NORTE}`);
    expect(await screen.findByDisplayValue('Lote norte')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Lote norte' });
    expect(within(table).getByRole('link', { name: '00001' })).toBeInTheDocument();
    expect(within(table).queryByRole('link', { name: '00002' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Cambiar de potrero 00001/ })).toBeDisabled();
    view.unmount();

    renderAt(client, '/vacas/unknown');
    expect(await screen.findByText(/no está guardado en este teléfono/)).toBeInTheDocument();
  });

  it('shows the open tasks and their details, completing one only with signal', async () => {
    const client = await reopenedOffline('t-tasks');
    const view = renderAt(client, '/');
    expect(await screen.findByText('Hacer inventario')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Vencidas' }));
    expect(await screen.findByText('Revisar cerca')).toBeInTheDocument();
    expect(screen.queryByText('Hacer inventario')).toBeNull();
    view.unmount();

    renderAt(client, '/tareas/t-1');
    expect(await screen.findByText('Solo antibióticos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completada' })).toBeDisabled();
    act(() => onlineManager.setOnline(true));
    expect(screen.getByRole('button', { name: 'Completada' })).toBeEnabled();
    // What was read stays on screen while the server is asked again.
    expect(screen.getByText('Solo antibióticos')).toBeInTheDocument();
  });

  it('keeps the ranch it has: no switch, and never shows it as another ranch', async () => {
    const client = await reopenedOffline('t-ranch');
    const view = renderAt(client, '/vacas');
    await screen.findByRole('link', { name: '00001' });
    await userEvent.click(screen.getByRole('button', { name: /Rancho Uno/ }));
    expect(await screen.findByRole('menuitemradio', { name: 'Rancho Dos' })).toHaveAttribute(
      'data-disabled',
    );
    expect(screen.getByText('Para cambiar de rancho necesitas señal.')).toBeInTheDocument();
    view.unmount();

    // Sent to the other ranch without signal, it stays on the one it has.
    localStorage.setItem('smartbell.activeRanch.u-1', 'r-2');
    const offline = renderAt(client, '/vacas');
    expect(await screen.findByRole('link', { name: '00001' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rancho Uno/ })).toBeInTheDocument();
    offline.unmount();

    // With signal it goes there, and the first one's cows are dropped, not shown as its own.
    act(() => onlineManager.setOnline(true));
    server.clear();
    network = true;
    renderAt(client, '/vacas');
    expect(await screen.findByRole('button', { name: /Rancho Dos/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '00001' })).toBeNull();
    expect(client.getQueryData(herdQuery.queryKey)).toBeUndefined();
    expect(cacheRanch.of(client)).toBe('r-2');
  });
});

it("drops a ranch's screens when the account turns out to have lost it", async () => {
  const client = await reopenedOffline('t-lost');
  const view = renderAt(client, '/vacas');
  await screen.findByRole('link', { name: '00001' });
  client.getMutationCache().build(client, { mutationKey: ['recordEvent'] });
  view.rerender(tree(client, '/vacas', false, authWith([ranch('r-2', 'Rancho Dos')])));
  expect(await screen.findByRole('button', { name: /Rancho Dos/ })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '00001' })).toBeNull();
  expect(client.getQueryData(herdQuery.queryKey)).toBeUndefined();
  // Its unsent events still go out: they carry their own ranch.
  expect(client.getMutationCache().getAll()).toHaveLength(1);
});

it('shows the refusal, not the saved copy, of a task deleted meanwhile', async () => {
  const client = createQueryClient();
  await refreshAll(client);
  client.setQueryData(['tasks', 'one', 't-1'], task({ id: 't-1', notes: 'Solo antibióticos' }));
  // /api/tasks/t-1 answers 404.
  renderAt(client, '/tareas/t-1');
  await waitFor(() => expect(screen.queryByText('Solo antibióticos')).toBeNull());
  expect(screen.queryByRole('button', { name: 'Completada' })).toBeNull();
});

it('opens the newer of a task read before and its saved row', async () => {
  const saved = task({ id: 't-1', notes: 'Notas nuevas' });
  const open = async (openedAt: number, savedAt: number) => {
    const client = createQueryClient();
    onlineManager.setOnline(false);
    client.setQueryData(['tasks', 'one', 't-1'], task({ id: 't-1', notes: 'Notas viejas' }), {
      updatedAt: openedAt,
    });
    client.setQueryData(
      ['tasks', 'open'],
      { overdue: [], upcoming: [saved] },
      { updatedAt: savedAt },
    );
    return renderAt(client, '/tareas/t-1');
  };
  const now = Date.now();
  const view = await open(now - 60_000, now);
  expect(await screen.findByText('Notas nuevas')).toBeInTheDocument();
  view.unmount();
  await open(now, now - 60_000);
  expect(await screen.findByText('Notas viejas')).toBeInTheDocument();
});

it('lists every saved task when only the first page was read before losing the signal', async () => {
  const client = await reopenedOffline('t-pages');
  vi.setSystemTime(new Date(2026, 11, 20, 15));
  client.setQueryData(['tasks', 'list', { type: 'today' }, '2026-12-20'], {
    pages: [{ items: [], next_cursor: null, param: { phase: 'first', cursor: null } }],
    pageParams: [{ phase: 'first', cursor: null }],
  });
  renderAt(client, '/');
  expect(await screen.findByText('Hacer inventario')).toBeInTheDocument();
});

describe('the refresh', () => {
  it('reads again only the profiles that changed, were written to, or are from another day', async () => {
    const client = createQueryClient();
    await refreshAll(client);
    expect(calls).toContain('GET /api/animals/b-1/services');
    const profiles = () => calls.filter((c) => /animals\/[ab]-\d$/.test(c)).sort();
    expect(profiles()).toHaveLength(3);

    calls = [];
    await refreshAll(client);
    expect(profiles()).toEqual([]);

    server.set('a-2', cow('a-2', '00002', { is_sick: true }));
    const touched = new Set(['a-1']);
    await refreshAll(client, touched);
    expect(profiles()).toEqual(['GET /api/animals/a-1', 'GET /api/animals/a-2']);
    expect(touched.size).toBe(0);

    calls = [];
    vi.setSystemTime(new Date(2026, 11, 21, 6));
    await refreshAll(client);
    expect(profiles()).toHaveLength(3);
  });

  it("asks again for a bull's services that failed the first time", async () => {
    const client = createQueryClient();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    refuse['/api/animals/b-1/services'] = 400;
    await refreshAll(client);
    warn.mockRestore();
    expect(client.getQueryData(profileKeys.services('b-1'))).toBeUndefined();

    refuse = {};
    calls = [];
    await refreshAll(client);
    expect(calls).toContain('GET /api/animals/b-1/services');
    expect(client.getQueryData(profileKeys.services('b-1'))).toEqual([]);
  });

  it('stops when the ranch changes under it, reading nothing into the next one', async () => {
    const client = createQueryClient();
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (request: Request) => {
      const response = await real(request);
      if (new URL(request.url).pathname === '/api/groups') setActiveRanchId('r-2');
      return response;
    });
    expect(await refreshAll(client)).toBe(false);
    expect(calls.filter((call) => /animals\/[ab]-/.test(call))).toEqual([]);
  });

  it('keeps a herd of several pages whole, up to the limit', async () => {
    const herdOf = async (size: number) => {
      server = new Map(
        Array.from({ length: size }, (_, i) => [
          `a-${i}`,
          cow(`a-${i}`, String(i).padStart(5, '0')),
        ]),
      );
      const herd = await createQueryClient().fetchQuery(herdQuery);
      return { kept: new Set(herd.animals.map((a) => a.id)).size, complete: herd.complete };
    };
    expect(await herdOf(150)).toEqual({ kept: 150, complete: true });
    expect(await herdOf(HERD_LIMIT + 1)).toEqual({ kept: HERD_LIMIT, complete: false });
  });

  it('goes on past a refusal and stops when there is no answer', async () => {
    const client = createQueryClient();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    refuse['/api/groups/heifers'] = 403;
    expect(await refreshAll(client)).toBe(true);
    expect(client.getQueryData(profileKeys.animal('a-1'))).toBeDefined();
    warn.mockRestore();

    refuse['/api/groups'] = 503;
    expect(await refreshAll(client)).toBe(false);
    // What was read before is kept.
    expect(client.getQueryData(['groups'])).toEqual(GROUPS);
  });

  it('keeps at most PROFILE_LIMIT profiles: written to, in a task, then most recent', () => {
    const herd = Array.from({ length: PROFILE_LIMIT + 50 }, (_, i) =>
      row(cow(`a-${i}`, String(i), { last_calving_date: null, birth_date: '2020-01-01' })),
    );
    herd[249] = { ...(herd[249] as Animal), last_heat_date: '2026-12-01' };
    const tasks = { overdue: [], upcoming: [task({ animal_id: 'a-248' })] };
    const kept = profilesToKeep(herd, tasks, new Set(['a-247']));
    expect(kept).toHaveLength(PROFILE_LIMIT);
    expect(kept.slice(0, 3).map((a) => a.id)).toEqual(['a-247', 'a-248', 'a-249']);
  });

  it('runs when the app opens and when the signal returns', async () => {
    Object.assign(refreshTiming, { start: 5, afterWrite: 5 });
    const client = createQueryClient();
    renderAt(client, '/tareas/t-1', true);
    await waitFor(() => expect(client.getQueryData(profileKeys.events('a-2'))).toBeDefined());

    act(() => onlineManager.setOnline(false));
    server.set('a-2', cow('a-2', '00002', { is_sick: true }));
    act(() => onlineManager.setOnline(true));
    await waitFor(() =>
      expect(client.getQueryData<AnimalDetail>(profileKeys.animal('a-2'))?.is_sick).toBe(true),
    );
  });
});

describe('the store', () => {
  const at = (client: QueryClient): PersistedClient => ({
    timestamp: Date.now(),
    buster: 'v1',
    clientState: {
      mutations: [],
      queries: client
        .getQueryCache()
        .getAll()
        .map((q) => ({
          queryKey: q.queryKey,
          queryHash: q.queryHash,
          state: q.state,
          dehydratedAt: Date.now(),
        })),
    },
  });

  it('writes screens at most every so often, and at once when the app is hidden', async () => {
    const store = createStore('t-throttle', 'offline');
    const persister = indexedDbPersister(store);
    const client = createQueryClient();
    const stored = async () =>
      (await get<PersistedClient>('smartbell-query-cache', store))?.clientState.queries.length;
    client.setQueryData(['a'], 1);
    await persister.persistClient(at(client));
    client.setQueryData(['b'], 1);
    await persister.persistClient(at(client));
    expect(await stored()).toBe(1);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    vi.restoreAllMocks();
    await waitFor(async () => expect(await stored()).toBe(2));
  });

  it('stores a screen in its turn, and an emptied cache (a sign-out) at once', async () => {
    const store = createStore('t-turn', 'offline');
    const persister = indexedDbPersister(store);
    const client = createQueryClient();
    const stored = async () =>
      (await get<PersistedClient>('smartbell-query-cache', store))?.clientState.queries.length;
    await persister.persistClient(at(client));
    client.setQueryData(['a'], 1);
    await persister.persistClient(at(client));
    expect(await stored()).toBe(0);
    await waitFor(async () => expect(await stored()).toBe(1), { timeout: 3000 });
    client.clear();
    await persister.persistClient(at(client));
    expect(await stored()).toBe(0);
  });

  it('never lets a save that failed late overwrite a newer write', async () => {
    const store = createStore('t-late', 'offline');
    const persister = indexedDbPersister(store);
    const withWrites = (...ids: string[]) => {
      const client = createQueryClient();
      client.setQueryData(['a'], 1);
      const state = at(client);
      state.clientState.mutations = ids.map((id) => ({
        mutationKey: ['recordEvent'],
        state: { submittedAt: 1, variables: { id } },
      })) as unknown as PersistedClient['clientState']['mutations'];
      return state;
    };
    const first = withWrites('w-1');
    first.clientState.queries.forEach((q) => (q.state = { ...q.state, data: () => 1 }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await Promise.all([
      persister.persistClient(first),
      persister.persistClient(withWrites('w-1', 'w-2')),
    ]);
    log.mockRestore();
    const stored = await get<PersistedClient>('smartbell-query-cache', store);
    expect(stored?.clientState.mutations).toHaveLength(2);
  });

  it('stores a write made between two saves at once, and alone when the screens do not fit', async () => {
    const store = createStore('t-full', 'offline');
    const persister = indexedDbPersister(store);
    const client = createQueryClient();
    client.setQueryData(['a'], 1);
    await persister.persistClient(at(client));
    const queued = at(client);
    queued.clientState.mutations = [
      { mutationKey: ['recordEvent'], state: { submittedAt: 1, variables: { id: 'w-1' } } },
    ] as unknown as PersistedClient['clientState']['mutations'];
    // Too big to store: a function can't be cloned into IndexedDB either.
    queued.clientState.queries.forEach((q) => (q.state = { ...q.state, data: () => 1 }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await persister.persistClient(queued);
    log.mockRestore();
    const stored = await get<PersistedClient>('smartbell-query-cache', store);
    expect(stored?.clientState.mutations).toHaveLength(1);
    expect(stored?.clientState.queries).toEqual([]);
  });

  it('keeps a screen whose refresh got no answer, and drops one the server refused', async () => {
    const options = persistOptions(indexedDbPersister(createStore('t-failed', 'offline')));
    const client = createQueryClient();
    await refreshAll(client);
    network = false;
    await client.fetchQuery({ ...herdQuery, staleTime: 0, retry: false }).catch(() => {});
    network = true;
    refuse['/api/groups'] = 403;
    const { groupListQuery } = await import('../features/animals/list/api');
    await client.fetchQuery({ ...groupListQuery, staleTime: 0, retry: false }).catch(() => {});
    expect(client.getQueryState(herdQuery.queryKey)?.status).toBe('error');
    await persistQueryClientSave({ ...options, queryClient: client });

    const after = createQueryClient();
    await persistQueryClientRestore({ ...options, queryClient: after });
    expect(after.getQueryState(herdQuery.queryKey)).toMatchObject({
      status: 'success',
      error: null,
    });
    expect(after.getQueryData<Herd>(herdQuery.queryKey)?.animals).toHaveLength(3);
    expect(after.getQueryData(['groups'])).toBeUndefined();
  });
});

it('a server-only change made without signal fails at once instead of waiting to be sent', async () => {
  const client = createQueryClient();
  onlineManager.setOnline(false);
  const mutation = client.getMutationCache().build(client, {
    mutationFn: () => Promise.reject(new TypeError('Failed to fetch')),
  });
  await expect(mutation.execute(undefined)).rejects.toThrow('Failed to fetch');
});

describe('the saved herd answers as the API does', () => {
  const rows = [
    row(cow('1', '00003', { repro_state: 'SECA', last_calving_date: '2026-01-01' })),
    row(cow('2', '00001', { repro_state: 'RECIEN_PARIDA', last_calving_date: null })),
    row(cow('3', '00002', { repro_state: null, last_calving_date: '2026-05-01', group_id: NORTE })),
  ];
  const herd: Herd = { animals: rows, complete: true };
  const ids = (query: Parameters<typeof localPage>[2]) =>
    localPage(herd, GROUPS as never, query)?.items.map((a) => a.control_id);

  it('sorts with no value last both ways, pages, and counts them all', () => {
    expect(ids({})).toEqual(['00001', '00002', '00003']);
    expect(ids({ sort: 'repro_state' })).toEqual(['00001', '00003', '00002']);
    expect(ids({ sort: '-repro_state' })).toEqual(['00003', '00001', '00002']);
    expect(ids({ sort: '-last_calving_date' })).toEqual(['00002', '00003', '00001']);
    expect(localPage(herd, undefined, { page: 2, page_size: 2 })).toMatchObject({
      total: 3,
      items: [{ control_id: '00003' }],
    });
  });

  it('filters and counts the animals with no SINIIGA, except semen-only bulls', () => {
    const mixed: Herd = {
      animals: [
        row(cow('1', '00001', { siniiga: null })),
        row(cow('2', '00002', { siniiga: 'MX-00-14-1234-5678' })),
        row(cow('3', 'T-1', { kind: 'TORO', siniiga: null, bull_availability: 'SEMEN' })),
      ],
      complete: true,
    };
    expect(localPage(mixed, undefined, {})).toMatchObject({ total: 3, missing_siniiga_count: 1 });
    expect(localPage(mixed, undefined, { missing_siniiga: true })).toMatchObject({
      total: 1,
      items: [{ control_id: '00001' }],
    });
  });

  it("splits the herd into the dashboard's reproductive groups", () => {
    // A state that was never recorded counts as open, as on the dashboard.
    expect(ids({ repro_group: 'PRENADAS' })).toEqual(['00003']);
    expect(ids({ repro_group: 'ABIERTAS' })).toEqual(['00001', '00002']);
    const served: Herd = {
      animals: [row(cow('4', '4', { repro_state: 'SERVIDA' }))],
      complete: true,
    };
    for (const repro_group of ['PRENADAS', 'ABIERTAS'] as const)
      expect(localPage(served, undefined, { repro_group })?.total).toBe(0);
  });

  it('puts an animal with no group in General, and cannot tell bajas or an unknown preset', () => {
    expect(ids({ group: 'GENERAL' })).toEqual(['00001', '00003']);
    expect(ids({ group: NORTE })).toEqual(['00002']);
    expect(localPage(herd, undefined, { group: 'GENERAL' })).toBeNull();
    expect(localPage(herd, GROUPS as never, { removed_reason: 'MUERTE' })).toBeNull();
  });
});

it('moves tasks saved yesterday to past due', () => {
  const saved = {
    overdue: [task({ id: 'o', due_date: '2026-12-10' })],
    upcoming: [
      task({ id: 'y1', due_date: '2026-12-20' }),
      task({ id: 'y2', due_date: '2026-12-20' }),
      task({ id: 'n', due_date: '2026-12-21' }),
    ],
  };
  const ids = (view: Parameters<typeof tasksOf>[1]) =>
    tasksOf(saved, view, '2026-12-21').map((t) => t.id);
  expect(ids({ type: 'overdue' })).toEqual(['y1', 'y2', 'o']);
  expect(ids({ type: 'today' })).toEqual(['n']);
  expect(ids({ type: 'day', day: '2026-12-20' })).toEqual(['y1', 'y2']);
});
