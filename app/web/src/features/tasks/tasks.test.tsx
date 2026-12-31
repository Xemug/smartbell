import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readOpenedFrom } from '../../analytics/events';
import { ActiveRanchContext, type ActiveRanchApi, type Permission } from '../../app/useActiveRanch';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { EventLauncherContext } from '../events/launcherContext';
import type { Task } from './api';
import { NewTaskPage } from './NewTaskPage';
import { TaskDetailPage } from './TaskDetailPage';
import { TasksHomePage } from './TasksHomePage';
import { task } from './testData';

const tracked = vi.hoisted(() => vi.fn());
vi.mock('../../analytics/mixpanel', async (actual) => ({
  ...(await actual<object>()),
  track: tracked,
}));

const TODAY = new Date(2026, 11, 20, 9);
const ALL: Permission[] = ['ANIMALS_VIEW', 'ANIMALS_CREATE', 'EVENTS_RECORD', 'USERS_VIEW'];

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}
let calls: Call[];
let routes: Record<string, (call: Call) => Response>;
let openEvent: ReturnType<typeof vi.fn>;

function Where() {
  const location = useLocation();
  return (
    <output data-testid="where" data-from={readOpenedFrom(location.state)}>
      {location.pathname + location.search}
    </output>
  );
}

function renderAt(path: string, permissions: Permission[] = ALL) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ranch: ActiveRanchApi = {
    ranches: [{ id: 'r-1', name: 'Mi rancho' }],
    activeRanch: { id: 'r-1', name: 'Mi rancho' },
    setActiveRanch: vi.fn(),
    can: (permission) => permissions.includes(permission),
    unreadCount: 0,
    userName: 'Ana',
  };
  return render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <ActiveRanchContext.Provider value={ranch}>
          <EventLauncherContext.Provider value={{ openLauncher: vi.fn(), openEvent }}>
            <MemoryRouter initialEntries={[path]}>
              <Routes>
                <Route path="/tareas" element={<TasksHomePage />} />
                <Route path="/tareas/nueva" element={<NewTaskPage />} />
                <Route path="/tareas/:id" element={<TaskDetailPage />} />
                <Route path="*" element={null} />
              </Routes>
              <Where />
            </MemoryRouter>
          </EventLauncherContext.Provider>
        </ActiveRanchContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
}

const page = (items: Task[], next: string | null = null) =>
  Response.json({ items, next_cursor: next });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  window.sessionStorage.clear();
  tracked.mockClear();
  calls = [];
  openEvent = vi.fn(async () => true);
  routes = {
    'GET /api/ranch': () => Response.json({ animal_count: 2, target_cow_count: null }),
    'GET /api/ranch/members': () =>
      Response.json([{ user_id: 'u-2', first_name: 'Luis', last_name: 'Pérez' }]),
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const text = request.method === 'GET' ? '' : await request.text();
      const call = {
        method: request.method,
        path: url.pathname,
        query: url.searchParams,
        body: text ? JSON.parse(text) : null,
      };
      calls.push(call);
      const exact = routes[`${request.method} ${url.pathname}`];
      if (exact) return exact(call);
      return Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const listCalls = () => calls.filter((c) => c.method === 'GET' && c.path === '/api/tasks');

describe('the tasks home', () => {
  it('shows today first, grouped and in order, then loads later days', async () => {
    routes['GET /api/tasks'] = (call) =>
      call.query.get('to') === '2026-12-20'
        ? page([
            task({
              id: 'p',
              title: 'Contratar mi plan',
              source: 'PROMO',
              kind: 'BUY_PLAN',
              promo: true,
            }),
            task({ id: 'm', title: 'Hacer inventario de farmacia', assignee_user_id: 'u-2' }),
          ])
        : page([task({ id: 'l', title: 'Separar a seca vaca 3387', due_date: '2027-01-05' })]);
    const user = userEvent.setup();
    renderAt('/tareas');

    expect(await screen.findByText('Contratar mi plan')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tareas Diciembre 2026' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Domingo 20 de Diciembre de 2026' }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('task-row').map((row) => row.textContent)).toEqual([
      'Contratar mi plan',
      'Hacer inventario de farmacia',
    ]);
    // Promo: red border and no icon. Assigned: the user icon.
    expect(screen.getByText('Contratar mi plan').closest('li')).toHaveClass('border-error');
    expect(
      screen.getByRole('img', { name: 'Asignada a un usuario' }).closest('li'),
    ).toHaveTextContent('Hacer inventario de farmacia');
    expect(screen.queryByText('Separar a seca vaca 3387')).toBeNull();
    expect(listCalls()[0]?.query.get('from')).toBe('2026-12-20');
    expect(listCalls()[0]?.query.get('limit')).toBe('20');

    await user.click(screen.getByRole('button', { name: 'Ver más tareas' }));

    expect(await screen.findByText('Separar a seca vaca 3387')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tareas Enero 2027' })).toBeInTheDocument();
    const later = listCalls().at(-1);
    expect([later?.query.get('from'), later?.query.get('to')]).toEqual(['2026-12-21', null]);
  });

  it('lists past-due tasks and the tasks of a picked day', async () => {
    routes['GET /api/tasks'] = (call) =>
      call.query.get('overdue') === 'true'
        ? page([task({ id: 'o', title: 'Observar celo vaca 123', due_date: '2026-12-18' })])
        : page([]);
    const user = userEvent.setup();
    renderAt('/tareas');
    expect(await screen.findByText('No tienes tareas para hoy')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Vencidas' }));
    expect(await screen.findByText('Observar celo vaca 123')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/tareas?vista=vencidas');

    await user.click(screen.getByRole('button', { name: 'Elegir día' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /24/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Ver tareas' }));

    expect(await screen.findByText('No hay tareas para este día')).toBeInTheDocument();
    const day = listCalls().at(-1);
    expect([day?.query.get('from'), day?.query.get('to')]).toEqual(['2026-12-24', '2026-12-24']);
  });

  it('shows the progress banner, with no money, until the declared herd is registered', async () => {
    routes['GET /api/ranch'] = () => Response.json({ animal_count: 2, target_cow_count: 50 });
    routes['GET /api/tasks'] = () => page([]);
    const user = userEvent.setup();
    renderAt('/tareas');

    expect(await screen.findByText('Llevas 2 de 50 vacas')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('$');
    expect(screen.getByText('002')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByText('Llevas 2 de 50 vacas')).toBeNull();
  });

  it('opens the heat form from the automatic heat task, which then leaves the list', async () => {
    let open = true;
    const heat = task({
      id: 'h',
      title: 'Observar el celo de vaca 123',
      source: 'AUTOMATIC',
      kind: 'HEAT_OBSERVE',
      animal_id: 'a-1',
      alert_id: 'al-1',
    });
    routes['GET /api/tasks'] = () => page(open ? [heat] : []);
    routes['GET /api/tasks/h'] = () => Response.json({ ...heat, status: open ? 'OPEN' : 'DONE' });
    openEvent = vi.fn(async () => {
      open = false; // Recording the heat closes the task through its alert.
      return true;
    });
    const user = userEvent.setup();
    renderAt('/tareas');

    await user.click(await screen.findByRole('button', { name: /Observar el celo de vaca 123/ }));

    expect(openEvent).toHaveBeenCalledWith('a-1', 'HEAT', 'h');
    await waitFor(() => expect(screen.queryByText('Observar el celo de vaca 123')).toBeNull());
    expect(calls.some((c) => c.path === '/api/tasks/h/complete')).toBe(false);
  });

  it('completes the tutorial task from its checkbox', async () => {
    let done = false;
    const tutorial = task({
      id: 'tu',
      title: 'Da click para terminar tu primera tarea',
      source: 'SYSTEM',
      kind: 'ONBOARDING_TUTORIAL',
    });
    routes['GET /api/tasks'] = () => page(done ? [] : [tutorial]);
    routes['POST /api/tasks/tu/complete'] = () => {
      done = true;
      return Response.json({ task: { ...tutorial, status: 'DONE' } });
    };
    const user = userEvent.setup();
    renderAt('/tareas');

    await user.click(await screen.findByRole('checkbox', { name: /Da click para terminar/ }));

    await waitFor(() =>
      expect(screen.queryByText('Da click para terminar tu primera tarea')).toBeNull(),
    );
  });
});

it('says that the plan task is what led to the membership', async () => {
  routes['GET /api/tasks'] = () =>
    page([task({ title: 'Contratar mi plan', source: 'PROMO', kind: 'BUY_PLAN', promo: true })]);
  const user = userEvent.setup();
  renderAt('/tareas');
  await user.click(await screen.findByText('Contratar mi plan'));
  await user.click(await screen.findByRole('link', { name: 'Ver planes' }));

  expect(screen.getByTestId('where')).toHaveTextContent('/membresia');
  expect(screen.getByTestId('where')).toHaveAttribute('data-from', 'tasks');
});

describe('a manual task', () => {
  it('is created from Nueva tarea', async () => {
    routes['GET /api/animals'] = () =>
      Response.json({
        items: [{ id: 'a-7', control_id: '3455' }],
        total: 1,
        page: 1,
        page_size: 20,
      });
    routes['POST /api/tasks'] = (call) =>
      Response.json(task(call.body as Partial<Task>), { status: 201 });
    routes['GET /api/tasks'] = () => page([]);
    const user = userEvent.setup();
    renderAt('/tareas/nueva');

    await user.click(await screen.findByRole('button', { name: 'Guardar tarea' }));
    expect(await screen.findByText('Este campo es obligatorio')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.type(
      screen.getByRole('textbox', { name: /Nombre de la tarea/ }),
      'Hacer inventario',
    );
    await user.click(screen.getByRole('button', { name: /Animal relacionado a la tarea/ }));
    await user.click(await screen.findByRole('button', { name: '3455' }));
    await user.type(screen.getByRole('textbox', { name: /Notas/ }), 'Comprar jeringas');
    await user.click(screen.getByRole('button', { name: 'Guardar tarea' }));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/tareas$/));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      title: 'Hacer inventario',
      due_date: '2026-12-20',
      frequency: 'ONCE',
      category: 'OTRA',
      animal_id: 'a-7',
      assignee_user_id: null,
      notes: 'Comprar jeringas',
    });
    expect(tracked.mock.calls).toEqual([
      ['Action > Task creation end', { category: 'OTRA', frequency: 'ONCE' }],
      ['Viewed > Task list', {}],
    ]);
  });

  it('is completed from its detail', async () => {
    routes['GET /api/tasks/m'] = () =>
      Response.json(task({ id: 'm', notes: 'Revisar caducidades', assignee_user_id: 'u-2' }));
    routes['POST /api/tasks/m/complete'] = () => Response.json({ task: task({ status: 'DONE' }) });
    routes['GET /api/tasks'] = () => page([]);
    const user = userEvent.setup();
    renderAt('/tareas/m');

    expect(
      await screen.findByRole('heading', { name: 'Hacer inventario de farmacia' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Revisar caducidades')).toBeInTheDocument();
    expect(await screen.findByText('Luis Pérez')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Completada' }));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/tareas$/));
    expect(calls.find((c) => c.path === '/api/tasks/m/complete')?.body).toEqual({ negated: false });
  });

  it('is deleted from its detail, after confirming', async () => {
    routes['GET /api/tasks/m'] = () => Response.json(task({ id: 'm' }));
    routes['DELETE /api/tasks/m'] = () => Response.json(task({ status: 'DELETED' }));
    routes['GET /api/tasks'] = () => page([]);
    const user = userEvent.setup();
    renderAt('/tareas/m');

    await user.click(await screen.findByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar' }));

    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/tareas$/));
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/tasks/m')).toBe(true);
  });

  it('offers no Eliminar on an automatic task', async () => {
    routes['GET /api/tasks/d'] = () =>
      Response.json(
        task({
          id: 'd',
          title: 'Separar a seca vaca 3387',
          source: 'AUTOMATIC',
          kind: 'DRY_OFF',
          alert_id: 'al',
        }),
      );
    renderAt('/tareas/d');

    expect(await screen.findByRole('button', { name: 'Completada' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Eliminar' })).toBeNull();
  });
});

describe('the edges', () => {
  const heat = task({
    id: 'h',
    title: 'Observar el celo de vaca 123',
    source: 'AUTOMATIC',
    kind: 'HEAT_OBSERVE',
    animal_id: 'a-1',
    alert_id: 'al-1',
  });

  it('closes an automatic task by hand when the event left it open', async () => {
    let open = true;
    routes['GET /api/tasks'] = () => page(open ? [heat] : []);
    routes['GET /api/tasks/h'] = () => Response.json(heat);
    routes['POST /api/tasks/h/complete'] = () => {
      open = false;
      return Response.json({ task: { ...heat, status: 'DONE' } });
    };
    const user = userEvent.setup();
    renderAt('/tareas');

    await user.click(await screen.findByRole('button', { name: /Observar el celo de vaca 123/ }));

    await waitFor(() => expect(screen.queryByText('Observar el celo de vaca 123')).toBeNull());
    expect(calls.filter((c) => c.path === '/api/tasks/h/complete')).toHaveLength(1);
  });

  it('says so when the event is in but the task could not be closed', async () => {
    routes['GET /api/tasks'] = () => page([heat]);
    routes['GET /api/tasks/h'] = () => Response.json(heat);
    routes['POST /api/tasks/h/complete'] = () => Response.json({ detail: 'boom' }, { status: 500 });
    const user = userEvent.setup();
    renderAt('/tareas');

    await user.click(await screen.findByRole('button', { name: /Observar el celo de vaca 123/ }));

    expect(
      await screen.findByText(/El evento se guardó, pero la tarea sigue abierta/),
    ).toBeInTheDocument();
  });

  it('leaves the task to the server when the event was queued offline', async () => {
    routes['GET /api/tasks'] = () => page([heat]);
    openEvent = vi.fn(async () => 'queued' as const);
    const user = userEvent.setup();
    renderAt('/tareas');

    await user.click(await screen.findByRole('button', { name: /Observar el celo de vaca 123/ }));

    await waitFor(() => expect(openEvent).toHaveBeenCalled());
    // No fetch or completion that would fail offline; the queue's snackbar has spoken.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls.some((c) => c.path.startsWith('/api/tasks/h'))).toBe(false);
    expect(screen.queryByText(/El evento se guardó, pero la tarea sigue abierta/)).toBeNull();
  });

  it('leaves the task alone when the user backs out of the form', async () => {
    routes['GET /api/tasks'] = () => page([heat]);
    openEvent = vi.fn(async () => false);
    const user = userEvent.setup();
    renderAt('/tareas');

    await user.click(await screen.findByRole('button', { name: /Observar el celo de vaca 123/ }));

    expect(openEvent).toHaveBeenCalled();
    expect(calls.some((c) => c.path.startsWith('/api/tasks/h'))).toBe(false);
    expect(screen.getByText('Observar el celo de vaca 123')).toBeInTheDocument();
  });

  it('offers Nuevo animal to a member who can register animals but not delete them', async () => {
    const user = userEvent.setup();
    renderAt('/tareas', ['ANIMALS_CREATE', 'ANIMALS_VIEW', 'ANIMALS_EDIT', 'EVENTS_RECORD']);

    await user.click(await screen.findByRole('button', { name: 'Nuevo animal' }));

    expect(screen.getByTestId('where')).toHaveTextContent('/vacas/nueva');
  });

  it('opens the detail, without Completada, for a member who cannot record events', async () => {
    routes['GET /api/tasks'] = () => page([heat]);
    routes['GET /api/tasks/h'] = () => Response.json(heat);
    const user = userEvent.setup();
    renderAt('/tareas', ['ANIMALS_VIEW']);

    await user.click(await screen.findByRole('button', { name: /Observar el celo de vaca 123/ }));

    expect(openEvent).not.toHaveBeenCalled();
    expect(
      await screen.findByRole('heading', { name: 'Observar el celo de vaca 123' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Completada' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Nuevo animal' })).toBeNull();
  });

  it('keeps the form when saving fails, and does not save a blank name', async () => {
    routes['POST /api/tasks'] = () => Response.json({ detail: 'boom' }, { status: 500 });
    const user = userEvent.setup();
    renderAt('/tareas/nueva');

    await user.type(await screen.findByRole('textbox', { name: /Nombre de la tarea/ }), '   ');
    await user.click(screen.getByRole('button', { name: 'Guardar tarea' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.type(
      screen.getByRole('textbox', { name: /Nombre de la tarea/ }),
      'Llamar al veterinario',
    );
    await user.click(screen.getByRole('button', { name: 'Guardar tarea' }));

    expect(await screen.findByText('No se pudo guardar la tarea')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/tareas/nueva');
  });

  it('tells a missing task from one that failed to load', async () => {
    routes['GET /api/tasks/gone'] = () =>
      Response.json({ detail: 'task_not_found' }, { status: 404 });
    routes['GET /api/tasks/flaky'] = () => Response.json({ detail: 'boom' }, { status: 500 });
    const first = renderAt('/tareas/gone');
    expect(await screen.findByText('Esta tarea ya no existe')).toBeInTheDocument();
    first.unmount();

    renderAt('/tareas/flaky');
    expect(await screen.findByText('No se pudo cargar la tarea')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
  });
});

describe('the missing-SINIIGA task', () => {
  const open = (body: unknown) => {
    routes['GET /api/tasks/t-s'] = () =>
      Response.json(
        task({
          id: 't-s',
          source: 'SYSTEM',
          kind: 'MISSING_SINIIGA',
          title: 'Agregar el SINIIGA de 102 animales',
        }),
      );
    routes['GET /api/animals'] = () => Response.json(body);
    renderAt('/tareas/t-s');
  };

  it('lists the animals of every kind, each opening its profile', async () => {
    open({
      items: [
        { id: 'a-1', control_id: '0100', kind: 'VACA' },
        { id: 'a-2', control_id: '0101', kind: 'NOVILLO' },
      ],
      total: 102,
      missing_siniiga_count: 102,
      page: 1,
      page_size: 100,
    });

    expect(await screen.findByRole('link', { name: '0100 Vaca' })).toHaveAttribute(
      'href',
      '/vacas/a-1',
    );
    expect(screen.getByRole('link', { name: '0101 Novillo' })).toHaveAttribute(
      'href',
      '/vacas/a-2',
    );
    expect(screen.getByText('y 100 más')).toBeInTheDocument();
    const query = calls.find((c) => c.path === '/api/animals')?.query;
    expect(query?.get('missing_siniiga')).toBe('true');
    expect(query?.has('kind')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Completada' })).not.toBeInTheDocument();
  });

  it('says so once every animal has its number', async () => {
    open({ items: [], total: 0, missing_siniiga_count: 0, page: 1, page_size: 100 });
    expect(await screen.findByText('Todos tus animales ya tienen SINIIGA')).toBeInTheDocument();
  });
});

it('shows the buyer how a SINIIGA request went, with the way to Support', async () => {
  const notes = 'No se pudo liberar el número MX-00-14-1234-5678. Escríbenos a Soporte.';
  routes['GET /api/tasks/t-u'] = () =>
    Response.json(task({ id: 't-u', source: 'SYSTEM', kind: 'SINIIGA_TRANSFER_UPDATE', notes }));
  renderAt('/tareas/t-u');
  expect(await screen.findByText(notes)).toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: 'Escribir a Soporte por WhatsApp' }).getAttribute('href'),
  ).toMatch(/^https:\/\/wa\.me\//);
  expect(screen.getByRole('button', { name: 'Completada' })).toBeInTheDocument();
});
