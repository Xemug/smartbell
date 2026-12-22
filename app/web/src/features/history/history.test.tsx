import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchContext, type ActiveRanchApi, type Permission } from '../../app/useActiveRanch';
import { groupByDay, historyQuery, ranchTime, type HistoryItem } from './api';
import { HistoryPage } from './HistoryPage';

function entry(fields: Partial<HistoryItem> & Pick<HistoryItem, 'id'>): HistoryItem {
  return {
    created_at: '2026-12-20T15:30:00Z',
    day: '2026-12-20',
    category: 'GANADO',
    card: 'A',
    event_key: 'ANIMALS_ADDED',
    text: 'Se dio de alta 1 animal',
    n: 1,
    user: { id: 'u-1', name: 'Roberto Casablancas', photo_url: null, role: 'DUENO' },
    animals: [],
    group: null,
    users: [],
    ranch: null,
    ...fields,
  };
}

let queries: URLSearchParams[];
let items: HistoryItem[];
let nextCursor: string | null;

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

function renderPage(permissions: Permission[] = ['USERS_VIEW']) {
  const ranch: ActiveRanchApi = {
    ranches: [{ id: 'r-1', name: 'Mi rancho' }],
    activeRanch: { id: 'r-1', name: 'Mi rancho' },
    setActiveRanch: vi.fn(),
    can: (permission) => permissions.includes(permission),
    unreadCount: 0,
    userName: 'Ana',
  };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ActiveRanchContext.Provider value={ranch}>
        <MemoryRouter initialEntries={['/historial']}>
          <Routes>
            <Route path="/historial" element={<HistoryPage />} />
            <Route path="*" element={null} />
          </Routes>
          <Where />
        </MemoryRouter>
      </ActiveRanchContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  queries = [];
  items = [];
  nextCursor = null;
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (url.pathname !== '/api/history') return Response.json({}, { status: 404 });
      queries.push(url.searchParams);
      const cursor = url.searchParams.get('cursor');
      return Response.json(
        cursor
          ? {
              items: [entry({ id: 'older', day: '2026-12-18', text: 'Se editó 1 animal' })],
              next_cursor: null,
            }
          : { items, next_cursor: nextCursor },
      );
    }),
  );
});

const lastQuery = () => queries.at(-1) ?? new URLSearchParams();

describe('historyQuery and groupByDay', () => {
  it('sends only the filters that are set, the cow ID trimmed', () => {
    expect(historyQuery({}, null)).toEqual({ limit: 30 });
    expect(
      historyQuery(
        {
          category: 'SALUD',
          role: 'MEDICO',
          from: '2026-12-01',
          to: '2026-12-20',
          animal: ' 003 ',
        },
        'c',
      ),
    ).toEqual({
      limit: 30,
      category: 'SALUD',
      role: 'MEDICO',
      from: '2026-12-01',
      to: '2026-12-20',
      animal: '003',
      cursor: 'c',
    });
    expect(historyQuery({ animal: '   ' }, null)).toEqual({ limit: 30 });
  });

  it('tells the time on the ranch clock, not the browser one', () => {
    // 05:30 UTC on the 21st is 23:30 on the 20th in Mexico City.
    expect(ranchTime('2026-12-21T05:30:00Z')).toBe('23:30');
  });

  it('groups consecutive entries of the same day', () => {
    const days = groupByDay([
      entry({ id: 'a' }),
      entry({ id: 'b' }),
      entry({ id: 'c', day: '2026-12-19' }),
    ]);
    expect(days.map((d) => [d.day, d.items.map((i) => i.id)])).toEqual([
      ['2026-12-20', ['a', 'b']],
      ['2026-12-19', ['c']],
    ]);
  });
});

describe('the Historial page', () => {
  it('lists entries by day and loads older ones', async () => {
    items = [entry({ id: 'new' })];
    nextCursor = 'next';
    renderPage();
    const today = await screen.findByRole('region', { name: /Domingo 20/ });
    expect(within(today).getByText('Se dio de alta 1 animal')).toBeInTheDocument();
    expect(within(today).getByText('Roberto Casablancas')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver más eventos' }));
    const older = await screen.findByRole('region', { name: /Viernes 18/ });
    expect(within(older).getByText('Se editó 1 animal')).toBeInTheDocument();
    expect(lastQuery().get('cursor')).toBe('next');
  });

  it('searches part of a cow ID as you type, and filters by role and event type', async () => {
    renderPage();
    await screen.findByText(/No se encontraron eventos/);
    await userEvent.type(
      screen.getByRole('searchbox', { name: 'Buscar por ID o nombre de vaca' }),
      'tes',
    );
    await waitFor(() => expect(lastQuery().get('animal')).toBe('tes'));

    await userEvent.click(screen.getByRole('button', { name: 'Filtros' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Usuarios a revisar' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Médico' }));
    await waitFor(() => expect(lastQuery().get('role')).toBe('MEDICO'));

    await userEvent.click(screen.getByRole('combobox', { name: 'Tipo de evento' }));
    expect(screen.queryByRole('option', { name: 'De Finanzas' })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('option', { name: 'De Salud' }));
    await waitFor(() => expect(lastQuery().get('category')).toBe('SALUD'));
    expect(lastQuery().get('animal')).toBe('tes');

    await userEvent.clear(
      screen.getByRole('searchbox', { name: 'Buscar por ID o nombre de vaca' }),
    );
    await waitFor(() => expect(lastQuery().get('animal')).toBeNull());
  });

  it('opens a type A card with links to its cows', async () => {
    items = [
      entry({
        id: 'a',
        category: 'SALUD',
        event_key: 'ANIMALS_INJURED',
        text: 'Se accidentaron 2 animales',
        n: 2,
        animals: [
          { id: 'cow-3', control_id: '00003' },
          { id: 'cow-gone', control_id: null },
        ],
      }),
    ];
    renderPage();
    await userEvent.click(
      await screen.findByRole('button', { name: /Se accidentaron 2 animales/ }),
    );
    const card = await screen.findByRole('dialog', { name: 'Evento: Accidente' });
    expect(within(card).getByText('De Salud')).toBeInTheDocument();
    expect(within(card).getByText('Animal eliminado')).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('link', { name: '00003' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/vacas/cow-3');
  });

  it('links a type B card to its group, and a deleted group shows only its name', async () => {
    items = [
      entry({
        id: 'b',
        card: 'B',
        event_key: 'GROUP_EDITED',
        text: 'Se editó el potrero General',
        group: { id: 'g-1', name: 'General' },
      }),
      entry({
        id: 'b2',
        card: 'B',
        event_key: 'GROUP_DELETED',
        text: 'Se eliminó Lote potrero y las vacas se enviaron a potrero Secas',
        group: { id: null, name: 'Secas' },
      }),
    ];
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Se eliminó Lote/ }));
    let card = await screen.findByRole('dialog');
    expect(within(card).getByText('Secas')).toBeInTheDocument();
    expect(within(card).queryByRole('link')).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: /Se editó el potrero General/ }));
    card = await screen.findByRole('dialog', { name: 'Evento: Editar potrero' });
    await userEvent.click(within(card).getByRole('link', { name: 'General' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/grupos/g-1');
  });

  it('lists the users of a type C card, and names the system when nobody did it', async () => {
    items = [
      entry({
        id: 'c',
        card: 'C',
        category: 'USUARIOS',
        event_key: 'USERS_ADDED',
        text: 'Se dieron de alta 2 usuarios',
        n: 2,
        user: null,
        users: [
          { id: 'u-2', name: 'Sebastian Ignacio', photo_url: null, role: 'MEDICO' },
          { id: 'u-3', name: null, photo_url: null, role: null },
        ],
      }),
    ];
    renderPage();
    await userEvent.click(
      await screen.findByRole('button', { name: /Se dieron de alta 2 usuarios/ }),
    );
    const card = await screen.findByRole('dialog', { name: 'Evento: Alta de usuarios' });
    expect(within(card).getByText('Sebastian Ignacio')).toBeInTheDocument();
    expect(within(card).getByText('Usuario eliminado')).toBeInTheDocument();
    expect(within(card).getByText('Smartbell')).toBeInTheDocument();
  });

  it('tells a member without USERS_VIEW and asks for nothing', async () => {
    renderPage([]);
    expect(await screen.findByText(/no tiene permiso/)).toBeInTheDocument();
    expect(queries).toEqual([]);
  });
});
