import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchContext, type ActiveRanchApi } from '../../app/useActiveRanch';
import { FirstCowPage } from './FirstCowPage';

const QUESTION = 'Tengo los números SINIIGA de mis vacas';

let saved: { has_siniiga_numbers: boolean | null; can_edit: boolean };
let patches: unknown[];
let refuse: boolean;

const activeRanch: ActiveRanchApi = {
  ranches: [{ id: 'r-1', name: 'Mi rancho' }],
  activeRanch: { id: 'r-1', name: 'Mi rancho' },
  setActiveRanch: vi.fn(),
  can: () => true,
  unreadCount: 0,
  userName: 'Ana',
};

function renderPage() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ActiveRanchContext.Provider value={activeRanch}>
        <MemoryRouter initialEntries={['/primera-vaca']}>
          <Routes>
            <Route path="/primera-vaca" element={<FirstCowPage />} />
            <Route path="/vacas/nueva" element={<p>formulario</p>} />
          </Routes>
        </MemoryRouter>
      </ActiveRanchContext.Provider>
    </QueryClientProvider>,
  );
}

const next = async () => {
  const button = screen.getByRole('button', { name: 'Continuar' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
};

beforeEach(() => {
  saved = { has_siniiga_numbers: null, can_edit: true };
  patches = [];
  refuse = false;
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.method === 'PATCH') {
      const body = await request.json();
      patches.push(body);
      if (refuse) return Response.json({ detail: 'boom' }, { status: 500 });
      Object.assign(saved, body);
    }
    return Response.json({ id: 'r-1', name: 'Mi rancho', ...saved });
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('the first-cow step', () => {
  it('saves yes, then opens the registration form', async () => {
    renderPage();
    const box = screen.getByRole('checkbox', { name: QUESTION });
    await waitFor(() => expect(box).toBeEnabled());
    await userEvent.click(box);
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
    await waitFor(() => expect(screen.getByRole('checkbox', { name: QUESTION })).toBeChecked());
    await next();

    expect(await screen.findByText('formulario')).toBeInTheDocument();
    expect(patches).toEqual([{ has_siniiga_numbers: true }]);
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
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: QUESTION })).not.toBeInTheDocument(),
    );
    await next();

    expect(await screen.findByText('formulario')).toBeInTheDocument();
    expect(patches).toEqual([]);
  });
});
