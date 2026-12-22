import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchContext, type ActiveRanchApi, type Permission } from '../../app/useActiveRanch';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { event } from '../animals/profile/testData';
import type { PendingDeletion } from './api';
import { DeletionRequestsPage } from './DeletionRequestsPage';

const APPROVER: Permission[] = ['ANIMALS_VIEW', 'EVENTS_RECORD', 'ANIMALS_DELETE'];

let calls: { method: string; path: string }[];
let routes: Record<string, () => Response>;

function pending(fields: Partial<PendingDeletion> = {}): PendingDeletion {
  return {
    id: 'req-1',
    created_at: '2026-12-20T15:00:00Z',
    requested_by: 'u-2',
    requested_by_name: 'Luis Pérez',
    event: event(
      'ILLNESS',
      { illness: 'MASTITIS' },
      {
        id: 'e-1',
        animal_id: 'a-1',
        occurred_on: '2026-12-18',
        deletion_requested: true,
      },
    ),
    animal_id: 'a-1',
    animal_control_id: '0150',
    animal_kind: 'VAQUILLA',
    ...fields,
  };
}

function renderPage(permissions: Permission[] = APPROVER) {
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
          <MemoryRouter>
            <DeletionRequestsPage />
          </MemoryRouter>
        </ActiveRanchContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls = [];
  routes = {
    'GET /api/deletion-requests': () => Response.json([pending()]),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      calls.push({ method: request.method, path: url.pathname });
      const route = routes[`${request.method} ${url.pathname}`];
      return route ? route() : Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

const posts = () => calls.filter((call) => call.method === 'POST').map((call) => call.path);

describe('the deletion requests', () => {
  it('lists each request: the animal by its kind, the event and who asked', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: 'vaquilla 0150' });
    expect(link).toHaveAttribute('href', '/vacas/a-1');
    const card = link.closest('li') as HTMLElement;
    expect(within(card).getByText(/18\/12\/2026/)).toBeInTheDocument();
    expect(within(card).getByText(/Solicitó Luis Pérez el 20\/12\/2026/)).toBeInTheDocument();
  });

  it('approves after confirming: the event is deleted and the list refreshes', async () => {
    routes['POST /api/deletion-requests/req-1/approve'] = () => {
      routes['GET /api/deletion-requests'] = () => Response.json([]);
      return Response.json({ animal: {}, open_alerts: [] });
    };
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Aprobar' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Aprobar solicitud' });
    expect(within(dialog).getByText(/vaquilla 0150/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sí, eliminar' }));
    expect(await screen.findByText('Evento eliminado')).toBeInTheDocument();
    expect(await screen.findByText('No hay solicitudes pendientes.')).toBeInTheDocument();
    expect(posts()).toEqual(['/api/deletion-requests/req-1/approve']);
  });

  it('rejects after confirming, keeping the event', async () => {
    routes['POST /api/deletion-requests/req-1/reject'] = () =>
      Response.json({ id: 'req-1', status: 'REJECTED' });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Rechazar solicitud' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sí, rechazar' }));
    expect(await screen.findByText('Solicitud rechazada')).toBeInTheDocument();
    expect(posts()).toEqual(['/api/deletion-requests/req-1/reject']);
  });

  it('says so when someone else answered the request first', async () => {
    routes['POST /api/deletion-requests/req-1/reject'] = () =>
      Response.json({ detail: 'request_closed' }, { status: 409 });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Rechazar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, rechazar' }));
    expect(await screen.findByText('Alguien más ya respondió esta solicitud')).toBeInTheDocument();
  });

  it('says there is nothing to decide when no request waits', async () => {
    routes['GET /api/deletion-requests'] = () => Response.json([]);
    renderPage();
    expect(await screen.findByText('No hay solicitudes pendientes.')).toBeInTheDocument();
  });

  it('is closed to a member who may not delete events, without asking the API', async () => {
    renderPage(['ANIMALS_VIEW', 'EVENTS_RECORD']);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(calls).toEqual([]));
  });
});
