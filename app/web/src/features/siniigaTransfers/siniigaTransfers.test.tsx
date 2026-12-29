import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchContext, type ActiveRanchApi, type Permission } from '../../app/useActiveRanch';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import type { IncomingTransfer } from './api';
import { SiniigaTransfersPage } from './SiniigaTransfersPage';

const OWNER: Permission[] = ['ANIMALS_VIEW', 'ANIMALS_DELETE', 'SINIIGA'];
const LIST = 'GET /api/siniiga-transfers';
const CONFIRM = 'POST /api/siniiga-transfers/req-1/confirm';
const DECLINE = 'POST /api/siniiga-transfers/req-1/decline';

let calls: { key: string; body: unknown }[];
let routes: Record<string, () => Response>;

const incoming: IncomingTransfer = {
  id: 'req-1',
  ranch_name: 'El Comprador',
  sale_date: '2026-10-20',
  note: 'Lote de octubre',
  animal_id: 'a-1',
  animal_control_id: '0150',
  animal_kind: 'VAQUILLA',
  siniiga: 'MX-00-14-1234-5678',
};
const answered = () => {
  routes[LIST] = () => Response.json([]);
  return new Response(null, { status: 204 });
};

function renderPage(permissions: Permission[] = OWNER) {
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
            <SiniigaTransfersPage />
          </MemoryRouter>
        </ActiveRanchContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls = [];
  routes = { [LIST]: () => Response.json([incoming]) };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const key = `${request.method} ${new URL(request.url).pathname}`;
      const text = await request.text();
      calls.push({ key, body: text ? JSON.parse(text) : null });
      return routes[key]?.() ?? Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

describe('the SINIIGA requests of the ranch that holds the number', () => {
  it('shows who says they bought which animal, when, and their note', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: 'vaquilla 0150' });
    expect(link).toHaveAttribute('href', '/vacas/a-1');
    const card = link.closest('li') as HTMLElement;
    expect(
      within(card).getByText('El Comprador dice que lo compró el 20/10/2026'),
    ).toBeInTheDocument();
    expect(within(card).getByText('Nota: Lote de octubre')).toBeInTheDocument();
  });

  it('says "otro rancho" for one that was never named', async () => {
    routes[LIST] = () => Response.json([{ ...incoming, ranch_name: null }]);
    renderPage();
    expect(
      await screen.findByText('Otro rancho dice que lo compró el 20/10/2026'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar venta' }));
    expect(await screen.findByText(/su SINIIGA pasará a otro rancho/)).toBeInTheDocument();
  });

  it('confirms the sale on the date the seller corrects', async () => {
    routes[CONFIRM] = answered;
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar venta' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirmar venta' });
    const date = within(dialog).getByRole('textbox', { name: /Fecha de venta/ });
    expect(date).toHaveValue('20/10/2026');
    await userEvent.clear(date);
    expect(within(dialog).getByRole('button', { name: 'Sí, dar de baja' })).toBeDisabled();
    await userEvent.type(date, '15102026');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sí, dar de baja' }));

    expect(await screen.findByText('No hay solicitudes pendientes.')).toBeInTheDocument();
    expect(calls.find((c) => c.key === CONFIRM)?.body).toEqual({ sale_date: '2026-10-15' });
  });

  it('keeps the dialog open on a date the API refuses', async () => {
    const msg = 'La fecha no puede ser anterior al nacimiento';
    routes[CONFIRM] = () =>
      Response.json(
        { detail: [{ loc: ['body', 'sale_date'], type: 'date_before_birth', msg }] },
        { status: 422 },
      );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Confirmar venta' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirmar venta' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sí, dar de baja' }));
    expect(await within(dialog).findByText(msg)).toBeInTheDocument();
  });

  it('declines after asking', async () => {
    routes[DECLINE] = answered;
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'No lo vendí' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'No lo vendí' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Sí, rechazar' }));
    expect(await screen.findByText('Solicitud rechazada')).toBeInTheDocument();
    expect(calls.some((c) => c.key === DECLINE)).toBe(true);
  });

  it('says so when the request was already answered', async () => {
    routes[DECLINE] = () => Response.json({ detail: 'request_closed' }, { status: 409 });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'No lo vendí' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sí, rechazar' }));
    expect(await screen.findByText('Esta solicitud ya se respondió')).toBeInTheDocument();
  });

  it('is for the Dueño only', async () => {
    renderPage(['ANIMALS_VIEW', 'ANIMALS_DELETE']);
    await waitFor(() => expect(screen.queryByRole('list')).not.toBeInTheDocument());
    expect(calls).toEqual([]);
  });
});
