import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchProvider } from '../../app/ActiveRanchProvider';
import type { Permission } from '../../app/useActiveRanch';
import { todayIso } from '../../ui/dates';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { AuthContext, type AuthApi } from '../auth/useAuth';
import { MilkPage } from './MilkPage';
import { PricesPage } from './PricesPage';
import { priceOn, type MilkPrice } from './prices';

const tracked = vi.hoisted(() => vi.fn());
vi.mock('../../analytics/mixpanel', async (actual) => ({
  ...(await actual<object>()),
  track: tracked,
}));

const OWNER: Permission[] = ['REPORTS_VIEW', 'EVENTS_RECORD', 'FINANCES'];
const TECNICO: Permission[] = ['REPORTS_VIEW', 'EVENTS_RECORD'];
const today = todayIso();

let prices: MilkPrice[];
let calls: { method: string; path: string; body: unknown }[];
let refuse: Response | null;
let failReads: boolean;

function auth(permissions: Permission[]): AuthApi {
  // Only the account is read here; the actions are never called.
  return {
    state: {
      status: 'signedIn',
      account: {
        user: { id: 'u-1', first_name: 'Ana', last_name: null, email: 'ana@example.com' },
        ranches: [{ id: 'ranch-1', name: 'San José', role: 'DUENO', permissions, is_owner: true }],
        ranch_creation: 'upsell',
        is_admin: false,
      },
      created: false,
    },
  } as unknown as AuthApi;
}

function renderAt(path: string, permissions = OWNER) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <AuthContext.Provider value={auth(permissions)}>
          <MemoryRouter initialEntries={[path]}>
            <ActiveRanchProvider>
              <Routes>
                <Route path="/leche" element={<MilkPage />} />
                <Route path="/leche/precios" element={<PricesPage />} />
              </Routes>
            </ActiveRanchProvider>
          </MemoryRouter>
        </AuthContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
}

const writes = () => calls.filter((call) => call.method !== 'GET');
const table = () => screen.findByRole('table', { name: 'Precio de la leche' });

beforeEach(() => {
  prices = [
    { id: 'p-2', effective_on: '2026-11-01', price_per_liter: '9.25' },
    { id: 'p-1', effective_on: '2024-03-01', price_per_liter: '7.80' },
  ];
  tracked.mockClear();
  calls = [];
  refuse = null;
  failReads = false;
  localStorage.clear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      const text = await request.text();
      const body = text ? JSON.parse(text) : null;
      calls.push({ method: request.method, path, body });
      if (!path.startsWith('/api/milk/prices')) {
        return Response.json({ detail: 'not_found' }, { status: 404 });
      }
      if (request.method === 'GET') {
        return failReads
          ? Response.json({ detail: 'boom' }, { status: 500 })
          : Response.json(prices);
      }
      if (refuse) return refuse;
      const id = path.split('/')[4];
      if (request.method === 'DELETE') {
        prices = prices.filter((price) => price.id !== id);
        return new Response(null, { status: 204 });
      }
      const stored = prices.find((price) => price.id === id);
      const saved = { id: 'p-new', ...stored, ...body } as MilkPrice;
      prices = [...prices.filter((p) => p.id !== saved.id), saved].sort((a, b) =>
        b.effective_on.localeCompare(a.effective_on),
      );
      return Response.json(saved);
    }),
  );
});

afterEach(() => onlineManager.setOnline(true));

describe('Precio de la leche en /leche', () => {
  it('shows the current price, not a later one, and opens the price log', async () => {
    prices = [{ id: 'p-9', effective_on: '2999-01-01', price_per_liter: '99.00' }, ...prices];
    renderAt('/leche');
    const link = await screen.findByRole('link', { name: /Precio de la leche/ });
    await waitFor(() => expect(link).toHaveTextContent('$9.25 /L'));
    expect(link).toHaveTextContent('Desde el 01/11/2026');
    await userEvent.click(link);
    expect(await within(await table()).findByText('$7.80 /L')).toBeInTheDocument();
  });

  it('is hidden without FINANCES, and the price is never asked for', async () => {
    renderAt('/leche', TECNICO);
    expect(await screen.findByRole('heading', { name: 'Producción de leche' })).toBeInTheDocument();
    expect(screen.queryByText('Precio de la leche')).not.toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/milk/prices')).toBe(false);
  });

  it('sends someone without FINANCES from the price log back to /leche', async () => {
    renderAt('/leche/precios', TECNICO);
    expect(await screen.findByRole('heading', { name: 'Producción de leche' })).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/milk/prices')).toBe(false);
  });
});

describe('Registro de precios', () => {
  it('adds a price for today', async () => {
    renderAt('/leche/precios');
    await table();
    await userEvent.click(screen.getByRole('button', { name: 'Agregar precio' }));
    const sheet = await screen.findByRole('dialog', { name: 'Agregar precio' });
    const submit = within(sheet).getByRole('button', { name: 'Guardar' });
    expect(submit).toBeDisabled();
    await userEvent.type(within(sheet).getByLabelText('Precio por litro'), '9.876');
    await userEvent.click(submit);
    await waitFor(() =>
      expect(writes()).toEqual([
        {
          method: 'POST',
          path: '/api/milk/prices',
          body: { effective_on: today, price_per_liter: '9.87' }, // Two decimals at most.
        },
      ]),
    );
    expect(await within(await table()).findByText('$9.87 /L')).toBeInTheDocument();
    // Never the price itself.
    expect(tracked.mock.calls).toEqual([['Action > Milk Price update', { edited: false }]]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says that adding on a day with a price replaces it', async () => {
    prices = [{ id: 'p-3', effective_on: today, price_per_liter: '9.00' }];
    renderAt('/leche/precios');
    await within(await table()).findByText('$9.00 /L');
    await userEvent.click(screen.getByRole('button', { name: 'Agregar precio' }));
    expect(
      await screen.findByText('Ese día ya tiene un precio de $9.00; al guardar se reemplaza.'),
    ).toBeInTheDocument();
  });

  it('edits and deletes a price from its row', async () => {
    renderAt('/leche/precios');
    await userEvent.click(await screen.findByRole('button', { name: 'Editar 01/11/2026' }));
    const sheet = await screen.findByRole('dialog', { name: 'Editar precio' });
    const field = within(sheet).getByLabelText('Precio por litro');
    expect(field).toHaveValue('9.25');
    await userEvent.clear(field);
    await userEvent.type(field, '9.5');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Guardar' }));
    expect(await within(await table()).findByText('$9.50 /L')).toBeInTheDocument();
    expect(tracked.mock.calls).toEqual([['Action > Milk Price update', { edited: true }]]);
    expect(writes()).toEqual([
      {
        method: 'PATCH',
        path: '/api/milk/prices/p-2',
        body: { price_per_liter: '9.5' }, // The day didn't change, so it isn't sent.
      },
    ]);

    await userEvent.click(screen.getByRole('button', { name: 'Eliminar 01/11/2026' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(confirm).toHaveTextContent('Se eliminará el precio de $9.50 por litro del 01/11/2026.');
    expect(writes()).toHaveLength(1); // Not before the confirm.
    await userEvent.click(within(confirm).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(screen.queryByText('$9.50 /L')).not.toBeInTheDocument());
    expect(writes()[1]).toMatchObject({ method: 'DELETE', path: '/api/milk/prices/p-2' });
  });

  it('keeps the sheet open and says why when the server refuses the day', async () => {
    refuse = Response.json(
      { detail: [{ loc: ['body', 'effective_on'], type: 'date_in_future', msg: '' }] },
      { status: 422 },
    );
    renderAt('/leche/precios');
    await table();
    await userEvent.click(screen.getByRole('button', { name: 'Agregar precio' }));
    const field = await screen.findByLabelText('Precio por litro');
    await userEvent.type(field, '9');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(
      await screen.findByText('La fecha es posterior a hoy en el rancho.'),
    ).toBeInTheDocument();
    const sheet = screen.getByRole('dialog', { name: 'Agregar precio' });
    expect(within(sheet).getByLabelText('Precio por litro')).toHaveValue('9');
  });

  it('adds a price for a past day', async () => {
    renderAt('/leche/precios');
    await table();
    await userEvent.click(screen.getByRole('button', { name: 'Agregar precio' }));
    const day = await screen.findByLabelText('Desde');
    await userEvent.clear(day);
    await userEvent.type(day, '15/10/2026');
    await userEvent.type(screen.getByLabelText('Precio por litro'), '9');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() =>
      expect(writes()[0]?.body).toEqual({ effective_on: '2026-10-15', price_per_liter: '9' }),
    );
  });

  it('does not move a price onto a day that has another', async () => {
    renderAt('/leche/precios');
    await userEvent.click(await screen.findByRole('button', { name: 'Editar 01/11/2026' }));
    const day = await screen.findByLabelText('Desde');
    await userEvent.clear(day);
    await userEvent.type(day, '01/03/2024');
    expect(await screen.findByText('Ese día ya tiene otro precio.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  });

  it('warns that adding may replace a price when the list could not be read', async () => {
    failReads = true;
    renderAt('/leche/precios');
    await screen.findByText('No se pudieron cargar los precios de la leche.');
    await userEvent.click(screen.getByRole('button', { name: 'Agregar precio' }));
    expect(
      await screen.findByText(/No se pudo saber si ese día ya tiene un precio/),
    ).toBeInTheDocument();
  });

  it('tells the save went through without waiting for the list to be read again', async () => {
    renderAt('/leche/precios');
    await table();
    await userEvent.click(screen.getByRole('button', { name: 'Agregar precio' }));
    await userEvent.type(await screen.findByLabelText('Precio por litro'), '9');
    const answer = vi.mocked(fetch).getMockImplementation() as typeof fetch;
    vi.mocked(fetch).mockImplementation((input, init) =>
      (input as Request).method === 'GET' ? new Promise(() => {}) : answer(input, init),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Precio de \$9.00 por litro guardado/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the price and says so when the delete fails', async () => {
    refuse = Response.json({ detail: 'boom' }, { status: 500 });
    renderAt('/leche/precios');
    await userEvent.click(await screen.findByRole('button', { name: 'Eliminar 01/11/2026' }));
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Eliminar' }));
    expect(await screen.findByText(/No se pudo guardar/)).toBeInTheDocument();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.queryByText(/eliminado/)).not.toBeInTheDocument();
  });

  it('refuses a price past the API ceiling before sending it', async () => {
    renderAt('/leche/precios');
    await table();
    await userEvent.click(screen.getByRole('button', { name: 'Agregar precio' }));
    await userEvent.type(await screen.findByLabelText('Precio por litro'), '1000000');
    expect(screen.getByText('Máximo $999,999.99')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
  });

  it('says the prices are not on this phone when opened without signal', async () => {
    onlineManager.setOnline(false);
    renderAt('/leche/precios');
    expect(await screen.findByText(/Sin señal, y esto no está guardado/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agregar precio' })).toBeDisabled();
  });

  it('disables every write without signal and says so', async () => {
    renderAt('/leche/precios');
    const edit = await screen.findByRole('button', { name: 'Editar 01/11/2026' });
    onlineManager.setOnline(false);
    await waitFor(() => expect(edit).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Eliminar 01/11/2026' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Agregar precio' })).toBeDisabled();
    expect(
      screen.getByText('Necesitas señal para agregar, editar o eliminar precios.'),
    ).toBeInTheDocument();
  });
});

describe('priceOn', () => {
  it('is the latest price on or before the day, skipping one that starts later', () => {
    expect(priceOn(prices, '2026-10-31')?.id).toBe('p-1');
    expect(priceOn(prices, '2026-11-01')?.id).toBe('p-2');
    expect(priceOn(prices, '2024-02-29')).toBeUndefined();
  });
});
