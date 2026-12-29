import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { eventBody } from '../../../test/eventBodies';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveRanchProvider } from '../../../app/ActiveRanchProvider';
import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import type { AnimalDetail, AnimalEvent } from '../../animals/profile/api';
import { eventLabel, profileBanners } from '../../animals/profile/profileFacts';
import { detail, event } from '../../animals/profile/testData';
import { AuthContext, type AuthApi } from '../../auth/useAuth';
import { EventWizard } from '../EventWizard';
import type { EventKind } from '../eventTypes';
import { abortionBody, newAbortionDraft, previewLoss, withKind } from './abortion';

const TODAY = new Date(2026, 10, 26, 9);
const NEXT_HEAT = { start: '2026-12-14', end: '2026-12-20' };

let cow: AnimalDetail;
let after: AnimalDetail;
let loss: string | null;
let posts: Record<string, unknown>[];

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
            permissions: ['ANIMALS_VIEW', 'EVENTS_RECORD'],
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

function renderFlow(kind: EventKind = 'ABORTION') {
  const onClose = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <AuthContext.Provider value={auth()}>
          <MemoryRouter>
            <ActiveRanchProvider>
              <EventWizard animalId="a-1" kind={kind} onClose={onClose} />
            </ActiveRanchProvider>
          </MemoryRouter>
        </AuthContext.Provider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

async function choose(u: ReturnType<typeof user>, label: RegExp, option: string) {
  await u.click(screen.getByRole('combobox', { name: label }));
  await u.click(await screen.findByRole('option', { name: option }));
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  posts = [];
  loss = 'ABORTION';
  // 00002, served on 2026-08-01: 117 days on, an abortion.
  cow = detail({
    id: 'a-1',
    control_id: '00002',
    repro_state: 'GESTANTE',
    last_service_date: '2026-08-01',
    projection: { calving: { start: '2027-05-08', end: '2027-05-14' } },
  });
  after = detail({ ...cow, repro_state: 'ABIERTA', projection: { next_heat: NEXT_HEAT } });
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
      if (request.method === 'GET' && url.pathname === '/api/groups') return Response.json([]);
      if (request.method === 'POST' && url.pathname === '/api/animals/a-1/events') {
        posts.push(await eventBody(request));
        return Response.json(
          { animal: after, open_alerts: [], derived: { loss }, event: {} },
          { status: 201 },
        );
      }
      return Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the abortion model', () => {
  it('previews the class the API records, by the days since her service', () => {
    const served = (repro_state: AnimalDetail['repro_state']) => ({
      repro_state,
      last_service_date: '2026-08-01',
    });
    expect(previewLoss(served('SERVIDA'), '2026-08-31')).toEqual({
      loss: 'EARLY_EMBRYONIC_DEATH',
      days: 30,
    });
    expect(previewLoss(served('SERVIDA'), '2026-09-11')?.loss).toBe('EARLY_EMBRYONIC_DEATH'); // 41
    expect(previewLoss(served('SERVIDA'), '2026-09-12')).toEqual({ loss: 'ABORTION', days: 42 });
    expect(previewLoss(served('GESTANTE'), '2027-04-17')).toEqual({ loss: 'ABORTION', days: 259 });
    expect(previewLoss(served('SECA'), '2027-04-18')).toEqual({ loss: 'CALVING', days: 260 });
    // Not served, or no service date: the API keeps it an abortion, so nothing to explain.
    expect(previewLoss(served('ABIERTA'), '2026-08-31')).toBeNull();
    expect(previewLoss({ repro_state: 'GESTANTE', last_service_date: null }, '2026-08-31')).toBe(
      null,
    );
  });

  it('builds the body once the cause, and for an illness the illness, are chosen', () => {
    const draft = newAbortionDraft('2026-11-26');
    expect(abortionBody(draft, '')).toBeNull();
    expect(abortionBody(withKind(draft, 'NATURAL'), '')).toBeNull(); // No cause yet.
    const induced = withKind(draft, 'INDUCIDO');
    expect(induced.cause).toBe('ACCIDENTE'); // Preselected, as designed.
    expect(abortionBody(induced, ' Golpe ')).toEqual({
      occurred_on: '2026-11-26',
      description: 'Golpe',
      payload: { type: 'ABORTION', kind: 'INDUCIDO', cause: 'ACCIDENTE', illness: null },
    });
    const ill = { ...induced, cause: 'ENFERMEDAD' as const };
    expect(abortionBody(ill, '')).toBeNull();
    expect(abortionBody({ ...ill, illness: 'BRUCELOSIS' }, '')?.payload).toEqual({
      type: 'ABORTION',
      kind: 'INDUCIDO',
      cause: 'ENFERMEDAD',
      illness: 'BRUCELOSIS',
    });
  });

  it('labels a reclassified loss in the bitácora by the API class', () => {
    const lost = (value: AnimalEvent['loss']) =>
      eventLabel(event('ABORTION', { kind: 'NATURAL' }, { loss: value }));
    expect(lost('EARLY_EMBRYONIC_DEATH')).toEqual({ key: 'loss.EARLY_EMBRYONIC_DEATH' });
    expect(lost('CALVING')).toEqual({ key: 'loss.CALVING' });
    expect(lost('ABORTION')).toEqual({ key: 'abortion.NATURAL' });
    expect(lost(null)).toEqual({ key: 'abortion.NATURAL' });
  });
});

describe('AbortionFlow', () => {
  it('records a natural abortion with its cause, and her next heat shows', async () => {
    const u = user();
    const onClose = renderFlow();
    expect(await screen.findByRole('dialog', { name: 'Registro de aborto' })).toBeVisible();
    expect(await screen.findByText('Estás registrando un aborto de la vaca 00002.')).toBeVisible();
    const submit = screen.getByRole('button', { name: 'Registrar aborto' });
    expect(submit).toBeDisabled();
    await u.click(screen.getByRole('radio', { name: 'Natural' }));
    expect(submit).toBeDisabled();
    await choose(u, /Selecciona la causa/, 'Hormonal');
    expect(screen.getByDisplayValue('Se diagnosticó un aborto natural de causa hormonal')).toBe(
      screen.getByRole('textbox', { name: 'Descripción' }),
    );
    // 117 days since her service: an abortion, nothing to explain.
    expect(screen.queryByText(/Se registrará como/)).toBeNull();
    await u.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toEqual([
      {
        occurred_on: '2026-11-26',
        description: 'Se diagnosticó un aborto natural de causa hormonal',
        payload: { type: 'ABORTION', kind: 'NATURAL', cause: 'HORMONAL', illness: null },
      },
    ]);
    expect(await screen.findByText('Aborto registrado')).toBeVisible();
    expect(profileBanners(after, TODAY).map((banner) => banner.key)).toContain('heat');
  });

  it('needs the illness for an abortion induced by illness', async () => {
    const u = user();
    renderFlow();
    await u.click(await screen.findByRole('radio', { name: 'Inducido' }));
    expect(
      screen.getByDisplayValue('Se diagnosticó un aborto inducido por accidente'),
    ).toBeVisible();
    await choose(u, /Selecciona la causa/, 'Enfermedad');
    const submit = screen.getByRole('button', { name: 'Registrar aborto' });
    expect(submit).toBeDisabled();
    await choose(u, /Enfermedad causa de aborto/, 'Brucelosis');
    await u.click(submit);

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      description: 'Se diagnosticó un aborto inducido por enfermedad',
      payload: { type: 'ABORTION', kind: 'INDUCIDO', cause: 'ENFERMEDAD', illness: 'BRUCELOSIS' },
    });
  });

  it('explains that a loss at 30 days is recorded as an early embryonic death', async () => {
    cow = detail({ ...cow, repro_state: 'SERVIDA', last_service_date: '2026-10-27' });
    loss = 'EARLY_EMBRYONIC_DEATH';
    const u = user();
    renderFlow();
    expect(await screen.findByText('Se registrará como muerte embrionaria temprana')).toBeVisible();
    expect(
      screen.getByText(/Han pasado 30 días desde su servicio\. Una pérdida antes de los 42 días/),
    ).toBeVisible();
    expect(screen.getByText(/la vaca queda abierta/)).toBeVisible();
    await u.click(screen.getByRole('radio', { name: 'Natural' }));
    await choose(u, /Selecciona la causa/, 'Reabsorción embrionaria');
    await u.click(screen.getByRole('button', { name: 'Registrar aborto' }));

    expect(await screen.findByText('Muerte embrionaria temprana registrada')).toBeVisible();
    expect(posts[0]).toMatchObject({ payload: { type: 'ABORTION', cause: 'REABSORCION' } });
  });

  it('names a heifer as such and explains a late loss as a calving anticipado', async () => {
    cow = detail({
      ...cow,
      kind: 'VAQUILLA',
      repro_state: 'GESTANTE',
      last_service_date: '2026-03-01',
    });
    renderFlow();
    expect(await screen.findByText('Se registrará como parto anticipado')).toBeVisible();
    expect(screen.getByText(/la vaquilla inicia una nueva lactancia/)).toBeVisible();
    expect(screen.getByText('Estás registrando un aborto de la vaquilla 00002.')).toBeVisible();
  });

  it('is the calving flow\'s "No, abortó" branch, and Regresar goes back to it', async () => {
    const u = user();
    const onClose = renderFlow('CALVING');
    await u.click(await screen.findByRole('button', { name: 'Sí' }));
    await u.click(screen.getByRole('radio', { name: 'No, abortó' }));
    await u.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(
      screen.getByText('Estás confirmando que el parto de la vaca 00002 fue un aborto.'),
    ).toBeVisible();
    expect(screen.getByRole('heading', { name: '¿Cómo sucedió el aborto?' })).toBeVisible();
    await u.click(screen.getByRole('button', { name: 'Regresar' }));
    expect(screen.getByRole('radio', { name: 'No, abortó' })).toBeChecked();
    await u.click(screen.getByRole('button', { name: /Continuar/ }));
    await u.click(screen.getByRole('radio', { name: 'Inducido' }));
    // With the form filled, Regresar asks before dropping it.
    await u.click(screen.getByRole('button', { name: 'Regresar' }));
    expect(await screen.findByRole('alertdialog')).toBeVisible();
    await u.keyboard('{Escape}');
    await u.click(screen.getByRole('button', { name: 'Registrar aborto' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts[0]).toMatchObject({
      payload: { type: 'ABORTION', kind: 'INDUCIDO', cause: 'ACCIDENTE' },
    });
    expect(await screen.findByText('Aborto registrado')).toBeVisible();
  });
});
