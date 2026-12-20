import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { eventBody } from '../../../test/eventBodies';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import type { AnimalDetail } from '../../animals/profile/api';
import { detail } from '../../animals/profile/testData';
import { launcherEntries } from '../eventTypes';
import { EventWizard } from '../EventWizard';
import { hasFlow } from '../flows';
import { EMPTY } from '../diet/dietChange';
import { blocker, pregnancyBodies, type PregnancyForm } from './pregnancyModel';

const TODAY = new Date(2026, 10, 26, 9);
const GENERAL = '00000000-0000-4000-8000-000000000001';
const ALTA = '00000000-0000-4000-8000-000000000002';
const AUTO = '00000000-0000-4000-8000-000000000003';

let cow: AnimalDetail;
let posts: { payload: { type: string } }[];
/** POST number (from 1) that answers 500 once. */
let failPost: number | null;

const group = (id: string, fields: Record<string, unknown>) => ({
  id,
  name: 'Lote',
  description: null,
  type: 'VACA',
  preset: null,
  selection: 'MANUAL',
  animal_count: 0,
  ...fields,
});

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  posts = [];
  failPost = null;
  cow = detail({
    id: 'a-1',
    control_id: '00006',
    repro_state: 'SERVIDA',
    projection: { pregnancy_check: { start: '2026-11-24', end: '2026-11-28' } },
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
      if (request.method === 'GET' && url.pathname === '/api/groups')
        return Response.json([
          group(GENERAL, { name: 'General', type: 'PRESET', preset: 'GENERAL' }),
          group(ALTA, { name: 'Alta producción', type: 'PRESET', preset: 'ALTA_PRODUCCION' }),
          group(AUTO, { name: 'Automático', selection: 'AUTO' }),
        ]);
      if (request.method === 'POST' && url.pathname === '/api/animals/a-1/events') {
        const body = (await eventBody(request)) as { payload: { type: string } };
        if (failPost === posts.length + 1) {
          failPost = null;
          // A refusal: a 5xx or no answer would queue the write instead.
          return Response.json({ detail: 'boom' }, { status: 409 });
        }
        posts.push(body);
        return Response.json({ animal: cow, open_alerts: [] }, { status: 201 });
      }
      return Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function renderFlow(onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <MemoryRouter>
          <EventWizard animalId="a-1" kind="PREGNANCY_CHECK" onClose={onClose} />
        </MemoryRouter>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

const click = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole('button', { name }));

describe('the pregnancy diagnosis model', () => {
  const form: PregnancyForm = {
    result: 'POSITIVE',
    method: 'TACTO',
    date: '2026-11-26',
    description: '  Por tacto  ',
    dietOn: true,
    diet: { ...EMPTY, diet: 'Gestación', dietType: 'Materia Seca', dailyKg: '12.5' },
    groupOn: true,
    groupId: ALTA,
  };

  it('records the check, then the diet and potrero changes', () => {
    expect(pregnancyBodies(form)).toEqual([
      {
        occurred_on: '2026-11-26',
        payload: {
          type: 'PREGNANCY_CHECK',
          method: 'TACTO',
          result: 'POSITIVE',
          description: 'Por tacto',
        },
      },
      {
        occurred_on: '2026-11-26',
        payload: {
          type: 'DIET_CHANGE',
          reason: 'ETAPA_REPRODUCTIVA',
          diet: 'Gestación',
          diet_type: 'Materia Seca',
          daily_kg: 12.5,
          daily_cost: null,
        },
      },
      { occurred_on: '2026-11-26', payload: { type: 'GROUP_CHANGE', to_group_id: ALTA } },
    ]);
  });

  it('never changes diet or potrero on a negative result', () => {
    expect(pregnancyBodies({ ...form, result: 'NEGATIVE' })).toHaveLength(1);
  });

  it('blocks a negative without description and a ticked change without its value', () => {
    expect(blocker(form)).toBeNull();
    expect(blocker({ ...form, description: ' ' })).toBeNull();
    expect(blocker({ ...form, result: 'NEGATIVE', description: ' ' })).toBe('description');
    expect(blocker({ ...form, diet: { ...form.diet, diet: ' ' } })).toBe('diet');
    // The diet's details are optional, as in the diet change form.
    expect(blocker({ ...form, diet: { ...EMPTY, diet: 'Gestación' } })).toBeNull();
    expect(blocker({ ...form, groupId: '' })).toBe('group');
    expect(blocker({ ...form, date: '' })).toBe('date');
  });

  it('turns the Preñez entry on inside the diagnosis window', () => {
    expect(launcherEntries(cow, 'reproduccion', TODAY, hasFlow)[1]).toEqual({
      kind: 'PREGNANCY_CHECK',
      reason: null,
    });
  });
});

describe('Registro de preñez', () => {
  it('records a positive diagnosis with a diet and a potrero change', async () => {
    const onClose = renderFlow();
    expect(await screen.findByRole('dialog', { name: 'Registro de preñez' })).toBeVisible();
    expect(
      await screen.findByText(/está dentro de los días estimados para diagnóstico de/),
    ).toHaveTextContent('La vaca 00006 está dentro');
    await click('Confirmar');
    expect(screen.getByText(/confirmas que/)).toHaveTextContent('sí quedó preñada');
    await click('Ultrasonido');

    expect(screen.getByTestId('pregnancy-diagnosis')).toHaveTextContent('Concepción exitosa');
    expect(screen.getByLabelText('Descripción')).toHaveValue(
      'Se diagnosticó por ultrasonido que la concepción fue exitosa',
    );
    const submit = screen.getByRole('button', { name: 'Registrar diagnóstico' });
    expect(submit).toBeEnabled();

    // A ticked box needs its value before the form can be saved.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Dieta' }));
    expect(submit).toBeDisabled();
    expect(screen.getByText('Este campo es obligatorio')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Descripción nueva dieta/), 'Gestación');
    expect(submit).toBeEnabled();
    await userEvent.type(screen.getByLabelText('Tipo de dieta'), 'Materia Seca');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Potrero' }));
    expect(submit).toBeDisabled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Nuevo potrero' }));
    // She is in General (no group); AUTO potreros pick their own cows.
    expect(screen.getByRole('option', { name: 'General (actual)' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.queryByRole('option', { name: 'Automático' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'Alta producción' }));
    await userEvent.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toEqual([
      {
        occurred_on: '2026-11-26',
        payload: {
          type: 'PREGNANCY_CHECK',
          method: 'ULTRASONIDO',
          result: 'POSITIVE',
          description: 'Se diagnosticó por ultrasonido que la concepción fue exitosa',
        },
      },
      {
        occurred_on: '2026-11-26',
        payload: {
          type: 'DIET_CHANGE',
          reason: 'ETAPA_REPRODUCTIVA',
          diet: 'Gestación',
          diet_type: 'Materia Seca',
          daily_kg: null,
          daily_cost: null,
        },
      },
      { occurred_on: '2026-11-26', payload: { type: 'GROUP_CHANGE', to_group_id: ALTA } },
    ]);
    expect(screen.getByText('Preñez registrada')).toBeInTheDocument();
  });

  it('blocks a negative diagnosis without a description', async () => {
    const onClose = renderFlow();
    await click('No está preñada');
    expect(screen.getByText(/confirmas que/)).toHaveTextContent('no quedó preñada');
    await click('Tacto');

    expect(screen.getByTestId('pregnancy-diagnosis')).toHaveTextContent('Concepción no exitosa');
    // No diet or potrero changes for a negative result.
    expect(screen.queryByRole('checkbox', { name: 'Dieta' })).not.toBeInTheDocument();
    const description = screen.getByLabelText(/Descripción/);
    expect(description).toHaveValue('Se diagnosticó por tacto que no se logró la concepción');
    await userEvent.clear(description);
    const submit = screen.getByRole('button', { name: 'Registrar diagnóstico' });
    expect(submit).toBeDisabled();
    expect(
      screen.getByText('Describe cómo se diagnosticó que no quedó preñada'),
    ).toBeInTheDocument();

    await userEvent.type(description, 'Sin vesícula al tacto');
    await userEvent.click(submit);
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toEqual([
      {
        occurred_on: '2026-11-26',
        payload: {
          type: 'PREGNANCY_CHECK',
          method: 'TACTO',
          result: 'NEGATIVE',
          description: 'Sin vesícula al tacto',
        },
      },
    ]);
  });

  it('keeps an edited description when going back to change the method', async () => {
    renderFlow();
    await click('Confirmar');
    await click('Tacto');
    const description = screen.getByLabelText('Descripción');
    await userEvent.clear(description);
    await userEvent.type(description, 'Mi nota');
    await click('Regresar');
    await click('Ultrasonido');
    expect(screen.getByLabelText('Descripción')).toHaveValue('Mi nota');
  });

  it('counts a check whose diet change failed as recorded, and says so', async () => {
    const onClose = renderFlow();
    await click('Confirmar');
    await click('Tacto');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Dieta' }));
    await userEvent.type(screen.getByLabelText(/Descripción nueva dieta/), 'Gestación');
    failPost = 2;
    await click('Registrar diagnóstico');
    // The check is on the server and the change was refused, so the form closes.
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts.map((p) => p.payload.type)).toEqual(['PREGNANCY_CHECK']);
    expect(
      screen.getByText(
        'Preñez registrada, pero no se guardaron los cambios de dieta o potrero. Regístralos desde su perfil.',
      ),
    ).toBeInTheDocument();
  });

  it('keeps the form open when the check itself fails', async () => {
    const onClose = renderFlow();
    await click('No está preñada');
    await click('Tacto');
    failPost = 1;
    await click('Registrar diagnóstico');
    expect(
      await screen.findByText('No se pudo registrar: el servidor no lo aceptó'),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await click('Registrar diagnóstico');
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toHaveLength(1);
  });

  it('rewrites an edited description when the result flips', async () => {
    renderFlow();
    await click('Confirmar');
    await click('Tacto');
    await userEvent.type(screen.getByLabelText('Descripción'), ', 45 días');
    await click('Regresar');
    await click('Regresar');
    await click('No está preñada');
    await click('Tacto');
    expect(screen.getByLabelText(/Descripción/)).toHaveValue(
      'Se diagnosticó por tacto que no se logró la concepción',
    );
  });
});
