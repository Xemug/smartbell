import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appRoutes } from '../../../app/appRoutes';
import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import { todayIso } from '../../../ui/dates';
import { AuthProvider } from '../../auth/AuthProvider';
import type { AuthBackend } from '../../auth/backend';
import { task } from '../../tasks/testData';

const tracked = vi.hoisted(() => vi.fn());
vi.mock('../../../analytics/mixpanel', async (actual) => ({
  ...(await actual<object>()),
  track: tracked,
}));

vi.mock('../../config/ranch/RanchMap', () => ({ default: () => null }));
// The form itself is covered by its own tests: here, only that it was recorded.
vi.mock('../../events/EventWizard', () => ({
  EventWizard: ({
    animalId,
    kind,
    onClose,
  }: {
    animalId: string;
    kind: string;
    onClose: (recorded: boolean, queued: boolean) => void;
  }) => (
    <div role="dialog" aria-label={`${kind} ${animalId}`}>
      <button type="button" onClick={() => onClose(true, false)}>
        guardar evento
      </button>
      <button type="button" onClick={() => onClose(true, true)}>
        guardar sin señal
      </button>
      <button type="button" onClick={() => onClose(false, false)}>
        cerrar evento
      </button>
    </div>
  ),
}));

const backend = {
  onChange(listener: (signedIn: boolean) => void) {
    queueMicrotask(() => listener(true));
    return () => {};
  },
  getToken: async () => 'token',
  uid: () => 'uid-1',
  hasPassword: () => true,
} as unknown as AuthBackend;

const PERMISSIONS = ['ANIMALS_VIEW', 'ANIMALS_CREATE', 'EVENTS_RECORD'];

function ranch(id: string, name: string, is_demo = false) {
  return {
    id,
    name,
    address: null,
    latitude: null,
    longitude: null,
    role: 'DUENO',
    permissions: PERMISSIONS,
    is_owner: true,
    can_edit: true,
    is_demo,
  };
}

const OWN = ranch('own', 'La Esperanza');
let demoId: string; // New per test: the tour is remembered by ranch.
let nth = 0;
let ranches: ReturnType<typeof ranch>[];
let others: ReturnType<typeof ranch>[]; // Real ranches besides OWN.
let failing: string[];
let calls: { method: string; path: string; ranch: string | null }[];
let heatOpen: boolean;
let step: string;

const board = {
  counts: { VACA: 20, VAQUILLA: 8, TORO: 3 },
  heat: { first: [], later: [] },
  sick: 0,
  pregnancies: [],
  distribution: { total: 20, pregnant: 4, served: 6, open: 10 },
};
const heat = () =>
  task({
    id: 'heat',
    source: 'AUTOMATIC',
    kind: 'HEAT_OBSERVE',
    title: 'Observar el celo de vaca 00023',
    animal_id: 'a-23',
    due_date: todayIso(),
    status: heatOpen ? 'OPEN' : 'DONE',
  });

async function answer(request: Request): Promise<Response> {
  const { pathname: path } = new URL(request.url);
  const { method } = request;
  const header = request.headers.get('X-Ranch-Id');
  calls.push({ method, path, ranch: header });
  if (failing.includes(`${method} ${path}`)) {
    return Response.json({ detail: 'boom' }, { status: 500 });
  }
  const account = {
    user: { id: 'u1', first_name: 'Ana', last_name: null, email: null, phone: null },
    ranches,
    ranch_creation: 'upsell',
    is_admin: false,
  };
  if (path === '/api/auth/session') return Response.json({ ...account, created: false });
  if (path === '/api/auth/me') return Response.json(account);
  if (path === '/api/ranches/demo') {
    if (method === 'DELETE') {
      ranches = [OWN];
      return new Response(null, { status: 204 });
    }
    const demo = ranch(demoId, 'Rancho de ejemplo', true);
    ranches = [OWN, ...others, demo];
    return Response.json(demo, { status: 201 });
  }
  if (path === '/api/onboarding/status') {
    const inDemo = header === demoId;
    return Response.json({
      step: inDemo ? 'DONE' : step,
      registered_cows: 0,
      declared_cows: null,
    });
  }
  if (path === '/api/ranch') {
    const active = ranches.find((each) => each.id === header) ?? OWN;
    return Response.json({ ...active, animal_count: 0, has_siniiga_numbers: false });
  }
  if (path === '/api/dashboard') return Response.json(board);
  if (path === '/api/tasks/heat') return Response.json(heat());
  if (path === '/api/tasks') {
    return Response.json({ items: heatOpen ? [heat()] : [], next_cursor: null });
  }
  if (path === '/api/groups') return Response.json([]);
  if (path === '/api/animals' && method === 'POST') {
    step = 'OFFER';
    return Response.json({ id: 'a-1', control_id: '1', kind: 'VACA' }, { status: 201 });
  }
  return Response.json({}, { status: 404 });
}

function renderAt(path: string, { desktop = false } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SnackbarProvider>
        <AuthProvider backend={backend}>
          <RouterProvider router={router} />
        </AuthProvider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return router;
}

const click = async (role: string, name: string | RegExp) =>
  userEvent.click(await screen.findByRole(role, { name }));
const sent = (method: string, path: string) =>
  calls.filter((call) => call.method === method && call.path === path);
const counted = (event: string) => tracked.mock.calls.filter(([each]) => each === event);
const banner = () => screen.findByRole('complementary', { name: 'Rancho de ejemplo' });
const card = () => screen.findByRole('region', { name: 'Recorrido del rancho de ejemplo' });
const switcher = (name: string) => screen.findByRole('button', { name: new RegExp(name) });

/** An account that already has the demo ranch, and has it open. */
function inDemo() {
  ranches = [OWN, ranch(demoId, 'Rancho de ejemplo', true)];
  localStorage.setItem('smartbell.activeRanch.u1', demoId);
}

beforeEach(() => {
  nth += 1;
  demoId = `demo-${nth}`;
  ranches = [OWN];
  others = [];
  failing = [];
  calls = [];
  heatOpen = true;
  step = 'FIRST_COW';
  localStorage.clear();
  tracked.mockClear();
  vi.stubGlobal('fetch', vi.fn(answer));
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => vi.unstubAllGlobals());

describe('opening the demo ranch', () => {
  it('is offered to whoever skips the first cow, and opens with its tour', async () => {
    const router = renderAt('/primera-vaca');
    await click('button', 'Omitir por ahora');
    await click('button', 'Ver un rancho de ejemplo');

    expect(await banner()).toHaveTextContent('Estás viendo un rancho de ejemplo');
    expect(router.state.location.pathname).toBe('/');
    expect(await card()).toHaveTextContent('Los celos de hoy');
    expect(tracked.mock.calls).toEqual([
      ['Create cow onboarding > start', {}],
      ['Create cow onboarding > skipped', { went_to: 'demo' }],
      ['Demo ranch opened', { from: 'onboarding' }],
    ]);
    // Beside their own ranch in the switcher.
    await userEvent.click(await switcher('Rancho de ejemplo'));
    expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual([
      'La Esperanza',
      'Rancho de ejemplo',
    ]);
  });

  it('says so when it could not be opened, and can be tried again', async () => {
    failing = ['POST /api/ranches/demo'];
    renderAt('/primera-vaca');
    await click('button', 'Omitir por ahora');
    expect(screen.getByRole('heading', { name: '¿Cómo quieres empezar?' })).toHaveFocus();
    await click('button', 'Ver un rancho de ejemplo');
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos abrir el rancho');
    expect(counted('Demo ranch opened')).toEqual([]);

    failing = [];
    await click('button', 'Ver un rancho de ejemplo');
    expect(await banner()).toBeInTheDocument();
  });

  it('opens from Configuración too', async () => {
    renderAt('/config/ranchos');
    await click('button', 'Ver un rancho de ejemplo');

    expect(await banner()).toBeInTheDocument();
    expect(tracked.mock.calls).toEqual([['Demo ranch opened', { from: 'settings' }]]);
  });
});

describe('the banner', () => {
  it.each([
    ['a phone', false],
    ['the web', true],
  ])('is on every screen of the demo ranch and on none of the real one: %s', async (_, desktop) => {
    inDemo();
    const router = renderAt('/tareas', { desktop });
    for (const path of ['/', '/vacas', '/grupos', '/reportes', '/config/ranchos']) {
      expect(await banner()).toBeInTheDocument();
      await act(() => router.navigate(path));
    }
    await userEvent.click(within(await banner()).getByRole('button', { name: 'Ir a mi rancho' }));

    expect(await switcher('La Esperanza')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    expect(screen.queryByText(/Estás viendo un rancho de ejemplo/)).not.toBeInTheDocument();
  });

  it("goes back to the farmer's own ranch, not the first they belong to", async () => {
    const employer = { ...ranch('employer', 'Rancho del patrón'), is_owner: false };
    ranches = [employer, OWN, ranch(demoId, 'Rancho de ejemplo', true)];
    localStorage.setItem('smartbell.activeRanch.u1', demoId);
    renderAt('/');
    await userEvent.click(within(await banner()).getByRole('button', { name: 'Ir a mi rancho' }));

    expect(await switcher('La Esperanza')).toBeInTheDocument();
  });

  it('goes back to the ranch the demo was opened from', async () => {
    const second = ranch('second', 'El Mezquite');
    ranches = [OWN, second];
    others = [second];
    localStorage.setItem('smartbell.activeRanch.u1', 'second');
    renderAt('/config/ranchos');
    await click('button', 'Ver un rancho de ejemplo');
    await userEvent.click(within(await banner()).getByRole('button', { name: 'Ir a mi rancho' }));

    expect(await switcher('El Mezquite')).toBeInTheDocument();
  });

  it('deletes the demo ranch, after asking, and leaves its screens', async () => {
    inDemo();
    const router = renderAt('/vacas');
    await click('button', 'Opciones del rancho de ejemplo');
    await click('menuitem', 'Borrar rancho de ejemplo');
    const dialog = await screen.findByRole('alertdialog', {
      name: '¿Borrar el rancho de ejemplo?',
    });
    expect(sent('DELETE', '/api/ranches/demo')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Borrar' }));

    expect(await screen.findByText('El rancho de ejemplo se borró')).toBeInTheDocument();
    expect(await switcher('La Esperanza')).toBeInTheDocument();
    expect(sent('DELETE', '/api/ranches/demo')).toHaveLength(1);
    expect(sent('DELETE', '/api/ranch')).toHaveLength(0);
    expect(router.state.location.pathname).toBe('/');
  });

  it('keeps the demo ranch, and says so, when it could not be deleted', async () => {
    inDemo();
    failing = ['DELETE /api/ranches/demo'];
    renderAt('/');
    await click('button', 'Opciones del rancho de ejemplo');
    await click('menuitem', 'Borrar rancho de ejemplo');
    await click('button', 'Borrar');

    expect(await screen.findByText(/No pudimos borrar el rancho de ejemplo/)).toBeInTheDocument();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('Configuración in the demo ranch', () => {
  it('has no typed-name delete, and the only real ranch still cannot be deleted', async () => {
    inDemo();
    const router = renderAt('/config/ranchos');
    expect(await screen.findByRole('button', { name: 'Borrar rancho de ejemplo' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Eliminar rancho' })).not.toBeInTheDocument();
    expect(screen.getByText(/Ranchos en sistema/)).toHaveTextContent('001');

    await userEvent.click(within(await banner()).getByRole('button', { name: 'Ir a mi rancho' }));
    await act(() => router.navigate('/config/ranchos'));
    expect(await screen.findByRole('button', { name: 'Eliminar rancho' })).toBeDisabled();
  });
});

describe('the first real animal', () => {
  async function register() {
    await click('button', 'Continuar');
    await userEvent.type(await screen.findByLabelText(/Nombre o Número interno/), '1');
    await userEvent.type(screen.getByLabelText(/Fecha nacimiento/), '15/01/2020');
    await click('button', 'Registrar');
    await click('button', 'Ir a mi cuenta');
  }

  it.each([
    ['Borrar', 1],
    ['Conservar', 0],
  ])('asks whether the demo ranch can go: %s', async (choice, deletions) => {
    ranches = [OWN, ranch(demoId, 'Rancho de ejemplo', true)];
    const router = renderAt('/primera-vaca');
    await register();
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      '¿Borrar el rancho de ejemplo?',
    );
    await click('button', choice);

    await waitFor(() => expect(router.state.location.pathname).toBe('/oferta'));
    expect(sent('DELETE', '/api/ranches/demo')).toHaveLength(deletions);
  });

  it('asks too when Felicidades is closed with Escape', async () => {
    ranches = [OWN, ranch(demoId, 'Rancho de ejemplo', true)];
    renderAt('/primera-vaca');
    await click('button', 'Continuar');
    await userEvent.type(await screen.findByLabelText(/Nombre o Número interno/), '1');
    await userEvent.type(screen.getByLabelText(/Fecha nacimiento/), '15/01/2020');
    await click('button', 'Registrar');
    await screen.findByRole('button', { name: 'Ir a mi cuenta' });
    await userEvent.keyboard('{Escape}');

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      '¿Borrar el rancho de ejemplo?',
    );
  });

  it('asks nothing of someone without a demo ranch', async () => {
    const router = renderAt('/primera-vaca');
    await register();

    await waitFor(() => expect(router.state.location.pathname).toBe('/oferta'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('the tour', () => {
  const start = async (desktop = false) => {
    const router = renderAt('/primera-vaca', { desktop });
    await click('button', 'Omitir por ahora');
    await click('button', 'Ver un rancho de ejemplo');
    await card();
    return router;
  };
  const outlined = () =>
    document.querySelector(`[data-tour="${document.documentElement.dataset.tourStop}"]`);

  it('walks Inicio and Tareas, and ends recording a heat', async () => {
    const router = await start();
    expect(await card()).toHaveTextContent('1 de 4');
    expect(outlined()).toHaveAccessibleName('Vacas a observar celos');
    await click('button', 'Siguiente');
    expect(await card()).toHaveTextContent('Seguimiento preñez');
    expect(outlined()).toHaveAccessibleName('Seguimiento preñez');
    await click('button', 'Siguiente');
    expect(await card()).toHaveTextContent('Las tareas del día');
    expect(router.state.location.pathname).toBe('/tareas');
    await screen.findByText('Observar el celo de vaca 00023');
    await click('button', 'Siguiente');
    expect(outlined()).toHaveTextContent('Observar el celo de vaca 00023');

    await click('button', 'Registrar celo');
    expect(screen.getByRole('dialog', { name: 'HEAT a-23' })).toBeInTheDocument();
    heatOpen = false;
    await click('button', 'guardar evento');

    expect(await screen.findByText(/El evento quedó en el historial/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText('Observar el celo de vaca 00023')).not.toBeInTheDocument(),
    );
    await userEvent.click(within(await card()).getByRole('button', { name: 'Ir a mi rancho' }));
    expect(counted('Demo tour finished')).toHaveLength(1);
    expect(await switcher('La Esperanza')).toBeInTheDocument();
  });

  const toLastStop = async () => {
    for (let i = 0; i < 3; i += 1) await click('button', 'Siguiente');
  };

  it('ends too when the outlined task itself is tapped', async () => {
    await start();
    await toLastStop();
    await click('button', /Observar el celo de vaca 00023/);
    heatOpen = false;
    await click('button', 'guardar evento');

    expect(await screen.findByText(/El evento quedó en el historial/)).toBeInTheDocument();
    await click('button', 'Seguir practicando');
    expect(screen.queryByRole('region', { name: /Recorrido/ })).not.toBeInTheDocument();
  });

  it('claims nothing for a heat waiting for the signal', async () => {
    await start();
    await toLastStop();
    await click('button', 'Registrar celo');
    await click('button', 'guardar sin señal');

    expect(await card()).toHaveTextContent('El celo se enviará en cuanto vuelva la señal');
    expect(await card()).not.toHaveTextContent('historial');
  });

  it('has the donut on the web', async () => {
    await start(true);
    expect(await card()).toHaveTextContent('1 de 5');
    await click('button', 'Siguiente');
    await click('button', 'Siguiente');

    expect(await card()).toHaveTextContent('Distribución del hato');
    expect(outlined()).toHaveAccessibleName('Distribución del hato');
  });

  it('goes on after a reload where this device left it', async () => {
    inDemo();
    localStorage.setItem(`smartbell.tour.${demoId}`, 'running:pregnancies');
    renderAt('/');
    expect(await card()).toHaveTextContent('Seguimiento preñez');
    await click('button', 'Siguiente');

    expect(localStorage.getItem(`smartbell.tour.${demoId}`)).toBe('running:tasks');
  });

  it('goes on at the next stop on a phone when left at the donut', async () => {
    inDemo();
    localStorage.setItem(`smartbell.tour.${demoId}`, 'running:herd');
    renderAt('/tareas');

    expect(await card()).toHaveTextContent('Las tareas del día');
    expect(await card()).toHaveTextContent('3 de 4');
  });

  it('is not ended by a heat recorded before the last stop', async () => {
    await start();
    await click('button', 'Siguiente');
    await click('button', 'Siguiente');
    await click('button', /Observar el celo de vaca 00023/);
    await click('button', 'guardar evento');

    expect(await card()).toHaveTextContent('Las tareas del día');
    expect(counted('Demo tour finished')).toEqual([]);
  });

  it('is skipped, and goes on from the banner where it was left', async () => {
    const router = await start();
    await click('button', 'Siguiente');
    await click('button', 'Omitir');
    expect(screen.queryByRole('region', { name: /Recorrido/ })).not.toBeInTheDocument();
    expect(document.documentElement.dataset.tourStop).toBeUndefined();

    await act(() => router.navigate('/vacas'));
    await click('button', 'Opciones del rancho de ejemplo');
    await click('menuitem', 'Seguir el recorrido');
    expect(await card()).toHaveTextContent('Seguimiento preñez');
    expect(router.state.location.pathname).toBe('/');
  });

  it('waits while the farmer looks around, and stays on a form backed out of', async () => {
    const router = await start();
    await act(() => router.navigate('/vacas'));
    expect(await card()).toHaveTextContent('Tu recorrido está en pausa');
    await click('button', 'Volver al recorrido');
    expect(await card()).toHaveTextContent('Los celos de hoy');

    await click('button', 'Siguiente');
    await click('button', 'Siguiente');
    await click('button', 'Siguiente');
    await click('button', 'Registrar celo');
    await click('button', 'cerrar evento');
    expect(await card()).toHaveTextContent('Registra un celo');
  });

  it('ends without a heat to record in a herd opened days ago', async () => {
    heatOpen = false;
    await start();
    for (let i = 0; i < 3; i += 1) await click('button', 'Siguiente');
    await click('button', 'Terminar');
    expect(counted('Demo tour finished')).toHaveLength(1);

    expect(screen.queryByRole('region', { name: /Recorrido/ })).not.toBeInTheDocument();
    await click('button', 'Opciones del rancho de ejemplo');
    await click('menuitem', 'Ver el recorrido');
    expect(await card()).toHaveTextContent('1 de 4');
  });
});

it('opens and leaves the demo ranch only with signal', async () => {
  inDemo();
  const router = renderAt('/config/ranchos');
  expect(await screen.findByRole('button', { name: 'Borrar rancho de ejemplo' })).toBeEnabled();
  try {
    act(() => onlineManager.setOnline(false));
    expect(within(await banner()).getByRole('button', { name: 'Ir a mi rancho' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Borrar rancho de ejemplo' })).toBeDisabled();
    act(() => onlineManager.setOnline(true));
    await userEvent.click(within(await banner()).getByRole('button', { name: 'Ir a mi rancho' }));
    await act(() => router.navigate('/config/ranchos'));
    expect(await screen.findByRole('button', { name: 'Ver un rancho de ejemplo' })).toBeEnabled();
    act(() => onlineManager.setOnline(false));
    expect(screen.getByRole('button', { name: 'Ver un rancho de ejemplo' })).toBeDisabled();
  } finally {
    act(() => onlineManager.setOnline(true));
  }
});
