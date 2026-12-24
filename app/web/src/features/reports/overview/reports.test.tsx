import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { addDays } from 'date-fns';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchContext, type Permission } from '../../../app/useActiveRanch';
import i18n from '../../../i18n';
import { fromIso, toIso } from '../../../ui/dates';
import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import type { BasicSeries } from '../detail/api';
import { pinPosition } from '../detail/gaugePosition';
import { shortLastPoint, trendPoints } from '../detail/trend';
import { ReportsPage } from '../ReportsPage';
import { reportKeys, type BasicReport, type Kpi, type KpiKey } from './api';
import { readFilters } from './filters';
import { changeOf, formatValue, GROUPS, HERD_KPIS } from './kpis';

const KPI: Omit<Kpi, 'key'> = {
  value: 0,
  unit: 'COUNT',
  expected: null,
  alt_value: null,
  alt_unit: null,
  band: null,
  scale: null,
  previous: 0,
  previous_expected: null,
  delta_pct: null,
  better: null,
  reason: null,
  animal_ids: [],
  distribution: [],
};

type Measured = [animal: string, value: number, on: string | null][];
const bucket = (label: string, measures: Measured = []) => ({
  label,
  count: measures.length,
  animal_ids: measures.map(([id]) => id),
  measures: measures.map(([animal_id, value, on]) => ({ animal_id, value, on })),
});
const animal = (control: string, fields: Partial<BasicReport['animals'][number]> = {}) => ({
  id: `a-${control}`,
  control_id: control,
  breed: 'HOLSTEIN' as const,
  repro_state: 'GESTANTE' as const,
  lactation_state: 'LACTANDO' as const,
  group_id: null,
  removed: false,
  ...fields,
});

// Every key of the engine: a new one fails the typecheck here until the overview places it.
const values: Record<KpiKey, Partial<Kpi>> = {
  animals_in_system: { value: 20, previous: 20 },
  heats: { value: 4, expected: 5, previous: 2, delta_pct: 100 },
  heat_detection_efficiency: {
    value: 65.4,
    unit: 'PERCENT',
    band: 'BUENO',
    previous: 50,
    delta_pct: 30.8,
    better: 'HIGHER',
  },
  heats_45_60_dim: { value: 2, previous: 0 },
  pregnancy_checks: { value: 3, expected: 2 },
  services_performed: { value: 2, expected: 4 },
  first_service_conception_rate: { value: 40, unit: 'PERCENT', band: 'MALO', better: 'HIGHER' },
  services_per_conception: {
    value: 1.75,
    unit: 'RATIO',
    distribution: [
      // 0001 conceived twice in the period: two rows, one cow.
      bucket('1', [
        ['a-0001', 1, '2026-12-02'],
        ['a-0001', 1, '2025-11-02'],
      ]),
      bucket('2'),
      bucket('3', [
        ['a-0002', 3, '2026-12-09'],
        ['a-0003', 3, '2026-12-10'],
      ]),
    ],
  },
  calvings: { value: 1, expected: 6 },
  calving_interval: {
    value: 467,
    unit: 'DAYS',
    alt_value: 15.34,
    alt_unit: 'MONTHS',
    band: 'MALO',
    scale: { edges: [450, 435, 420], alt_edges: [14.8, 14.3, 13.8] },
    previous: 440,
    delta_pct: 6.1,
    better: 'LOWER',
  },
  age_at_first_calving: { value: 27.6, unit: 'MONTHS', alt_value: 2.3, alt_unit: 'YEARS' },
  days_to_first_service: {
    value: 75,
    unit: 'DAYS',
    band: 'BUENO',
    distribution: [bucket('<70'), bucket('75-80', [['a-0002', 75, '2026-12-09']])],
  },
  sick: { value: 7, expected: 8 },
  culled_total: { value: 9 },
  culled_repro: { value: null, previous: null, reason: 'sin_datos' },
  lactation_distribution: {
    value: 3,
    distribution: [
      bucket('1', [
        ['a-0001', 1, null],
        ['a-0002', 1, null],
      ]),
      bucket('2', [['a-0003', 2, null]]),
    ],
  },
  dim: {
    value: 187,
    unit: 'DAYS',
    distribution: [
      bucket('0-45', [['a-0002', 20, null]]),
      bucket('45-60'),
      bucket('150+', [['a-0001', 354, null]]),
    ],
  },
  days_open: {
    value: 91,
    unit: 'DAYS',
    previous: 100,
    delta_pct: -9,
    better: 'LOWER',
    distribution: [bucket('60-90'), bucket('90-120', [['a-0002', 91, null]])],
  },
};

function reportFor(query: URLSearchParams): BasicReport {
  return {
    period: {
      start: query.get('start') ?? '2026-12-01',
      end: query.get('end') ?? '2026-12-22',
    },
    previous_period: { start: '2026-11-09', end: '2026-11-30' },
    category: (query.get('category') ?? 'VACA') as BasicReport['category'],
    category_counts: { VACA: 20, VAQUILLA: 8 },
    kpis: Object.entries(values).map(([key, fields]) => ({
      ...KPI,
      ...fields,
      key: key as KpiKey,
    })),
    animals: [
      animal('0001'),
      animal('0002', { repro_state: 'RECIEN_PARIDA' }),
      animal('0003', { removed: true }),
    ],
  };
}

/** Two weeks of trend from the period's start, with every KPI's own value (1000 more for heifers),
 * but no calving interval in the second. */
function seriesFor(query: URLSearchParams): BasicSeries {
  const start = query.get('start') ?? '2026-12-01';
  const day = (n: number) => toIso(addDays(fromIso(start), n));
  const heifers = query.get('category') === 'VAQUILLA';
  return {
    period: { start, end: query.get('end') ?? '2026-12-14' },
    category: heifers ? 'VAQUILLA' : 'VACA',
    step: 'WEEK',
    points: [
      { start, end: day(6) },
      { start: day(7), end: day(13) },
    ],
    kpis: Object.entries(values).map(([key, { value = 0, alt_value = null, expected = null }]) => {
      const point = { value: value && value + (heifers ? 1000 : 0), alt_value, expected };
      const none = { value: null, alt_value: null, expected: null };
      return {
        key: key as KpiKey,
        values: [point, key === 'calving_interval' ? none : point],
      };
    }),
  };
}

let trends: URLSearchParams[];
let answerSeries: (query: URLSearchParams) => Response;
let reads: URLSearchParams[];
let exports: URLSearchParams[];
let answer: (query: URLSearchParams) => Response | Promise<Response>;
let answerExport: () => Response;

const ALL: Permission[] = ['REPORTS_VIEW', 'REPORTS_EXPORT'];

function renderPage({ path = '/reportes', permissions = ALL, desktop = false } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: desktop, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  const ranch = { id: 'ranch-1', name: 'Rancho San José' };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <SnackbarProvider>
        <ActiveRanchContext.Provider
          value={{
            ranches: [ranch],
            activeRanch: ranch,
            setActiveRanch: vi.fn(),
            can: (permission) => permissions.includes(permission),
            unreadCount: 0,
            userName: 'Ana',
          }}
        >
          <MemoryRouter initialEntries={[path]}>
            <ReportsPage />
          </MemoryRouter>
        </ActiveRanchContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

const card = (name: string) => screen.getByRole('group', { name });
const lastRead = () => Object.fromEntries(reads.at(-1) ?? []);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 22, 12));
  reads = [];
  trends = [];
  answerSeries = (query) => Response.json(seriesFor(query));
  exports = [];
  answer = (query) => Response.json(reportFor(query));
  answerExport = () =>
    new Response('file', {
      headers: { 'Content-Disposition': 'attachment; filename="reporte-san-jose.xlsx"' },
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname === '/api/reports/basic') {
        reads.push(url.searchParams);
        return answer(url.searchParams);
      }
      if (url.pathname === '/api/reports/basic/series') {
        trends.push(url.searchParams);
        return answerSeries(url.searchParams);
      }
      if (url.pathname === '/api/reports/basic/export') {
        exports.push(url.searchParams);
        return answerExport();
      }
      return Response.json({ detail: 'not_found' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Básicos', () => {
  it('places every KPI of the engine once', () => {
    const placed = [...GROUPS.flatMap((group) => [group.pair, ...group.kpis]), 'dim', ...HERD_KPIS];
    expect([...placed].sort()).toEqual(Object.keys(values).sort());
  });

  it('shows every KPI on web, for this month and cows by default', async () => {
    renderPage({ desktop: true });
    const heat = await screen.findByRole('region', { name: 'Celo' });
    expect(lastRead()).toEqual({ category: 'VACA' });
    expect(within(heat).getByText('004')).toBeVisible();
    expect(within(heat).getByText('005')).toBeVisible();
    expect(heat).toHaveTextContent('+100%');
    expect(screen.getByRole('region', { name: 'Preñez' })).toHaveTextContent(
      '003Diagnósticos002Esperados',
    );
    expect(screen.getByRole('region', { name: 'Partos' })).toHaveTextContent(
      '001Confirmados006Esperados',
    );
    expect(card('Eficiencia detección de celo')).toHaveTextContent('65.4%');
    expect(card('Eficiencia detección de celo')).toHaveTextContent('+30.8% mejoró');
    expect(card('Eficiencia detección de celo')).toHaveTextContent('Bueno');
    expect(card('Celo a 45-60 días postparto')).toHaveTextContent('2Antes: 0');
    expect(card('Servicios realizados')).toHaveTextContent('2 /4');
    expect(within(card('Tasa de concepción primer servicio')).getByText('40%')).toBeVisible();
    expect(card('Servicios por concepción')).toHaveTextContent('1.8');
    // Longer between calvings is worse, though the number went up.
    expect(card('Tiempo entre partos')).toHaveTextContent('+6.1% empeoró');
    expect(card('Edad primer parto')).toHaveTextContent('27.6');
    expect(within(card('Días entre parto y primer servicio')).getByText('75')).toBeVisible();
    const sick = screen.getByRole('region', { name: 'Enfermas' });
    expect(sick).toHaveTextContent('007Tratadas008En espera');
    expect(within(card('Desechadas')).getByText('9')).toBeVisible();
    expect(card('Desechadas por problemas reproductivos')).toHaveTextContent('Sin datos');
    expect(screen.getByRole('button', { name: /^DEL/ })).toHaveTextContent('187');
    expect(within(card('Días abiertos')).getByText('91')).toBeVisible();
    expect(within(card('Vacas en sistema')).getByText('20')).toBeVisible();
    expect(
      within(card('Animales con partos registrados')).getByRole('listitem', {
        name: '1 partos: 2 animales',
      }),
    ).toBeInTheDocument();
    // Fewer days open is better: the fall reads as one, and as an improvement.
    expect(card('Días abiertos')).toHaveTextContent('−9% mejoró');
    expect(screen.getByRole('heading', { name: 'Hato al 22/12/2026' })).toBeInTheDocument();
    expect(screen.getByText(/09\/11\/2026 – 30\/11\/2026/)).toBeInTheDocument();
  });

  it("opens a category's KPIs on a phone", async () => {
    renderPage();
    const calvings = await screen.findByRole('button', { name: /^Partos/ });
    expect(calvings).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'Tiempo entre partos' })).not.toBeInTheDocument();
    await userEvent.click(calvings);
    expect(calvings).toHaveAttribute('aria-expanded', 'true');
    expect(card('Tiempo entre partos')).toBeVisible();
  });

  it('shows every KPI on a phone once the four categories are open', async () => {
    renderPage();
    for (const name of [/^Celo/, /^Preñez/, /^Partos/, /^Enfermas/]) {
      const category = await screen.findByRole('button', { name });
      expect(category).toHaveTextContent(/\d{3}.*\d{3}/);
      await userEvent.click(category);
    }
    for (const key of [...GROUPS.flatMap((group) => group.kpis), ...HERD_KPIS]) {
      expect(card(i18n.t(`reports.kpis.${key}`))).toBeVisible();
    }
  });

  it('keeps the period when the category changes, there and back', async () => {
    renderPage({ path: '/reportes?inicio=2026-10-01&fin=2026-10-31' });
    const october = { start: '2026-10-01', end: '2026-10-31' };
    await screen.findByRole('button', { name: /^Celo/ });
    // Bulls have no report: nothing in it is about them.
    expect(screen.queryByRole('button', { name: /^Toros/ })).not.toBeInTheDocument();
    const heifers = screen.getByRole('button', { name: /^Vaquillas/ });
    await userEvent.click(heifers);
    await waitFor(() => expect(lastRead()).toEqual({ ...october, category: 'VAQUILLA' }));
    expect(heifers).toHaveAttribute('aria-pressed', 'true');
    const cows = screen.getByRole('button', { name: /^Vacas/ });
    expect(cows).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(cows);
    await waitFor(() => expect(lastRead()).toEqual({ ...october, category: 'VACA' }));
    expect(cows).toHaveAttribute('aria-pressed', 'true');
  });

  it('switches the calving interval to months', async () => {
    renderPage({ desktop: true });
    await screen.findByRole('region', { name: 'Partos' });
    const interval = card('Tiempo entre partos');
    expect(interval).toHaveTextContent('467');
    await userEvent.click(within(interval).getByRole('switch', { name: /ver en meses/ }));
    expect(interval).toHaveTextContent('15.3');
    expect(interval).not.toHaveTextContent('467');
  });

  it('asks again for another category, and never shows the old KPIs as the new ones', async () => {
    renderPage({ desktop: true });
    await screen.findByRole('region', { name: 'Celo' });
    let release = () => {};
    answer = (query) =>
      new Promise((resolve) => {
        release = () => resolve(Response.json(reportFor(query)));
      });
    await userEvent.click(screen.getByRole('button', { name: /^Vaquillas/ }));
    await waitFor(() => expect(lastRead()).toEqual({ category: 'VAQUILLA' }));
    expect(screen.queryByRole('region', { name: 'Celo' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar mi reporte' })).toBeDisabled();
    // The counters are the ranch's, whichever is chosen.
    expect(screen.getByRole('button', { name: /^Vaquillas/ })).toHaveTextContent('008');
    release();
    expect(await screen.findByRole('region', { name: 'Celo' })).toBeInTheDocument();
    expect(card('Vaquillas en sistema')).toBeInTheDocument();
  });

  it('asks again for another period, and for this month when it is cleared', async () => {
    renderPage({ path: '/reportes?inicio=2026-10-01&fin=2026-10-31' });
    await screen.findByRole('button', { name: /^Celo/ });
    expect(lastRead()).toEqual({ start: '2026-10-01', end: '2026-10-31', category: 'VACA' });
    const field = screen.getByRole('button', { name: /Periodo del reporte/ });
    await userEvent.click(field);
    await userEvent.click(screen.getByRole('button', { name: /\b5 de octubre/ }));
    await userEvent.click(screen.getByRole('button', { name: /\b9 de octubre/ }));
    await waitFor(() =>
      expect(lastRead()).toEqual({ start: '2026-10-05', end: '2026-10-09', category: 'VACA' }),
    );
    await userEvent.click(field);
    await userEvent.click(screen.getByRole('button', { name: 'Borrar' }));
    await waitFor(() => expect(lastRead()).toEqual({ category: 'VACA' }));
    // The field then names the month the server answered with.
    await waitFor(() => expect(field).toHaveTextContent('01/12/2026 – 22/12/2026'));
  });

  it('drops the counters with the period they were counted in', async () => {
    renderPage({ path: '/reportes?inicio=2026-10-01&fin=2026-10-31' });
    const heifers = await screen.findByRole('button', { name: /^Vaquillas/ });
    await waitFor(() => expect(heifers).toHaveTextContent('008'));
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: /Periodo del reporte/ }));
    await userEvent.click(screen.getByRole('button', { name: /\b5 de octubre/ }));
    await userEvent.click(screen.getByRole('button', { name: /\b9 de octubre/ }));
    expect(await screen.findByText(/no está guardado en este teléfono/)).toBeInTheDocument();
    expect(heifers).not.toHaveTextContent('008');
  });

  it('keeps the report with its age when a refresh gets no answer, and drops it when refused', async () => {
    const { client } = renderPage({ desktop: true });
    await screen.findByRole('region', { name: 'Celo' });
    answer = () => Response.json({ detail: 'boom' }, { status: 503 });
    await act(() => client.refetchQueries({ queryKey: reportKeys.all }));
    expect(await screen.findByText(/^Datos de las/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Celo' })).toBeInTheDocument();
    answer = () => Response.json({ detail: 'permission_denied' }, { status: 403 });
    await act(() => client.refetchQueries({ queryKey: reportKeys.all }));
    expect(await screen.findByText(/No tienes permiso para ver los reportes/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Vaquillas/ })).not.toHaveTextContent('008');
    expect(screen.queryByRole('region', { name: 'Celo' })).not.toBeInTheDocument();
  });

  it('says why a period is refused', async () => {
    answer = () =>
      Response.json({ detail: [{ type: 'range_too_long', msg: 'x', loc: [] }] }, { status: 422 });
    renderPage({ path: '/reportes?inicio=2020-01-01&fin=2026-01-01' });
    expect(await screen.findByText('Elige un periodo de 7 años o menos.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
  });

  it('offers a retry when the report fails to load', async () => {
    answer = () => Response.json({ detail: 'boom' }, { status: 500 });
    renderPage();
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    answer = (query) => Response.json(reportFor(query));
    await userEvent.click(retry);
    expect(await screen.findByRole('button', { name: /^Celo/ })).toBeInTheDocument();
  });

  it('says there is no signal instead of loading forever', async () => {
    onlineManager.setOnline(false);
    renderPage();
    expect(await screen.findByText(/no está guardado en este teléfono/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Descargar mi reporte' })).toBeDisabled();
  });
});

describe('the animals behind an average', () => {
  const table = (dialog: HTMLElement, name: string) => {
    const rows = within(within(dialog).getByRole('table', { name })).getAllByRole('row');
    return rows.slice(1).map((row) => row.textContent);
  };

  it('lists services per conception, fewest first, and narrows to one number', async () => {
    renderPage({ desktop: true });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ver más: Servicios por concepción' }),
    );
    // The detail's ranges open the list, all of them or one.
    const detail = screen.getByRole('dialog', { name: 'Servicios por concepción' });
    expect(table(detail, 'Rangos')).toEqual(['11', '–2', '23', '3Todas']);
    await userEvent.click(within(detail).getByRole('button', { name: 'Todas' }));
    const dialog = screen.getByRole('dialog', { name: 'Servicios por concepción' });
    expect(dialog).not.toBe(detail);
    expect(table(dialog, 'Rangos')).toEqual(['11', '–2', '23', '3Todas']);
    expect(within(dialog).queryByRole('button', { name: '2' })).not.toBeInTheDocument();
    expect(table(dialog, 'Servicios por concepción')).toEqual([
      '0001HolsteinPreñada102/12/2026General',
      '0001HolsteinPreñada102/11/2025General',
      '0002HolsteinRecién parida309/12/2026General',
      '0003HolsteinBaja310/12/2026—',
    ]);
    await userEvent.click(within(dialog).getByRole('button', { name: '3' }));
    expect(table(dialog, 'Servicios por concepción')).toHaveLength(2);
    expect(within(dialog).getByRole('link', { name: '0002' })).toHaveAttribute(
      'href',
      '/vacas/a-0002',
    );
    // Closing it comes back to the detail, where another range opens its own list.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
    const back = screen.getByRole('dialog', { name: 'Servicios por concepción' });
    expect(back).toBe(detail);
    await userEvent.click(within(back).getByRole('button', { name: '1' }));
    const ones = screen.getByRole('dialog', { name: 'Servicios por concepción' });
    expect(table(ones, 'Servicios por concepción')).toHaveLength(2);
    expect(within(ones).getByRole('button', { name: '1' })).toHaveAttribute('aria-pressed', 'true');
    // Another range picked inside the list doesn't stay for the next time.
    await userEvent.click(within(ones).getByRole('button', { name: '3' }));
    await userEvent.click(within(ones).getByRole('button', { name: 'Cerrar' }));
    await userEvent.click(within(detail).getByRole('button', { name: '1' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: '1' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('lists the animals of a number of calvings, and of days to first service', async () => {
    renderPage({ desktop: true });
    const pick = async (kpi: string, range: string) => {
      await userEvent.click(await screen.findByRole('button', { name: `Ver más: ${kpi}` }));
      const detail = screen.getByRole('dialog');
      await userEvent.click(within(detail).getByRole('button', { name: range }));
      const list = screen.getByRole('dialog');
      expect(list).not.toBe(detail);
      return list;
    };
    const lactations = await pick('Animales con partos registrados', '1');
    expect(table(lactations, 'Animales por número de partos')).toEqual([
      '0001HolsteinPreñada1General',
      '0002HolsteinRecién parida1General',
    ]);
    // A number of calvings has no date.
    expect(
      within(lactations).queryByRole('columnheader', { name: /^Fecha/ }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}{Escape}');
    const days = await pick('Días entre parto y primer servicio', '75-80');
    expect(table(days, 'Días entre parto y primer servicio')).toEqual([
      '0002HolsteinRecién parida7509/12/2026General',
    ]);
  });

  it('opens one range on a phone as the list alone, saying which it is', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /^Preñez/ }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Ver más: Servicios por concepción' }),
    );
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '3' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Servicios: 3 · 01/12/2026 – 22/12/2026');
    expect(within(dialog).queryByRole('table', { name: 'Rangos' })).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole('link')).toHaveLength(2);
  });

  it("opens today's DEL by range, whatever the report shows", async () => {
    renderPage({ path: '/reportes?inicio=2026-10-01&fin=2026-10-31&animales=vaquillas' });
    const tile = await screen.findByRole('button', { name: /^DEL/ });
    expect(reads.map((read) => Object.fromEntries(read))).toContainEqual({ category: 'VACA' });
    expect(tile).toHaveTextContent('al 22/12/2026');
    await userEvent.click(tile);
    const dialog = screen.getByRole('dialog', { name: 'DEL: rangos por días' });
    expect(table(dialog, 'DEL: rangos por días')).toEqual([
      '0002HolsteinRecién parida20General',
      '0001HolsteinPreñada354General',
    ]);
    // The dropdown says what each number is: cows in that range of days.
    const picker = within(dialog).getByRole('combobox', { name: 'Días en leche' });
    expect(picker).toHaveTextContent('Todos los rangos: 2 vacas');
    await userEvent.click(picker);
    expect(screen.getByRole('option', { name: '45-60 días: 0 vacas' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.click(screen.getByRole('option', { name: '150+ días: 1 vaca' }));
    expect(table(dialog, 'DEL: rangos por días')).toEqual(['0001HolsteinPreñada354General']);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ver tendencia' }));
    const trend = screen.getByRole('dialog', { name: 'DEL (días en leche)' });
    expect(await within(trend).findByRole('figure')).toHaveAccessibleName(/1 dic: 187; 8 dic: 187/);
    // Today's report, not the October one behind it.
    expect(Object.fromEntries(trends.at(-1) ?? [])).toEqual({
      start: '2026-12-01',
      end: '2026-12-22',
      category: 'VACA',
    });
  });

  it('has no list to open when nothing was measured', async () => {
    renderPage({ desktop: true });
    const name = 'Ver más: Desechadas por problemas reproductivos';
    await userEvent.click(await screen.findByRole('button', { name }));
    const detail = screen.getByRole('dialog');
    expect(within(detail).queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('the detail of a KPI', () => {
  const openDetail = async (name: string) => {
    await userEvent.click(await screen.findByRole('button', { name: `Ver más: ${name}` }));
    return screen.getByRole('dialog');
  };

  it.each([true, false])('gives every KPI a chart and its copy (web: %s)', async (desktop) => {
    renderPage({ desktop });
    await screen.findByText(/^Cambios contra/);
    if (!desktop) {
      for (const name of [/^Celo/, /^Preñez/, /^Partos/, /^Enfermas/])
        await userEvent.click(screen.getByRole('button', { name }));
    }
    for (const key of [...GROUPS.flatMap((g) => [g.pair, ...g.kpis]), ...HERD_KPIS]) {
      const detail = await openDetail(i18n.t(`reports.kpis.${key}`));
      // Culls whose cause nobody recorded have nothing to draw, and say so.
      if (key === 'culled_repro') await within(detail).findByText(/^Sin datos en este periodo/);
      else expect(await within(detail).findByRole('figure')).toBeInTheDocument();
      expect(detail).toHaveTextContent(i18n.t(`reports.detail.tips.${key}`));
      await userEvent.click(within(detail).getByRole('button', { name: 'Cerrar' }));
    }
  });

  it('shows the calving interval on its gauge, in days or months, and coaches by band', async () => {
    renderPage({ desktop: true });
    const detail = await openDetail('Tiempo entre partos');
    expect(detail).toHaveTextContent('+6.1% empeoró');
    expect(
      within(detail).getByRole('img', { name: /^467: Malo\..* 450, 435, 420$/ }),
    ).toBeVisible();
    expect(detail).toHaveTextContent('Ah jijo, güero, ¡hay que mejorar!');
    expect(detail).toHaveTextContent('Revisa este número con tu veterinario');
    const pin = () =>
      within(detail)
        .getByRole('img', { name: /Escala de Malo/ })
        .querySelector<HTMLElement>('[style*="left"]')?.style.left;
    expect(pin()).toBe('0%');
    expect(detail).toHaveTextContent('Este número empeoró 6.1% contra el periodo anterior.');
    expect(await within(detail).findByRole('figure')).toHaveAccessibleName(/1 dic: 467; 8 dic: –/);
    await userEvent.click(within(detail).getByRole('switch', { name: /ver en meses/ }));
    expect(
      within(detail).getByRole('img', { name: /^15\.3: Malo\..* 14\.8, 14\.3, 13\.8$/ }),
    ).toBeVisible();
    // Still judged in days: 15.3 against the days' edges would be Excelente.
    expect(pin()).toBe('0%');
    expect(within(detail).getByRole('figure')).toHaveAccessibleName(/1 dic: 15\.3/);
    // The card behind reads in the same unit.
    await userEvent.click(within(detail).getByRole('button', { name: 'Cerrar' }));
    expect(card('Tiempo entre partos')).toHaveTextContent('15.3');
  });

  it('draws the services against the confirmed heats, with no gauge', async () => {
    renderPage({ desktop: true });
    const detail = await openDetail('Servicios realizados');
    expect(detail).toHaveTextContent('4 Celos confirmados');
    expect(detail).toHaveTextContent('2 Servicios realizados');
    const bar = within(detail).getByRole('progressbar', { name: 'Servicios realizados' });
    expect(bar).toHaveAttribute('aria-valuemax', '4');
    expect(within(detail).queryByRole('img', { name: /Escala de Malo/ })).not.toBeInTheDocument();
    expect(await within(detail).findByRole('figure')).toHaveAccessibleName(/1 dic: 2 \/ 4/);
  });

  it('says why there is no trend, and keeps the rest', async () => {
    answerSeries = () => Response.json({ detail: 'boom' }, { status: 500 });
    renderPage({ desktop: true });
    const detail = await openDetail('Desechadas por problemas reproductivos');
    const retry = await within(detail).findByRole('button', { name: 'Reintentar' });
    expect(detail).toHaveTextContent('No pudimos cargar la tendencia.');
    answerSeries = (query) => Response.json(seriesFor(query));
    await userEvent.click(retry);
    expect(await within(detail).findByText(/^Sin datos en este periodo/)).toBeInTheDocument();
    await userEvent.click(within(detail).getByRole('button', { name: 'Cerrar' }));
    onlineManager.setOnline(false);
    // Saved with the first one: no signal needed.
    const saved = await openDetail('Desechadas');
    expect(within(saved).getByRole('figure')).toBeInTheDocument();
  });

  it('asks for the trend of the category and period on screen', async () => {
    renderPage({ desktop: true, path: '/reportes?inicio=2026-10-01&fin=2026-10-31' });
    const chart = async () => {
      const detail = await openDetail('Desechadas');
      const name = (await within(detail).findByRole('figure')).getAttribute('aria-label');
      await userEvent.click(within(detail).getByRole('button', { name: 'Cerrar' }));
      return name;
    };
    expect(await chart()).toContain('1 oct: 9;');
    await userEvent.click(screen.getByRole('button', { name: /^Vaquillas/ }));
    await screen.findByRole('group', { name: 'Vaquillas en sistema' });
    expect(await chart()).toContain('1 oct: 1,009;');
    await userEvent.click(screen.getByRole('button', { name: /Periodo del reporte/ }));
    await userEvent.click(screen.getByRole('button', { name: /\b5 de octubre/ }));
    await userEvent.click(screen.getByRole('button', { name: /\b9 de octubre/ }));
    expect(await chart()).toContain('5 oct: 1,009;');
    expect(trends.map((query) => Object.fromEntries(query))).toEqual([
      { start: '2026-10-01', end: '2026-10-31', category: 'VACA' },
      { start: '2026-10-01', end: '2026-10-31', category: 'VAQUILLA' },
      { start: '2026-10-05', end: '2026-10-09', category: 'VAQUILLA' },
    ]);
  });

  it("never shows the cows' saved trend as the heifers', nor another period's", async () => {
    renderPage({ desktop: true });
    // Both reports are saved, but only the cows' trend.
    await userEvent.click(await screen.findByRole('button', { name: /^Vaquillas/ }));
    await screen.findByRole('group', { name: 'Vaquillas en sistema' });
    await userEvent.click(screen.getByRole('button', { name: /^Vacas/ }));
    await within(await openDetail('Desechadas')).findByRole('figure');
    await userEvent.keyboard('{Escape}');
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: /^Vaquillas/ }));
    const detail = await openDetail('Desechadas');
    expect(detail).toHaveTextContent('La tendencia no está guardada en este teléfono.');
    const november = { start: '2026-11-01', end: '2026-11-30' };
    const december = { start: '2026-12-01', end: '2026-12-31' };
    expect(reportKeys.series(november, 'VACA')).not.toEqual(reportKeys.series(december, 'VACA'));
  });

  it('lists the animals of a range of days open, with the trend one step back', async () => {
    renderPage({ desktop: true });
    const detail = await openDetail('Días abiertos');
    expect(await within(detail).findByRole('figure')).toBeInTheDocument();
    await userEvent.click(within(detail).getByRole('button', { name: '90-120' }));
    const list = screen.getByRole('dialog', { name: 'Días abiertos: rangos por días' });
    expect(within(list).getByRole('link', { name: '0002' })).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: 'Ver tendencia' })).not.toBeInTheDocument();
  });

  it('lists the animals behind an average of zero', async () => {
    answer = (query) => {
      const report = reportFor(query);
      const kpis = report.kpis.map((kpi) =>
        kpi.key === 'days_to_first_service'
          ? { ...kpi, value: 0, distribution: [bucket('<70', [['a-0002', 0, '2026-12-09']])] }
          : kpi,
      );
      return Response.json({ ...report, kpis });
    };
    renderPage({ desktop: true });
    const detail = await openDetail('Días entre parto y primer servicio');
    await userEvent.click(within(detail).getByRole('button', { name: '<70' }));
    expect(screen.getByRole('link', { name: '0002' })).toBeInTheDocument();
  });

  it('has all its copy in both languages', () => {
    const bands = ['MALO', 'ACEPTABLE', 'BUENO', 'EXCELENTE', 'NONE'];
    const keys = [
      ...Object.keys(values).map((key) => `tips.${key}`),
      ...bands.flatMap((band) => [`headline.${band}`, `advice.${band}`]),
      ...['heats', 'pregnancy_checks', 'services_performed', 'calvings', 'sick'].flatMap((key) => [
        `pairs.${key}.done`,
        `pairs.${key}.expected`,
      ]),
      ...['DAY', 'WEEK', 'MONTH', 'QUARTER'].map((step) => `step.${step}`),
    ];
    for (const lng of ['es-MX', 'en']) {
      const missing = keys.filter(
        (key) => !i18n.getResource(lng, 'translation', `reports.detail.${key}`),
      );
      expect(missing).toEqual([]);
    }
  });

  it('dates a saved trend whose refresh got no answer, and hides a refused one', async () => {
    const { client } = renderPage({ desktop: true });
    const detail = await openDetail('Desechadas');
    await within(detail).findByRole('figure');
    expect(within(detail).queryByText(/^Datos de las/)).not.toBeInTheDocument();
    answerSeries = () => Response.json({ detail: 'boom' }, { status: 503 });
    await act(() => client.refetchQueries({ queryKey: ['reports', 'series'] }));
    expect(await within(detail).findByText(/^Datos de las/)).toBeInTheDocument();
    expect(within(detail).getByRole('figure')).toBeInTheDocument();
    answerSeries = () => Response.json({ detail: 'permission_denied' }, { status: 403 });
    await act(() => client.refetchQueries({ queryKey: ['reports', 'series'] }));
    expect(await within(detail).findByText('No pudimos cargar la tendencia.')).toBeInTheDocument();
    expect(within(detail).queryByRole('figure')).not.toBeInTheDocument();
  });

  it('says a trend never opened is not on the phone', async () => {
    renderPage({ desktop: true });
    await screen.findByRole('region', { name: 'Celo' });
    onlineManager.setOnline(false);
    const detail = await openDetail('Días abiertos');
    expect(detail).toHaveTextContent('La tendencia no está guardada en este teléfono.');
    expect(detail).toHaveTextContent('91');
  });
});

describe('Avanzados', () => {
  it('shows the modules locked, each with its WhatsApp message', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('tab', { name: 'Avanzados' }));
    const panel = screen.getByRole('tabpanel');
    for (const name of ['Finanzas', 'Genética']) {
      expect(within(panel).getByRole('heading', { name })).toBeInTheDocument();
      const link = within(panel).getByRole('link', { name: `Contactar en WhatsApp: ${name}` });
      const url = new URL(link.getAttribute('href') ?? '');
      expect(url.host).toBe('wa.me');
      expect(url.searchParams.get('text')).toContain(`Me interesa la funcionalidad ${name}`);
    }
    expect(within(panel).getAllByText('No incluido en tu plan')).toHaveLength(2);
    expect(within(panel).queryByText('Aretes inteligentes')).not.toBeInTheDocument();
  });
});

describe('Descargar mi reporte', () => {
  let saved: string[];
  beforeEach(() => {
    saved = [];
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
  });

  const openModal = async () => {
    const action = await screen.findByRole('button', { name: 'Descargar mi reporte' });
    await waitFor(() => expect(action).toBeEnabled());
    await userEvent.click(action);
    return screen.getByRole('dialog', { name: '¿En qué formato deseas descargar tu reporte?' });
  };

  it('is only for members with REPORTS_EXPORT', async () => {
    renderPage({ permissions: ['REPORTS_VIEW'] });
    await screen.findByRole('button', { name: /^Celo/ });
    expect(screen.queryByRole('button', { name: 'Descargar mi reporte' })).not.toBeInTheDocument();
  });

  it('downloads the period and category on screen, XLS unless PDF is chosen', async () => {
    renderPage({ path: '/reportes?animales=vaquillas' });
    let modal = await openModal();
    await userEvent.click(within(modal).getByRole('button', { name: 'Descargar' }));
    expect(await screen.findByText('Reporte descargado')).toBeInTheDocument();
    // The month the server answered with, spelled out.
    expect(Object.fromEntries(exports[0] ?? [])).toEqual({
      format: 'xls',
      start: '2026-12-01',
      end: '2026-12-22',
      category: 'VAQUILLA',
    });
    expect(saved).toEqual(['reporte-san-jose.xlsx']);

    answerExport = () => new Response('file');
    modal = await openModal();
    await userEvent.click(within(modal).getByRole('radio', { name: /PDF/ }));
    await userEvent.click(within(modal).getByRole('button', { name: 'Descargar' }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(exports[1]?.get('format')).toBe('pdf');
    // A cross-origin API hides the file's name.
    expect(saved[1]).toBe('reporte-2026-12-01-a-2026-12-22.pdf');
  });

  it('keeps the modal open and says so when the download fails', async () => {
    answerExport = () => Response.json({ detail: 'boom' }, { status: 500 });
    renderPage();
    const modal = await openModal();
    await userEvent.click(within(modal).getByRole('button', { name: 'Descargar' }));
    expect(await within(modal).findByRole('alert')).toHaveTextContent('No pudimos descargar');
    answerExport = () => Response.json({ detail: 'permission_denied' }, { status: 403 });
    await userEvent.click(within(modal).getByRole('button', { name: 'Descargar' }));
    expect(await within(modal).findByText(/Ya no tienes permiso/)).toBeInTheDocument();
    expect(saved).toEqual([]);
  });
});

describe('rules', () => {
  it('puts the pin in the band the value has, whichever way is better', () => {
    const percent = [45, 60, 75] as const;
    expect(pinPosition(percent, 45)).toBe(25);
    expect(pinPosition(percent, 67.5)).toBe(62.5);
    expect(pinPosition(percent, 4)).toBe(0);
    expect(pinPosition(percent, 140)).toBe(100);
    const days = [450, 435, 420] as const;
    expect(pinPosition(days, 467)).toBe(0);
    expect(pinPosition(days, 457.5)).toBe(12.5);
    expect(pinPosition(days, 435)).toBe(50);
    expect(pinPosition(days, 300)).toBe(100);
  });

  it('says how many days a cut last point counts', () => {
    const cut = (step: BasicSeries['step'], start: string, end: string) =>
      shortLastPoint({ ...seriesFor(new URLSearchParams()), step, points: [{ start, end }] });
    expect(cut('WEEK', '2026-12-22', '2026-12-23')).toBe(2);
    expect(cut('WEEK', '2026-12-15', '2026-12-21')).toBeNull();
    expect(cut('DAY', '2026-12-22', '2026-12-22')).toBeNull();
    expect(cut('MONTH', '2026-02-01', '2026-02-28')).toBeNull();
    expect(cut('MONTH', '2026-12-01', '2026-12-23')).toBe(23);
    expect(cut('QUARTER', '2026-10-01', '2026-11-30')).toBe(61);
    expect(cut('QUARTER', '2026-10-01', '2026-12-31')).toBeNull();
  });

  it('names a trend by day, or by month when each point is one', () => {
    const series = seriesFor(new URLSearchParams());
    const labels = (step: BasicSeries['step']) =>
      trendPoints({ ...series, step }, 'dim', false, 'es-MX').map((point) => point.label);
    expect(labels('WEEK')).toEqual(['1 dic', '8 dic']);
    expect(labels('MONTH')[0]).toMatch(/^dic.* 26$/);
  });

  const kpi = (fields: Partial<Kpi>): Kpi => ({ ...KPI, key: 'dim', ...fields });

  it('reads a change by which way the KPI improves', () => {
    const down = { value: 8, previous: 10, delta_pct: -20 };
    expect(changeOf(kpi({ ...down, better: 'LOWER' }))).toMatchObject({ better: true });
    expect(changeOf(kpi({ ...down, better: 'HIGHER' }))).toMatchObject({ better: false });
    expect(changeOf(kpi(down))).toMatchObject({ kind: 'delta', better: null });
    expect(changeOf(kpi({ value: 3, previous: 0 }))).toEqual({ kind: 'fromZero' });
    expect(changeOf(kpi({ value: 3, previous: 3, delta_pct: 0 }))).toEqual({ kind: 'same' });
    expect(changeOf(kpi({ value: 3, previous: null }))).toEqual({ kind: 'none' });
    expect(formatValue(null, 'PERCENT')).toBe('–');
  });

  it('never rounds a value into the next band', () => {
    expect(formatValue(74.6, 'PERCENT')).toBe('74.6%');
    expect(formatValue(90.4, 'DAYS')).toBe('90.4');
    expect(formatValue(65, 'PERCENT')).toBe('65%');
  });

  it('keys a chosen period without the day, so it opens tomorrow without signal', () => {
    const october = { start: '2026-10-01', end: '2026-10-31', category: 'VACA' } as const;
    expect(reportKeys.basic(october, '2026-12-22')).toEqual(
      reportKeys.basic(october, '2026-12-23'),
    );
    const month = { category: 'VACA' } as const;
    expect(reportKeys.basic(month, '2026-12-22')).not.toEqual(
      reportKeys.basic(month, '2026-12-23'),
    );
  });

  it('ignores an address with half a period, a wrong day or an unknown category', () => {
    const read = (text: string) => readFilters(new URLSearchParams(text));
    expect(read('inicio=2026-10-01')).toEqual({ category: 'VACA' });
    expect(read('inicio=2026-02-31&fin=2026-03-05')).toEqual({ category: 'VACA' });
    expect(read('inicio=2026-03-05&fin=2026-03-01&animales=x')).toEqual({ category: 'VACA' });
    expect(read('animales=vaquillas')).toEqual({ category: 'VAQUILLA' });
    expect(read('animales=toros')).toEqual({ category: 'VACA' });
  });
});
