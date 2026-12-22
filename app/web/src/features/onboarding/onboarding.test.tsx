import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchContext, type ActiveRanchApi } from '../../app/useActiveRanch';
import { FirstCowPage } from './FirstCowPage';

const QUESTION = 'Tengo los números SINIIGA de mis vacas';

let saved: { has_siniiga_numbers: boolean | null; can_edit: boolean };
let current: string;
let patches: unknown[];
let refuse: boolean;
let unreadable: boolean;

const activeRanch = (id: string): ActiveRanchApi => ({
  ranches: [{ id, name: 'Mi rancho' }],
  activeRanch: { id, name: 'Mi rancho' },
  setActiveRanch: vi.fn(),
  can: () => true,
  unreadCount: 0,
  userName: 'Ana',
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (id: string) => (
    <QueryClientProvider client={client}>
      <ActiveRanchContext.Provider value={activeRanch(id)}>
        <MemoryRouter initialEntries={['/primera-vaca']}>
          <Routes>
            <Route path="/primera-vaca" element={<FirstCowPage />} />
            <Route path="/vacas/nueva" element={<p>formulario</p>} />
          </Routes>
        </MemoryRouter>
      </ActiveRanchContext.Provider>
    </QueryClientProvider>
  );
  const view = render(page('r-1'));
  return {
    switchRanch: (id: string) => {
      current = id;
      view.rerender(page(id));
    },
  };
}

const next = async () => userEvent.click(await screen.findByRole('button', { name: 'Continuar' }));

beforeEach(() => {
  saved = { has_siniiga_numbers: null, can_edit: true };
  current = 'r-1';
  patches = [];
  refuse = false;
  unreadable = false;
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.method === 'PATCH') {
      const body = await request.json();
      patches.push(body);
      if (refuse) return Response.json({ detail: 'boom' }, { status: 500 });
      Object.assign(saved, body);
    }
    if (unreadable) return Response.json({ detail: 'boom' }, { status: 500 });
    const id = request.headers.get('X-Ranch-Id') ?? current;
    return Response.json({ id, name: 'Mi rancho', ...saved });
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('the first-cow step', () => {
  it('saves yes, then opens the registration form', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('checkbox', { name: QUESTION }));
    await next();

    expect(await screen.findByText('formulario')).toBeInTheDocument();
    expect(patches).toEqual([{ has_siniiga_numbers: true }]);
  });

  it('saves no when the box is left alone', async () => {
    renderPage();
    await next();

    expect(await screen.findByText('formulario')).toBeInTheDocument();
    expect(patches).toEqual([{ has_siniiga_numbers: false }]);
  });

  it('keeps a yes saved before', async () => {
    saved.has_siniiga_numbers = true;
    renderPage();
    expect(await screen.findByRole('checkbox', { name: QUESTION })).toBeChecked();
    await next();

    expect(await screen.findByText('formulario')).toBeInTheDocument();
    expect(patches).toEqual([]);
  });

  it('saves nothing when the saved answer could not be read', async () => {
    saved.has_siniiga_numbers = true;
    unreadable = true;
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos cargar los datos del rancho.',
    );
    expect(screen.queryByRole('checkbox', { name: QUESTION })).not.toBeInTheDocument();
    await next();

    expect(await screen.findByText('formulario')).toBeInTheDocument();
    expect(patches).toEqual([]);
  });

  it('does not carry a tick over to another ranch', async () => {
    const { switchRanch } = renderPage();
    await userEvent.click(await screen.findByRole('checkbox', { name: QUESTION }));
    expect(screen.getByRole('checkbox', { name: QUESTION })).toBeChecked();

    switchRanch('r-2');

    await waitFor(() => expect(screen.getByRole('checkbox', { name: QUESTION })).not.toBeChecked());
  });

  it('stays, and says so, when the answer could not be saved', async () => {
    refuse = true;
    renderPage();
    await next();

    expect(
      await screen.findByText('No pudimos guardar tu respuesta. Intenta de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('formulario')).not.toBeInTheDocument();
  });

  it('asks nothing of someone who may not edit the ranch', async () => {
    saved.can_edit = false;
    renderPage();
    expect(await screen.findByRole('button', { name: 'Continuar' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: QUESTION })).not.toBeInTheDocument();
    await next();

    expect(await screen.findByText('formulario')).toBeInTheDocument();
    expect(patches).toEqual([]);
  });
});
