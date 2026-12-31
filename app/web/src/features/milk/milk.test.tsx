import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchProvider } from '../../app/ActiveRanchProvider';
import type { Permission } from '../../app/useActiveRanch';
import { todayIso } from '../../ui/dates';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { AuthContext, type AuthApi } from '../auth/useAuth';
import { ReportsPage } from '../reports/ReportsPage';
import { CowProduction } from './CowProduction';
import { MilkPage } from './MilkPage';
import { TankLogPage } from './TankLogPage';

const tracked = vi.hoisted(() => vi.fn());
vi.mock('../../analytics/mixpanel', async (actual) => ({
  ...(await actual<object>()),
  track: tracked,
}));

const WRITER: Permission[] = ['REPORTS_VIEW', 'EVENTS_RECORD'];
const today = todayIso();

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}
let calls: Call[];
type Split = Record<'TANQUE' | 'BECERRAS' | 'ANTIBIOTICOS', string>;
let herdLogs: { date: string; total_liters: string; by_destination: Split; entered_by: null }[];
let cowLogs: { animal_id: string; date: string; destination: string; liters: string }[];
let failWrites: boolean;
let warnings: { animal_id: string; code: string }[];

function cow(id: string, fields: Record<string, unknown> = {}) {
  return {
    id,
    control_id: id.toUpperCase(),
    name: null,
    kind: 'VACA',
    sex: 'HEMBRA',
    status: 'ACTIVE',
    lactation_state: 'LACTANDO',
    milk_withdrawal_until: null,
    ...fields,
  };
}
let herd: ReturnType<typeof cow>[];
const baseHerd = [
  cow('v-001'),
  cow('v-002', { milk_withdrawal_until: '2999-01-01' }),
  cow('v-003', { lactation_state: 'SECA' }),
  cow('v-004'),
];

function summary(granularity: string) {
  return {
    granularity,
    start: today,
    end: today,
    lactating_cows: 3,
    latest: {
      date: today,
      total_liters: '48',
      liters_per_cow: '16',
      lactating_cows: 3,
      lactating_fallback: false,
      tank_liters: '42',
      tank_liters_per_cow: '14',
    },
    buckets: [
      {
        start: today,
        end: today,
        total_liters: '48',
        days_logged: 1,
        avg_daily_liters: '48',
        avg_liters_per_cow: '16',
        by_destination: {},
        avg_lactating_cows: '3',
        lactating_fallback_days: 0,
        herd_by_destination: { TANQUE: '42', BECERRAS: '4', ANTIBIOTICOS: '2' },
        avg_daily_by_destination: { TANQUE: '42', BECERRAS: '4', ANTIBIOTICOS: '2' },
      },
    ],
  };
}

function authFor(permissions: Permission[]): AuthApi {
  const noop = vi.fn(async () => {});
  return {
    state: {
      status: 'signedIn',
      account: {
        user: {
          id: 'u-1',
          first_name: 'Ana',
          last_name: null,
          email: 'ana@example.com',
          phone: null,
          photo_url: null,
          usage_recording: true,
        },
        ranches: [
          {
            id: 'ranch-1',
            name: 'Rancho San José',
            address: null,
            latitude: null,
            longitude: null,
            role: 'DUENO',
            permissions,
            is_owner: true,
            can_edit: true,
            is_demo: false,
          },
        ],
        ranch_creation: 'upsell',
        is_admin: false,
      },
      created: false,
    },
    signIn: noop,
    signUp: noop,
    signInWith: noop,
    resetPassword: noop,
    sendVerificationEmail: noop,
    refreshAccount: noop,
    setUser: noop,
    uid: () => null,
    canChangePassword: () => false,
    changePassword: noop,
    refreshIdentity: noop,
    signOut: noop,
    deleteOthersRecords: vi.fn(),
    retry: vi.fn(),
  };
}

function renderAt(
  path: string,
  permissions: Permission[] = WRITER,
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <AuthContext.Provider value={authFor(permissions)}>
          <MemoryRouter initialEntries={[path]}>
            <ActiveRanchProvider>
              <Routes>
                <Route path="/leche" element={<MilkPage />} />
                <Route path="/leche/registros" element={<TankLogPage />} />
                <Route path="/reportes" element={<ReportsPage />} />
                <Route
                  path="/vaca"
                  element={
                    <CowProduction
                      cow={{
                        id: 'v-001',
                        control_id: 'V-001',
                        last_calving_date: null,
                        milk_withdrawal_until: null,
                      }}
                      today={today}
                      writer={permissions.includes('EVENTS_RECORD')}
                    />
                  }
                />
              </Routes>
            </ActiveRanchProvider>
          </MemoryRouter>
        </AuthContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
}

/** The milk logs Mixpanel was told of: never the litres. */
const logsCounted = () =>
  tracked.mock.calls.filter(([event]) => event === 'Milk log saved').map(([, log]) => log);
const posts = (path: string) => calls.filter((c) => c.method === 'POST' && c.path === path);

beforeEach(() => {
  tracked.mockClear();
  calls = [];
  herdLogs = [
    {
      date: '2026-12-19',
      total_liters: '812.50',
      by_destination: { TANQUE: '800.00', BECERRAS: '12.50', ANTIBIOTICOS: '0.00' },
      entered_by: null,
    },
  ];
  cowLogs = [];
  failWrites = false;
  herd = baseHerd;
  warnings = [];
  localStorage.clear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const text = await request.text();
      const body = text ? JSON.parse(text) : null;
      calls.push({ method: request.method, path: url.pathname, query: url.searchParams, body });
      const key = `${request.method} ${url.pathname}`;
      if (failWrites && request.method !== 'GET') {
        return Response.json({ detail: 'boom' }, { status: 409 });
      }
      if (key === 'GET /api/milk/summary') {
        return Response.json(summary(url.searchParams.get('granularity') ?? 'DAY'));
      }
      if (key === 'GET /api/milk/herd-logs') return Response.json(herdLogs);
      if (key === 'POST /api/milk/herd-logs') {
        const split = body.by_destination as Split;
        const total = Object.values(split).reduce((sum, value) => sum + Number(value), 0);
        const log = {
          date: body.date ?? today,
          total_liters: String(total),
          by_destination: split,
          entered_by: null,
        };
        herdLogs = [log, ...herdLogs.filter((l) => l.date !== log.date)];
        return Response.json(log);
      }
      if (key.startsWith('DELETE /api/milk/herd-logs/')) {
        herdLogs = herdLogs.filter((l) => !url.pathname.endsWith(l.date));
        return new Response(null, { status: 204 });
      }
      if (key === 'GET /api/milk/cow-logs') return Response.json(cowLogs);
      const history = url.pathname.match(/^\/api\/milk\/cows\/([^/]+)\/logs$/);
      if (request.method === 'GET' && history) {
        const start = url.searchParams.get('start') ?? '';
        const end = url.searchParams.get('end') ?? '9999';
        return Response.json(
          cowLogs.filter((l) => l.animal_id === history[1] && l.date >= start && l.date <= end),
        );
      }
      if (request.method === 'DELETE' && url.pathname.startsWith('/api/milk/cow-logs/')) {
        const [, , , , id, date, destination] = url.pathname.split('/');
        cowLogs = cowLogs.filter(
          (l) => !(l.animal_id === id && l.date === date && l.destination === destination),
        );
        return new Response(null, { status: 204 });
      }
      if (key === 'POST /api/milk/cow-logs') {
        const logs = body.entries.map(
          (e: { animal_id: string; destination: string; liters: string }) => ({
            animal_id: e.animal_id,
            date: body.date ?? today,
            destination: e.destination,
            liters: e.liters,
          }),
        );
        const day = body.date ?? today;
        cowLogs = [
          ...cowLogs.filter(
            (l) =>
              l.date !== day ||
              !logs.some(
                (n: { animal_id: string; destination: string }) =>
                  n.animal_id === l.animal_id &&
                  (body.replace_day !== false || n.destination === l.destination),
              ),
          ),
          ...logs,
        ];
        return Response.json({ logs, warnings });
      }
      if (key === 'GET /api/animals') {
        const page = Number(url.searchParams.get('page') ?? 1);
        const size = Number(url.searchParams.get('page_size') ?? 10);
        return Response.json({
          items: herd.slice((page - 1) * size, page * size),
          total: herd.length,
        });
      }
      return Response.json({ detail: 'not_found' }, { status: 404 });
    }),
  );
});

describe('Registro global', () => {
  it('shows milk per cow and logs the herd in three totals with a client id', async () => {
    renderAt('/leche');
    expect(await screen.findByText('lt/día por vaca en tanque')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument(); // the tank, per cow
    expect(screen.getByText('16')).toBeInTheDocument(); // every destination, per cow
    // Today already has a log (the summary's latest day), and saving replaces it.
    expect(
      screen.getByText('Hoy ya registraste 48 lts; al registrar de nuevo se reemplaza el día.'),
    ).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Registrar mi producción de hoy' });
    expect(submit).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Tanque'), '1,440.5');
    expect(screen.getByLabelText('Tanque')).toHaveValue('1,440.5');
    await userEvent.type(screen.getByLabelText('Vaquillas'), '30');
    await userEvent.click(submit);

    await waitFor(() => expect(posts('/api/milk/herd-logs')).toHaveLength(1));
    const body = posts('/api/milk/herd-logs')[0]?.body as { by_destination: Split; id: string };
    expect(body.by_destination).toEqual({ TANQUE: '1440.5', BECERRAS: '30', ANTIBIOTICOS: '0' });
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      await screen.findByText(/Producción del hato registrada: 1,470.5 lts/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Tanque')).toHaveValue('');
    expect(tracked.mock.calls).toEqual([
      ['Viewed > Milk Logs', {}],
      ['Milk log saved', { log_type: 'herd', day: 'today', edited: true, offline: false }],
    ]);
  });

  it('goes back to Reportes from its back arrow', async () => {
    renderAt('/leche');
    await userEvent.click(await screen.findByRole('link', { name: 'Volver a reportes' }));
    expect(await screen.findByRole('heading', { name: 'Reportes' })).toBeInTheDocument();
  });

  it('draws a line per destination and opens the tank log from a link', async () => {
    renderAt('/leche');
    expect(
      await screen.findByRole('figure', { name: /Tanque 42, Vaquillas 4, Antibióticos 2/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver registros de leche en tanque' })).toHaveAttribute(
      'href',
      '/leche/registros',
    );
  });

  it('switches the chart between week, month and quarter', async () => {
    renderAt('/leche');
    await screen.findByText('Historial de producción');
    const granularities = () =>
      calls.filter((c) => c.path === '/api/milk/summary').map((c) => c.query.get('granularity'));
    await waitFor(() => expect(granularities()).toContain('DAY'));

    await userEvent.click(screen.getByRole('combobox', { name: 'Periodo' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Último mes' }));
    await waitFor(() => expect(granularities()).toContain('WEEK'));

    await userEvent.click(screen.getByRole('combobox', { name: 'Periodo' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Último trimestre' }));
    await waitFor(() => expect(granularities()).toContain('MONTH'));
  });

  it('queues the day with no signal, clears the form and sends it when the signal returns', async () => {
    renderAt('/leche');
    const field = await screen.findByLabelText('Tanque');
    await userEvent.type(field, '950');
    onlineManager.setOnline(false);
    try {
      await userEvent.click(screen.getByRole('button', { name: 'Registrar mi producción de hoy' }));
      expect(
        await screen.findByText('Guardado sin conexión; se enviará al recuperar la señal'),
      ).toBeInTheDocument();
      expect(field).toHaveValue('');
      expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    } finally {
      onlineManager.setOnline(true);
    }
    await waitFor(() =>
      expect(
        calls.filter((c) => c.path === '/api/milk/herd-logs' && c.method === 'POST'),
      ).toHaveLength(1),
    );
    // Once: when they saved it, not again when it was sent.
    expect(logsCounted()).toEqual([
      { log_type: 'herd', day: 'today', edited: true, offline: true },
    ]);
  });

  // A refusal: a 5xx or no signal is queued and retried instead (offline/README.md).
  it('keeps the typed litres and says so when the save is refused', async () => {
    failWrites = true;
    renderAt('/leche');
    const field = await screen.findByLabelText('Tanque');
    await userEvent.type(field, '950');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar mi producción de hoy' }));
    expect(
      await screen.findByText(/No se pudo registrar: el servidor no lo aceptó/),
    ).toBeInTheDocument();
    expect(field).toHaveValue('950');
    expect(logsCounted()).toEqual([]);
  });

  it('refuses litres past the API ceiling before sending them', async () => {
    renderAt('/leche');
    await userEvent.type(await screen.findByLabelText('Antibióticos'), '100000000');
    expect(screen.getByText(/Máximo 99,999,999 lts/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar mi producción de hoy' })).toBeDisabled();
  });

  it('refuses three totals that together pass the ceiling', async () => {
    renderAt('/leche');
    await userEvent.type(await screen.findByLabelText('Tanque'), '99999999');
    await userEvent.type(screen.getByLabelText('Vaquillas'), '1');
    expect(screen.getByRole('alert')).toHaveTextContent('Entre los tres, máximo 99,999,999 lts');
    expect(screen.getByRole('button', { name: 'Registrar mi producción de hoy' })).toBeDisabled();
  });

  it('shows the load error when the history cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ detail: 'boom' }, { status: 500 })),
    );
    renderAt('/leche');
    expect(
      (await screen.findAllByText('No se pudieron cargar los datos de leche.')).length,
    ).toBeGreaterThan(0);
  });

  it('shows one "Sin registro" row on a ranch with no log yet', async () => {
    vi.mocked(fetch).mockImplementation(async (request) => {
      const url = new URL((request as Request).url);
      if (url.pathname === '/api/milk/summary') {
        return Response.json({ ...summary('DAY'), latest: null, buckets: [] });
      }
      return Response.json([]);
    });
    renderAt('/leche');
    expect(await screen.findAllByText('Sin registro')).toHaveLength(1);
    expect(screen.queryByText('lt/día por vaca en tanque')).not.toBeInTheDocument();
  });

  it('hides the log form without EVENTS_RECORD', async () => {
    renderAt('/leche', ['REPORTS_VIEW']);
    expect(await screen.findByText('lt/día por vaca en tanque')).toBeInTheDocument();
    expect(screen.queryByLabelText('Tanque')).not.toBeInTheDocument();
  });
});

describe('Registros de leche en tanque', () => {
  it('lists each day by destination, and edits and deletes a log', async () => {
    renderAt('/leche/registros');
    const table = await screen.findByRole('table', { name: 'Registros de leche en tanque' });
    expect(await within(table).findByText('19/12/26')).toBeInTheDocument();
    expect(within(table).getByText('800')).toBeInTheDocument();
    expect(within(table).getByText('12.5')).toBeInTheDocument();

    await userEvent.click(within(table).getByRole('button', { name: /Editar/ }));
    const dialog = await screen.findByRole('dialog');
    const tank = within(dialog).getByLabelText('Tanque');
    expect(tank).toHaveValue('800');
    await userEvent.clear(tank);
    await userEvent.type(tank, '790');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(posts('/api/milk/herd-logs')).toHaveLength(1));
    // The fields left alone are sent as they were: the day is replaced as a whole.
    expect(posts('/api/milk/herd-logs')[0]?.body).toMatchObject({
      date: '2026-12-19',
      by_destination: { TANQUE: '790', BECERRAS: '12.5', ANTIBIOTICOS: '0' },
    });
    expect(await within(table).findByText('790')).toBeInTheDocument();
    expect(logsCounted()).toEqual([
      { log_type: 'herd', day: 'earlier', edited: true, offline: false },
    ]);

    await userEvent.click(within(table).getByRole('button', { name: /Eliminar/ }));
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === 'DELETE' && c.path === '/api/milk/herd-logs/2026-12-19'),
      ).toBe(true),
    );
    expect(await screen.findByText('No hay registros en este periodo.')).toBeInTheDocument();
  });

  it('adds a log for a day, today unless another is picked', async () => {
    renderAt('/leche/registros');
    await userEvent.click(await screen.findByRole('button', { name: 'Agregar registro de leche' }));
    const dialog = await screen.findByRole('dialog', { name: 'Agregar registro de leche' });
    await userEvent.type(within(dialog).getByLabelText('Tanque'), '700');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(posts('/api/milk/herd-logs')).toHaveLength(1));
    expect(posts('/api/milk/herd-logs')[0]?.body).toMatchObject({
      date: today,
      by_destination: { TANQUE: '700', BECERRAS: '0', ANTIBIOTICOS: '0' },
    });
    await waitFor(() =>
      expect(logsCounted()).toEqual([
        { log_type: 'herd', day: 'today', edited: false, offline: false },
      ]),
    );
  });

  it('shows the logs without add, edit or delete for a reader', async () => {
    renderAt('/leche/registros', ['REPORTS_VIEW']);
    const table = await screen.findByRole('table', { name: 'Registros de leche en tanque' });
    await within(table).findByText('19/12/26');
    expect(within(table).queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Agregar registro de leche' }),
    ).not.toBeInTheDocument();
  });
});

describe('Reportes', () => {
  it('says the summary failed rather than that no milk is logged', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ detail: 'boom' }, { status: 500 })),
    );
    renderAt('/reportes');
    expect(
      await screen.findByText('No se pudieron cargar los datos de leche.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Sin registro')).not.toBeInTheDocument();
  });

  it('shows the milk KPI, which opens the milk section', async () => {
    renderAt('/reportes');
    const kpi = await screen.findByRole('button', { name: /Producción de leche/ });
    expect(await within(kpi).findByText('16')).toBeInTheDocument();
    await userEvent.click(kpi);
    expect(await screen.findByText('Historial de producción')).toBeInTheDocument();
  });
});

describe("A cow's production (profile)", () => {
  it('logs her litres to a chosen destination, keeping her others of the day', async () => {
    cowLogs = [{ animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' }];
    renderAt('/vaca');
    const table = await screen.findByRole('table', { name: 'Registros de producción de la vaca' });
    expect(await within(table).findByText('20')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: 'Vaquillas' }));
    await userEvent.type(screen.getByLabelText('Litros'), '3');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar producción de la vaca' }));

    await waitFor(() => expect(posts('/api/milk/cow-logs')).toHaveLength(1));
    const body = posts('/api/milk/cow-logs')[0]?.body as {
      date: string;
      replace_day: boolean;
      entries: { animal_id: string; destination: string; liters: string; id: string }[];
    };
    expect(body.date).toBe(today);
    expect(body.replace_day).toBe(false);
    expect(body.entries.map((e) => [e.animal_id, e.destination, e.liters])).toEqual([
      ['v-001', 'BECERRAS', '3'],
    ]);
    expect(body.entries.every((e) => e.id)).toBe(true);
    expect(await within(table).findByText('3')).toBeInTheDocument();
    expect(within(table).getByText('20')).toBeInTheDocument();
    expect(logsCounted()).toEqual([
      { log_type: 'cow', day: 'today', edited: false, offline: false },
    ]);
  });

  it('corrects and deletes one of her logs', async () => {
    cowLogs = [
      { animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' },
      { animal_id: 'v-001', date: today, destination: 'ANTIBIOTICOS', liters: '4.00' },
    ];
    warnings = [{ animal_id: 'v-001', code: 'ANTIBIOTICS_OUTSIDE_WITHDRAWAL' }];
    renderAt('/vaca');
    const table = await screen.findByRole('table', { name: 'Registros de producción de la vaca' });
    await within(table).findByText('20');

    // The stub lists her logs as stored: Tanque, then Antibióticos.
    const edits = within(table).getAllByRole('button', { name: /Editar/ });
    await userEvent.click(edits[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText('Litros');
    await userEvent.clear(field);
    await userEvent.type(field, '22');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(posts('/api/milk/cow-logs')).toHaveLength(1));
    const body = posts('/api/milk/cow-logs')[0]?.body as {
      replace_day: boolean;
      entries: { destination: string; liters: string }[];
    };
    expect(body.replace_day).toBe(false);
    expect(body.entries.map((e) => [e.destination, e.liters])).toEqual([['TANQUE', '22']]);
    expect(
      await screen.findByText(/V-001 no está en retiro y su leche se registró como antibióticos/),
    ).toBeInTheDocument();

    await userEvent.click(within(table).getByRole('button', { name: /Eliminar.*Antibióticos/ }));
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === 'DELETE' && c.path === `/api/milk/cow-logs/v-001/${today}/ANTIBIOTICOS`,
        ),
      ).toBe(true),
    );
  });

  it('sends one destination without reading her day first', async () => {
    cowLogs = [{ animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' }];
    renderAt('/vaca');
    const table = await screen.findByRole('table', { name: 'Registros de producción de la vaca' });
    await within(table).findByText('20');
    await userEvent.click(screen.getByRole('radio', { name: 'Vaquillas' }));
    await userEvent.type(screen.getByLabelText('Litros'), '3');
    const before = calls.length;
    await userEvent.click(screen.getByRole('button', { name: 'Registrar producción de la vaca' }));
    await waitFor(() => expect(posts('/api/milk/cow-logs')).toHaveLength(1));
    expect(calls[before]).toMatchObject({ method: 'POST', path: '/api/milk/cow-logs' });
  });

  it('queues her litres and a correction with no signal, in order, but not a delete', async () => {
    cowLogs = [{ animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' }];
    renderAt('/vaca');
    const table = await screen.findByRole('table', { name: 'Registros de producción de la vaca' });
    await within(table).findByText('20');
    act(() => onlineManager.setOnline(false));
    try {
      expect(within(table).getByRole('button', { name: /Eliminar/ })).toBeDisabled();
      const liters = screen.getByLabelText('Litros');
      await userEvent.type(liters, '21');
      await userEvent.click(
        screen.getByRole('button', { name: 'Registrar producción de la vaca' }),
      );
      await waitFor(() => expect(liters).toHaveValue(''));

      await userEvent.click(within(table).getByRole('button', { name: /Editar/ }));
      const dialog = await screen.findByRole('dialog');
      const field = within(dialog).getByLabelText('Litros');
      await userEvent.clear(field);
      await userEvent.type(field, '22');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(posts('/api/milk/cow-logs')).toEqual([]);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    expect(await within(table).findByText('22')).toBeInTheDocument();
    expect(
      posts('/api/milk/cow-logs').map((c) => (c.body as { entries: { liters: string }[] }).entries),
    ).toMatchObject([[{ liters: '21' }], [{ liters: '22' }]]);
    const correction = { log_type: 'cow', day: 'today', edited: true, offline: true };
    expect(logsCounted()).toEqual([correction, correction]);
  });

  it('treats deleting a log already gone as deleted', async () => {
    cowLogs = [{ animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' }];
    renderAt('/vaca');
    const table = await screen.findByRole('table', { name: 'Registros de producción de la vaca' });
    await within(table).findByText('20');
    const stub = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (request) =>
      (request as Request).method === 'DELETE'
        ? Response.json({ detail: 'cow_log_not_found' }, { status: 404 })
        : stub
          ? stub(request)
          : Response.json({}, { status: 404 }),
    );
    await userEvent.click(within(table).getByRole('button', { name: /Eliminar/ }));
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Eliminar' }));
    expect(await screen.findByText(/Registro del .* eliminado/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('shows her curve and logs but no form for a reader', async () => {
    cowLogs = [{ animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' }];
    renderAt('/vaca', ['REPORTS_VIEW']);
    const table = await screen.findByRole('table', { name: 'Registros de producción de la vaca' });
    await within(table).findByText('20');
    expect(screen.getByRole('figure')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Registrar producción de la vaca' }),
    ).not.toBeInTheDocument();
    expect(within(table).queryByRole('button', { name: /Editar/ })).not.toBeInTheDocument();
  });
});

describe('Registro individual', () => {
  it('lists the cows in milk, saves only filled ones, and drops them from the list', async () => {
    renderAt('/leche?registro=individual');
    expect(await screen.findByText('Producción vaca: V-001')).toBeInTheDocument();
    expect(screen.getByText('Producción vaca: V-002')).toBeInTheDocument();
    expect(screen.getByText('Producción vaca: V-004')).toBeInTheDocument();
    expect(screen.queryByText('Producción vaca: V-003')).not.toBeInTheDocument(); // dry
    expect(screen.getByText('En retiro: la leche va a antibióticos')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Producción vaca: V-001'), '21');
    await userEvent.type(screen.getByLabelText('Producción vaca: V-002'), '9.5');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar producción' }));

    await waitFor(() => expect(posts('/api/milk/cow-logs')).toHaveLength(1));
    const body = posts('/api/milk/cow-logs')[0]?.body as {
      entries: { animal_id: string; destination: string; liters: string; id: string }[];
    };
    expect(
      body.entries.map(({ animal_id, destination, liters }) => ({
        animal_id,
        destination,
        liters,
      })),
    ).toEqual([
      { animal_id: 'v-001', destination: 'TANQUE', liters: '21' },
      { animal_id: 'v-002', destination: 'ANTIBIOTICOS', liters: '9.5' },
    ]);
    expect(body.entries.every((entry) => entry.id)).toBe(true);
    expect(await screen.findByText('Producción de 2 vacas registrada')).toBeInTheDocument();
    // One save, however many cows.
    expect(logsCounted()).toEqual([
      { log_type: 'cow', day: 'today', edited: false, offline: false },
    ]);

    await waitFor(() =>
      expect(screen.queryByText('Producción vaca: V-001')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Producción vaca: V-004')).toBeInTheDocument();
    const done = screen.getByRole('heading', { name: 'Registradas hoy' })
      .parentElement as HTMLElement;
    expect(within(done).getByText('V-001')).toBeInTheDocument();
    expect(within(done).getByText('Antibióticos')).toBeInTheDocument();
  });

  it('warns when a save breaks the withdrawal rule, and blocks litres past 999', async () => {
    warnings = [{ animal_id: 'v-001', code: 'WITHDRAWAL_TO_TANK' }];
    renderAt('/leche?registro=individual');
    const field = await screen.findByLabelText('Producción vaca: V-001');
    await userEvent.type(field, '1200');
    expect(screen.getByText('Máximo 999 lts')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actualizar producción' })).toBeDisabled();

    await userEvent.clear(field);
    await userEvent.type(field, '12');
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar producción' }));
    expect(
      await screen.findByText(
        'Revisa el retiro: la leche de V-001 fue al tanque estando en retiro',
      ),
    ).toBeInTheDocument();
  });

  it('reads every cow in milk past the first page of 100', async () => {
    herd = Array.from({ length: 150 }, (_, i) => cow(`v-${String(i + 1).padStart(3, '0')}`));
    renderAt('/leche?registro=individual');
    expect(await screen.findByText('Producción vaca: V-150')).toBeInTheDocument();
    const pages = calls.filter((c) => c.path === '/api/animals').map((c) => c.query.get('page'));
    expect(pages).toEqual(['1', '2']);
  });

  it('shows the cows but no inputs or edits without EVENTS_RECORD', async () => {
    cowLogs = [{ animal_id: 'v-004', date: today, destination: 'TANQUE', liters: '20.00' }];
    renderAt('/leche?registro=individual', ['REPORTS_VIEW']);
    expect(await screen.findByLabelText('Producción vaca: V-001')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Actualizar producción' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar V-004' })).not.toBeInTheDocument();
  });

  it('warns when a correction breaks the withdrawal rule', async () => {
    cowLogs = [{ animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' }];
    warnings = [{ animal_id: 'v-001', code: 'WITHDRAWAL_TO_TANK' }];
    renderAt('/leche?registro=individual');
    await userEvent.click(await screen.findByRole('button', { name: 'Editar V-001' }));
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText('Litros');
    await userEvent.clear(field);
    await userEvent.type(field, '18');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(
      await screen.findByText(
        'Revisa el retiro: la leche de V-001 fue al tanque estando en retiro',
      ),
    ).toBeInTheDocument();
  });

  it('keeps litres queued from her profile when she is also logged here with no signal', async () => {
    cowLogs = [
      { animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' },
      { animal_id: 'v-001', date: today, destination: 'BECERRAS', liters: '2.00' },
    ];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const edit = async (index: number, name: RegExp, liters: string) => {
      const buttons = await screen.findAllByRole('button', { name });
      await userEvent.click(buttons[index] as HTMLElement);
      const field = within(await screen.findByRole('dialog')).getByLabelText('Litros');
      await userEvent.clear(field);
      await userEvent.type(field, liters);
      await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    };
    // Both screens were read with signal.
    const cows = renderAt('/leche?registro=individual', WRITER, client);
    await screen.findAllByRole('button', { name: 'Editar V-001' });
    cows.unmount();
    const profile = renderAt('/vaca', WRITER, client);
    await screen.findAllByRole('button', { name: /^Editar/ });
    act(() => onlineManager.setOnline(false));
    try {
      await edit(0, /^Editar/, '22');
      profile.unmount();
      renderAt('/leche?registro=individual', WRITER, client);
      await edit(1, /^Editar V-001$/, '4');
      expect(posts('/api/milk/cow-logs')).toEqual([]);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    await waitFor(() => expect(posts('/api/milk/cow-logs')).toHaveLength(2));
    await waitFor(() =>
      expect(cowLogs.map((l) => [l.destination, l.liters]).sort()).toEqual([
        ['BECERRAS', '4'],
        ['TANQUE', '22'],
      ]),
    );
  });

  it('edits a cow logged today, keeping her other destinations', async () => {
    cowLogs = [
      { animal_id: 'v-001', date: today, destination: 'TANQUE', liters: '20.00' },
      { animal_id: 'v-001', date: today, destination: 'BECERRAS', liters: '2.00' },
    ];
    renderAt('/leche?registro=individual');
    const edits = await screen.findAllByRole('button', { name: 'Editar V-001' });
    await userEvent.click(edits[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText('Litros');
    await userEvent.clear(field);
    await userEvent.type(field, '18');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(posts('/api/milk/cow-logs')).toHaveLength(1));
    const body = posts('/api/milk/cow-logs')[0]?.body as {
      replace_day: boolean;
      entries: { destination: string; liters: string }[];
    };
    expect(body.replace_day).toBe(false);
    expect(body.entries.map((e) => [e.destination, e.liters])).toEqual([['TANQUE', '18']]);
    await waitFor(() =>
      expect(cowLogs.map((l) => [l.destination, l.liters])).toEqual([
        ['BECERRAS', '2.00'],
        ['TANQUE', '18'],
      ]),
    );
    expect(logsCounted()).toEqual([
      { log_type: 'cow', day: 'today', edited: true, offline: false },
    ]);
  });
});
