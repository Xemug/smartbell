import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchContext } from '../../app/useActiveRanch';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { animalKeys } from '../animals/list/api';
import { ReportsPage } from '../reports/ReportsPage';
import { dashboardKeys, type Dashboard } from './api';

const watch = (control: string) => ({
  id: `a-${control}`,
  control_id: control,
  group_id: null,
  window: { start: '2026-12-19', end: '2026-12-25' },
});
const pregnancy = (
  control: string,
  date: string | null,
  days: number | null,
  due_now = false,
): Dashboard['pregnancies'][number] => ({
  id: `a-${control}`,
  control_id: control,
  repro_state: 'GESTANTE',
  expected_calving_date: date,
  days_to_calving: days,
  calving_window: null,
  due_now,
});

const COWS: Dashboard = {
  date: '2026-12-22',
  category: 'VACA',
  counts: { VACA: 20, VAQUILLA: 8, TORO: 2 },
  heat: { first: [watch('0001'), watch('0002')], later: [watch('0003')] },
  sick: 3,
  pregnancies: [
    // Out of order: the list must sort them.
    pregnancy('0013', null, null),
    pregnancy('0012', '2027-02-10', 50),
    pregnancy('0010', '2026-12-20', -2),
    pregnancy('0011', '2026-12-23', 1, true),
  ],
  distribution: { total: 20, pregnant: 4, served: 6, open: 10 },
};
const HEIFERS: Dashboard = {
  ...COWS,
  category: 'VAQUILLA',
  heat: { first: [], later: [] },
  sick: 0,
  pregnancies: [],
  distribution: { total: 8, pregnant: 0, served: 0, open: 8 },
};

const averages = { dim: 187, days_open: 91 };
function report(category: string) {
  const measured = category === 'VACA';
  return {
    period: { start: '2026-12-01', end: '2026-12-22' },
    previous_period: { start: '2026-11-09', end: '2026-11-30' },
    category,
    category_counts: { VACA: 20, VAQUILLA: 8 },
    kpis: Object.entries(averages).map(([key, value]) => ({
      key,
      value: measured ? value : null,
      unit: 'DAYS',
      previous: null,
      animal_ids: [],
      distribution: measured
        ? [
            {
              label: '60-90',
              count: 1,
              animal_ids: ['a-0001'],
              measures: [{ animal_id: 'a-0001', value, on: null }],
            },
            { label: '90-120', count: 0, animal_ids: [], measures: [] },
          ]
        : [],
    })),
    animals: [
      {
        id: 'a-0001',
        control_id: '0001',
        breed: 'HOLSTEIN',
        repro_state: 'ABIERTA',
        lactation_state: 'LACTANDO',
        group_id: null,
        removed: false,
      },
    ],
  };
}

let board: (category: string) => Response | Promise<Response>;
let basic: (category: string) => Response;
let milk: () => Response;
let taps: unknown[];

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function renderBoard({ path = '/reportes', desktop = false } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  const ranch = { id: 'ranch-1', name: 'Rancho San José' };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SnackbarProvider>
        <ActiveRanchContext.Provider
          value={{
            ranches: [ranch],
            activeRanch: ranch,
            setActiveRanch: vi.fn(),
            can: () => true,
            unreadCount: 0,
            userName: 'Ana',
          }}
        >
          <MemoryRouter initialEntries={[path]}>
            <Where />
            <Routes>
              <Route path="/reportes" element={<ReportsPage />} />
              <Route path="*" element={null} />
            </Routes>
          </MemoryRouter>
        </ActiveRanchContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return client;
}

const general = () => screen.getByRole('region', { name: 'General' });
const at = () => screen.getByRole('status').textContent;
const rows = (dialog: HTMLElement) =>
  within(within(dialog).getByRole('table')).getAllByRole('row').slice(1);
const button = (name: RegExp) => within(general()).findByRole('button', { name });
/** A tile's count opens something once it is known. */
async function press(name: RegExp) {
  const target = await button(name);
  await waitFor(() => expect(target).toBeEnabled());
  await userEvent.click(target);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 22, 12));
  taps = [];
  basic = (category) => Response.json(report(category));
  milk = () => Response.json({ detail: 'permission_denied' }, { status: 403 });
  board = (category) => Response.json(category === 'VACA' ? COWS : HEIFERS);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const category = url.searchParams.get('category') ?? 'VACA';
      if (url.pathname === '/api/dashboard') return board(category);
      if (url.pathname === '/api/reports/basic') return basic(category);
      if (url.pathname.startsWith('/api/milk')) return milk();
      if (url.pathname === '/api/groups') return Response.json([]);
      if (request.method === 'POST') taps.push(await request.json());
      return Response.json({ detail: 'not_found' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the counters', () => {
  it('switch the board and the address, and link each list', async () => {
    renderBoard();
    const cows = await screen.findByRole('button', { name: 'Vacas: 020' });
    const heifers = screen.getByRole('button', { name: 'Vaquillas: 008' });
    expect(cows).toHaveAttribute('aria-pressed', 'true');
    expect(await button(/^003 Vacas enfermas/)).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Ver lista de vacas' })).toHaveAttribute(
      'href',
      '/vacas',
    );

    await userEvent.click(heifers);
    expect(heifers).toHaveAttribute('aria-pressed', 'true');
    expect(at()).toBe('/reportes?animales=vaquillas');
    expect(await button(/^000 Vaquillas enfermas/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver lista de vaquillas' })).toHaveAttribute(
      'href',
      '/vacas?tipo=vaquillas',
    );
  });

  it('send bulls straight to their list: they have no board', async () => {
    renderBoard();
    const bulls = await screen.findByRole('link', { name: 'Toros: 002' });
    await userEvent.click(bulls);
    expect(at()).toBe('/vacas?tipo=toros');
  });

  it("never show one category's tiles as the other's while it loads", async () => {
    renderBoard();
    await button(/^003 Vacas enfermas/);
    board = () => new Promise(() => {});
    await userEvent.click(screen.getByRole('button', { name: 'Vaquillas: 008' }));
    const sick = await button(/Vaquillas enfermas/);
    expect(sick).toHaveTextContent('–');
    expect(sick).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Vacas: 020' })).toBeInTheDocument();
  });
});

describe('the heat tile', () => {
  it('opens each count as a list as long as the count', async () => {
    renderBoard();
    await press(/^002 A revisar hoy/);
    const dialog = screen.getByRole('dialog', { name: 'Vacas a observar celos' });
    expect(rows(dialog)).toHaveLength(2);
    expect(within(dialog).getByRole('link', { name: '0001' })).toHaveAttribute(
      'href',
      '/vacas/a-0001',
    );
    await userEvent.click(within(dialog).getByRole('tab', { name: /Para seguimiento/ }));
    expect(rows(dialog).map((row) => row.textContent)).toEqual([expect.stringContaining('0003')]);
  });

  it('opens on "Para seguimiento" when that is what was tapped', async () => {
    renderBoard({ desktop: true });
    await press(/^001 ?Para seguimiento/);
    const dialog = screen.getByRole('dialog', { name: 'Vacas a observar celos' });
    expect(rows(dialog)).toHaveLength(1);
    expect(within(dialog).getByRole('link', { name: '0003' })).toBeInTheDocument();
  });
});

describe('Seguimiento preñez', () => {
  it.each([
    ['a phone', false],
    ['the web', true],
  ])(
    'lists the days to calving, soonest first, marking who may calve today, on %s',
    async (_, desktop) => {
      renderBoard({ desktop });
      await press(desktop ? /^Seguimiento preñez.*004/ : /^004 Seguimiento preñez/);
      const dialog = screen.getByRole('dialog', { name: 'Seguimiento preñez' });
      const listed = rows(dialog);
      expect(listed.map((row) => within(row).getByRole('link').textContent)).toEqual([
        '0010',
        '0011',
        '0012',
        '0013',
      ]);
      expect(listed[0]).toHaveTextContent('20/12/2026');
      expect(listed[0]).toHaveTextContent('Pasaron 2 días');
      expect(listed[1]).toHaveTextContent('Falta 1 día');
      expect(listed[2]).toHaveTextContent('Faltan 50 días');
      expect(listed[1]).toHaveTextContent('Puede parir hoy');
      expect(listed[1]).toHaveClass('bg-warning-10');
      expect(within(dialog).getAllByText('Puede parir hoy')).toHaveLength(1);
    },
  );

  it('narrows to the calvings between two days', async () => {
    renderBoard();
    await press(/^004 Seguimiento preñez/);
    const dialog = screen.getByRole('dialog', { name: 'Seguimiento preñez' });
    await userEvent.click(within(dialog).getByRole('button', { name: /Siguientes partos entre/ }));
    await userEvent.click(screen.getByRole('button', { name: /\b22 de diciembre/ }));
    await userEvent.click(screen.getByRole('button', { name: /\b31 de diciembre/ }));
    await waitFor(() => expect(rows(dialog)).toHaveLength(1));
    expect(within(dialog).getByRole('link', { name: '0011' })).toBeInTheDocument();
    expect(within(dialog).getByText('1 vaca preñada')).toBeInTheDocument();
    // Opened again, it is as long as the tile says.
    await userEvent.keyboard('{Escape}');
    await press(/^004 Seguimiento preñez/);
    expect(rows(screen.getByRole('dialog', { name: 'Seguimiento preñez' }))).toHaveLength(4);
  });
});

describe('the other tiles', () => {
  it('open the sick list and the averages by range', async () => {
    renderBoard();
    const open = await button(/^Días abiertos/);
    await waitFor(() => expect(open).toHaveTextContent('91'));
    expect(open).toHaveTextContent('al 22/12/2026');
    await userEvent.click(open);
    const dialog = screen.getByRole('dialog', { name: 'Días abiertos: rangos por días' });
    expect(rows(dialog)).toHaveLength(1);
    expect(within(dialog).getByRole('combobox', { name: 'Días abiertos' })).toHaveTextContent(
      'Todos los rangos: 1 vaca',
    );
    await userEvent.keyboard('{Escape}');
    await press(/^003 Vacas enfermas/);
    expect(at()).toBe('/vacas?filtro=salud&valor=ENFERMA');
  });

  it('open the sick list on the web too', async () => {
    renderBoard({ desktop: true });
    await press(/^Vacas enfermas.*003/);
    expect(at()).toBe('/vacas?filtro=salud&valor=ENFERMA');
  });

  it('are read again when an animal changes', async () => {
    const client = renderBoard();
    await button(/^003 Vacas enfermas/);
    board = () => Response.json({ ...COWS, sick: 4 });
    await act(() => client.invalidateQueries({ queryKey: animalKeys.all }));
    expect(await button(/^004 Vacas enfermas/)).toBeInTheDocument();
  });

  it('show a dash for heifers, which have no days in milk', async () => {
    renderBoard({ path: '/reportes?animales=vaquillas' });
    await button(/^000 Vaquillas enfermas/);
    // Días abiertos and DEL, once their report has answered.
    const none = await within(general()).findAllByText('Sin datos');
    expect(none.map((note) => note.parentElement?.textContent)).toEqual([
      'Días abiertos–Sin datos',
      'DEL–Sin datos',
    ]);
    expect(within(general()).queryByRole('button', { name: /^DEL/ })).not.toBeInTheDocument();
  });
});

describe('the herd donut', () => {
  it('is on the web only, and its slices add up to the centre', async () => {
    renderBoard({ desktop: true });
    const donut = await screen.findByRole('region', { name: 'Distribución del hato' });
    await within(donut).findByText('20');
    const links = within(donut)
      .getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href')]);
    expect(links).toEqual([
      ['Ver más', '/vacas'],
      ['004 Preñadas', '/vacas?filtro=repro&valor=PRENADAS'],
      ['006 Con servicio', '/vacas?filtro=repro&valor=SERVIDA'],
      ['010 Abiertas', '/vacas?filtro=repro&valor=ABIERTAS'],
      ['003 Enfermas', '/vacas?filtro=salud&valor=ENFERMA'],
    ]);
    expect(donut.querySelectorAll('.recharts-sector')).toHaveLength(3);
  });

  it('stays off the phone', async () => {
    renderBoard();
    await button(/^003 Vacas enfermas/);
    expect(screen.queryByText('Distribución del hato')).not.toBeInTheDocument();
  });
});

it('asks on WhatsApp for the views that are not built, and counts the tap', async () => {
  renderBoard();
  await userEvent.click(await button(/^Expandido$/));
  const dialog = screen.getByRole('dialog');
  const link = within(dialog).getByRole('link', { name: /WhatsApp/ });
  expect(new URL(link.getAttribute('href') ?? '').searchParams.get('text')).toContain(
    'Reporte Expandido',
  );
  await waitFor(() => expect(taps).toContainEqual({ feature: 'REPORTES' }));
});

describe('without an answer', () => {
  it('offers a retry when the board fails to load', async () => {
    board = () => Response.json({ detail: 'boom' }, { status: 500 });
    renderBoard();
    const retry = await screen.findByRole('button', { name: 'Reintentar resumen' });
    board = () => Response.json(COWS);
    await userEvent.click(retry);
    expect(await button(/^003 Vacas enfermas/)).toBeEnabled();
  });

  it('keeps the board with its age when a refresh fails, and drops it when refused', async () => {
    const client = renderBoard();
    await button(/^003 Vacas enfermas/);
    const refetch = () =>
      act(() => client.refetchQueries({ queryKey: dashboardKeys.board('VACA', '2026-12-22') }));
    board = () => Response.json({ detail: 'boom' }, { status: 503 });
    await refetch();
    expect(await within(general()).findByText(/^Datos de las/)).toBeInTheDocument();
    expect(await button(/^003 Vacas enfermas/)).toBeEnabled();
    board = () => Response.json({ detail: 'permission_denied' }, { status: 403 });
    await refetch();
    expect(await screen.findByRole('button', { name: 'Vacas: –' })).toBeInTheDocument();
    expect(await button(/Vacas enfermas/)).toBeDisabled();
    expect(within(general()).getByText(/No tienes permiso para ver los reportes/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reintentar resumen' })).not.toBeInTheDocument();
  });

  it('says the averages failed, apart from the report of another period', async () => {
    basic = () => Response.json({ detail: 'boom' }, { status: 500 });
    renderBoard({ path: '/reportes?vista=avanzados' });
    await button(/^003 Vacas enfermas/);
    expect(await within(general()).findAllByText('No pudimos cargar tu reporte.')).toHaveLength(2);
  });

  it('names the milk row and says why it has no number', async () => {
    renderBoard();
    expect(await button(/Producción de leche/)).toHaveTextContent('Producción de leche');
    expect(
      await within(general()).findByText('Los litros se ven con el permiso de reportes.'),
    ).toBeVisible();
  });

  it('says there is no signal instead of loading forever', async () => {
    onlineManager.setOnline(false);
    renderBoard();
    expect(
      await within(general()).findByText(/no está guardado en este teléfono/),
    ).toBeInTheDocument();
    // Días abiertos, DEL and milk each say so too.
    expect(within(general()).getAllByText('No guardado en este teléfono')).toHaveLength(3);
  });
});
