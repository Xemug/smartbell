import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { eventBody } from '../../../test/eventBodies';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchProvider } from '../../../app/ActiveRanchProvider';
import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import type { AnimalDetail } from '../../animals/profile/api';
import { profileBanners } from '../../animals/profile/profileFacts';
import { EventDetailDialog } from '../../animals/profile/EventDetailDialog';
import { detail, event } from '../../animals/profile/testData';
import { AuthContext, type AuthApi } from '../../auth/useAuth';
import { windowReason } from '../eventTypes';
import { EventWizard } from '../EventWizard';
import { calfInitial, newCalfPath, previewTiming } from './calving';

const TODAY = new Date(2026, 10, 26, 9);
// The window of a calving due today, ±3 days (fixture cow 00005).
const WINDOW = { start: '2026-11-23', end: '2026-11-29' };

let cow: AnimalDetail;
let posts: { path: string; body: Record<string, unknown> }[];
let failCalving: boolean;

function auth(): AuthApi {
  return {
    state: {
      status: 'signedIn',
      account: {
        user: { id: 'u-1', first_name: 'Ana', last_name: null, email: 'a@b.c', phone: null },
        ranches: [
          {
            id: 'ranch-1',
            name: 'Rancho',
            role: 'DUENO',
            permissions: ['ANIMALS_VIEW', 'ANIMALS_CREATE', 'EVENTS_RECORD'],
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
  } as unknown as AuthApi;
}

function renderFlow(onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <AuthContext.Provider value={auth()}>
          <MemoryRouter>
            <ActiveRanchProvider>
              <EventWizard animalId="a-1" kind="CALVING" onClose={onClose} />
            </ActiveRanchProvider>
          </MemoryRouter>
        </AuthContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  posts = [];
  failCalving = false;
  cow = detail({
    id: 'a-1',
    control_id: '00005',
    repro_state: 'SECA',
    lactation_state: 'SECA',
    lactation_number: 3,
    projection: { calving: WINDOW, service_bull_id: 'b-1' },
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/api/animals/a-1')
        return Response.json(cow);
      if (request.method === 'GET' && url.pathname === '/api/animals/b-1')
        return Response.json(
          detail({ id: 'b-1', sex: 'MACHO', kind: 'TORO', control_id: 'Toro 7' }),
        );
      if (request.method === 'GET' && url.pathname === '/api/animals/c-1')
        return Response.json(detail({ id: 'c-1', kind: 'VAQUILLA', control_id: 'CRIA5' }));
      if (request.method === 'GET' && url.pathname === '/api/groups') return Response.json([]);
      if (request.method === 'POST') {
        posts.push({
          path: url.pathname,
          body: url.pathname.endsWith('/events')
            ? await eventBody(request)
            : JSON.parse(await request.text()),
        });
        if (url.pathname === '/api/animals')
          return Response.json(
            { ...detail({ id: 'c-1', kind: 'VAQUILLA', control_id: '00099' }), created_ids: [] },
            { status: 201 },
          );
        if (failCalving) return Response.json({ detail: 'boom' }, { status: 409 });
        return Response.json({ animal: cow, open_alerts: [] }, { status: 201 });
      }
      return Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const calvings = () => posts.filter((post) => post.path === '/api/animals/a-1/events');
const calves = () => posts.filter((post) => post.path === '/api/animals');

async function toCalfStep(choice: string | RegExp = 'Sí') {
  await userEvent.click(await screen.findByRole('button', { name: 'Sí' }));
  await userEvent.click(screen.getByRole('radio', { name: choice }));
  await userEvent.click(screen.getByRole('button', { name: /Continuar/ }));
  await userEvent.click(screen.getByRole('button', { name: /Continuar/ }));
  await screen.findByRole('heading', { name: 'Registra tu vaquilla recién nacida' });
}

describe('the calving model', () => {
  it('previews the timing the API computes: before, inside or after the window', () => {
    expect(previewTiming(WINDOW, '2026-11-26')).toBe('ESPERADO'); // 00005
    expect(previewTiming(WINDOW, '2026-11-23')).toBe('ESPERADO');
    expect(previewTiming(WINDOW, '2026-11-16')).toBe('ANTICIPADO'); // 00007, 10 days early
    expect(previewTiming(WINDOW, '2026-12-05')).toBe('RETRASADO'); // 00002, past due
    expect(previewTiming(null, '2026-11-26')).toBe('ESPERADO');
  });

  it('keeps Parto open before and after its window, but not without a pregnancy', () => {
    const at = (iso: string) => new Date(`${iso}T09:00:00`);
    expect(windowReason(cow.projection, 'CALVING', at('2026-11-16'))).toBeNull();
    expect(windowReason(cow.projection, 'CALVING', at('2026-12-05'))).toBeNull();
    expect(windowReason(detail().projection, 'CALVING', TODAY)).toEqual({ key: 'noWindow' });
    // Pregnant from a service with no date: no window, but she can still calve.
    expect(windowReason(detail().projection, 'CALVING', TODAY, 'GESTANTE')).toBeNull();
    expect(windowReason(detail().projection, 'CALVING', TODAY, 'SECA')).toBeNull();
  });

  it('prefills the calf from her dam, the calving date and the service bull', () => {
    const bull = { id: 'b-1', control_id: 'Toro 7' };
    expect(calfInitial(cow, '2026-11-26', bull)).toEqual({
      values: { sex: 'HEMBRA', birthDate: '2026-11-26', breed: 'HOLSTEIN' },
      dam: { kind: 'existing', id: 'a-1', controlId: '00005' },
      sire: { kind: 'existing', id: 'b-1', controlId: 'Toro 7' },
    });
    expect(calfInitial(cow, '2026-11-26', null).sire).toBeNull();
    expect(newCalfPath('a-1')).toBe('/vacas/nueva?madre=a-1');
    expect(newCalfPath('a-1', '2025-10-26')).toBe('/vacas/nueva?madre=a-1&parto=2025-10-26');
  });

  it('asks the profile to register each skipped calf, newest calving first', () => {
    const pending = detail({ projection: { pending_calvings: ['2025-10-26', '2026-11-26'] } });
    const calves = profileBanners(pending, TODAY).filter((banner) => banner.key === 'calfPending');
    expect(calves.map((banner) => banner.calvedOn)).toEqual(['2026-11-26', '2025-10-26']);
    expect(calves.map((banner) => banner.params.date)).toEqual([
      '26 de noviembre de 2026',
      '26 de octubre de 2025',
    ]);
    expect(profileBanners(detail(), TODAY).map((banner) => banner.key)).not.toContain(
      'calfPending',
    );
  });
});

describe('CalvingFlow', () => {
  it('is titled "Registro de parto" and only reminds when the user backs out', async () => {
    const onClose = renderFlow();
    expect(await screen.findByRole('dialog', { name: 'Registro de parto' })).toBeVisible();
    expect(await screen.findByText('Estás confirmando el parto de la vaca 00005.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Regresar' }));
    expect(
      await screen.findByText(/mantener registros precisos hará que tu rancho sea más rentable/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Entendido' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(false));
    expect(posts).toEqual([]);
  });

  it('records an early calving, labels it anticipado and registers the calf from her dam', async () => {
    cow = detail({
      ...cow,
      projection: { ...cow.projection, calving: { start: '2026-12-03', end: '2026-12-09' } },
    });
    const onClose = renderFlow();
    await userEvent.click(await screen.findByRole('button', { name: 'Sí' }));
    expect(screen.getByRole('radio', { name: 'No, abortó' })).toBeEnabled();
    await userEvent.click(screen.getByRole('radio', { name: 'Sí, antes de lo esperado' }));
    await userEvent.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(screen.getByDisplayValue('Parto exitoso anticipado')).toBeVisible();
    expect(
      screen.getByDisplayValue('La vaca entró en labor de parto antes de la fecha esperada.'),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Continuar/ }));

    expect(await screen.findByRole('button', { name: 'Madre: 00005' })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Padre: Toro 7' })).toBeVisible();
    await userEvent.type(screen.getByLabelText(/Nombre o Número interno/), '00099');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar vaquilla' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(calves()[0]?.body).toMatchObject({
      sex: 'HEMBRA',
      control_id: '00099',
      birth_date: '2026-11-26',
      dam_id: 'a-1',
      sire_id: 'b-1',
      dam_status: 'VIVA',
    });
    expect(calvings()[0]?.body).toEqual({
      occurred_on: '2026-11-26',
      description: 'La vaca entró en labor de parto antes de la fecha esperada.',
      payload: { type: 'CALVING', calf_registered: true, calf_animal_id: 'c-1' },
    });
    expect(await screen.findByText('Parto registrado')).toBeVisible();
  });

  it('keeps the sire the user cleared, even when the form re-renders', async () => {
    renderFlow();
    await toCalfStep('Sí');
    await userEvent.click(await screen.findByRole('button', { name: 'Padre: Toro 7' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Quitar' }));
    await screen.findByRole('button', { name: 'Padre' });
    // A refetch re-renders the flow with a fresh prefill object.
    window.dispatchEvent(new Event('focus'));
    await userEvent.type(screen.getByLabelText(/Nombre o Número interno/), '00099');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar vaquilla' }));
    await waitFor(() => expect(calves()).toHaveLength(1));
    expect(calves()[0]?.body).not.toHaveProperty('sire_id', 'b-1');
  });

  it('"Registrar después" records the calving without a calf', async () => {
    const onClose = renderFlow();
    await toCalfStep('Sí');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar después' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(calves()).toEqual([]);
    expect(calvings()[0]?.body).toMatchObject({
      payload: { type: 'CALVING', calf_registered: false, calf_animal_id: null },
    });
  });

  it('retries a failed calving save without registering the calf twice', async () => {
    failCalving = true;
    const onClose = renderFlow();
    await toCalfStep('Sí');
    await userEvent.type(screen.getByLabelText(/Nombre o Número interno/), '00099');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar vaquilla' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Guardar parto' }));
    await waitFor(() => expect(calvings()).toHaveLength(2));
    failCalving = false;
    await userEvent.click(await screen.findByRole('button', { name: 'Guardar parto' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(calves()).toHaveLength(1);
  });
});

describe('a calving in the bitácora', () => {
  it('names the calf registered from it, linked to her profile', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <SnackbarProvider>
          <AuthContext.Provider value={auth()}>
            <MemoryRouter>
              <ActiveRanchProvider>
                <EventDetailDialog
                  animal={cow}
                  event={event('CALVING', {
                    timing: 'ESPERADO',
                    calf_registered: true,
                    calf_animal_id: 'c-1',
                  })}
                  onClose={vi.fn()}
                />
              </ActiveRanchProvider>
            </MemoryRouter>
          </AuthContext.Provider>
        </SnackbarProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Cría registrada')).toBeVisible();
    expect(await screen.findByRole('link', { name: 'CRIA5' })).toHaveAttribute(
      'href',
      '/vacas/c-1',
    );
  });
});
