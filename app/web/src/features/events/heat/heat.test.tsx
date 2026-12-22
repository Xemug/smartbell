import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { eventBody } from '../../../test/eventBodies';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import type { AnimalDetail } from '../../animals/profile/api';
import { detail } from '../../animals/profile/testData';
import { EventWizard } from '../EventWizard';
import { START, heatPayload, methodsFor, stepTotal, type HeatNode } from './heatTree';

const TODAY = new Date(2026, 10, 26, 9);
let cow: AnimalDetail;
let posts: Array<Record<string, unknown>>;
let created: Array<Record<string, unknown>>;
let bullQueries: URLSearchParams[];

const BULLS = [
  { id: 'b-1', control_id: 'T-01', name: 'Tornado', bull_availability: 'EN_RANCHO' },
  { id: 'b-2', control_id: 'T-02', name: 'Pajilla', bull_availability: 'SEMEN' },
];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  posts = [];
  created = [];
  bullQueries = [];
  cow = detail({
    id: 'a-4',
    control_id: '00004',
    projection: { next_heat: { start: '2026-11-24', end: '2026-11-30' } },
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/api/animals/a-4')
        return Response.json(cow);
      if (request.method === 'GET' && url.pathname === '/api/animals') {
        bullQueries.push(url.searchParams);
        const q = (url.searchParams.get('q') ?? '').toLowerCase();
        const items = BULLS.filter(
          (b) => !q || b.control_id.toLowerCase().includes(q) || b.name.toLowerCase().includes(q),
        );
        return Response.json({ items, total: items.length, page: 1, page_size: 100 });
      }
      if (request.method === 'POST' && url.pathname === '/api/animals') {
        const body = JSON.parse(await request.text()) as Record<string, unknown>;
        created.push(body);
        if (body.control_id === 'T-01')
          return Response.json(
            {
              detail: [
                { loc: ['body', 'control_id'], msg: 'El ID ingresado está repetido', type: 'x' },
              ],
            },
            { status: 409 },
          );
        return Response.json({ ...body, id: 'b-new', kind: 'TORO' }, { status: 201 });
      }
      if (request.method === 'POST' && url.pathname === '/api/animals/a-4/events') {
        posts.push((await eventBody(request)) as Record<string, unknown>);
        return Response.json({ animal: cow, open_alerts: [] }, { status: 201 });
      }
      return Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function renderFlow() {
  const onClose = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <EventWizard animalId="a-4" kind="HEAT" onClose={onClose} />
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

/** Clicks a button once a new step lets it be used (see SETTLE_MS). */
async function press(name: string) {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect(button).toBeEnabled());
  await user().click(button);
}

/** Answers the questions in order, by button name. */
async function answer(...names: string[]) {
  for (const name of names) await press(name);
}

const register = () => press('Registrar diagnóstico');

describe('the heat tree', () => {
  it('builds each outcome payload with only the fields the API allows', () => {
    expect(heatPayload('NOT_OBSERVED', {})).toEqual({ type: 'HEAT', outcome: 'NOT_OBSERVED' });
    expect(heatPayload('VWP', {})).toEqual({ type: 'HEAT', outcome: 'VWP', clean: true });
    expect(heatPayload('NOT_INSEMINATED', { bullId: 'b-1', method: 'IA' })).toEqual({
      type: 'HEAT',
      outcome: 'NOT_INSEMINATED',
      clean: true,
    });
    expect(heatPayload('DIRTY_NOT_MEDICATED', {})).toEqual({
      type: 'HEAT',
      outcome: 'DIRTY_NOT_MEDICATED',
      clean: false,
    });
    expect(heatPayload('INSEMINATED', { bullId: 'b-1', method: 'MONTA' })).toEqual({
      type: 'HEAT',
      outcome: 'INSEMINATED',
      clean: true,
      bull_id: 'b-1',
      method: 'MONTA',
    });
    expect(() => heatPayload('INSEMINATED', {})).toThrow();
    expect(() => heatPayload('DIRTY_MEDICATED', {})).toThrow();
  });

  it('counts the steps as the designs do: 1/4 at the start, 2/2 for no heat, 5 when longer', () => {
    const q = (question: 'clean' | 'inseminated' | 'vwp' | 'treated'): HeatNode => ({
      kind: 'question',
      question,
    });
    expect(stepTotal([START])).toBe(4);
    expect(stepTotal([START, { kind: 'form', outcome: 'NOT_OBSERVED' }])).toBe(2);
    expect(stepTotal([START, q('clean'), q('inseminated'), q('vwp')])).toBe(5);
    expect(stepTotal([START, q('clean'), q('inseminated'), q('vwp'), { kind: 'missedHeat' }])).toBe(
      6,
    );
    expect(stepTotal([START, q('clean'), q('treated'), { kind: 'treatment' }])).toBe(5);
    expect(
      stepTotal([START, q('clean'), q('inseminated'), { kind: 'form', outcome: 'INSEMINATED' }]),
    ).toBe(4);
  });

  it('lets a semen-only bull serve by IA only', () => {
    expect(methodsFor('SEMEN')).toEqual(['IA']);
    expect(methodsFor('AMBOS')).toEqual(['IA', 'MONTA']);
    expect(methodsFor(null)).toEqual(['IA', 'MONTA']);
  });
});

describe('the heat flow', () => {
  it('says the window and that recording moves it, then records ① from "No entró en celo"', async () => {
    const onClose = renderFlow();
    expect(await screen.findByText('¿Quieres confirmar celo?')).toBeVisible();
    expect(screen.getByText(/Próximo celo entre los días 24 al 30 de noviembre/)).toBeVisible();
    expect(screen.getByText(/se calculan sus siguientes días estimados/)).toBeVisible();
    expect(screen.getByText('Paso 1 de 4')).toBeInTheDocument();
    await answer('No entró en celo');
    expect(screen.getByText('Paso 2 de 2')).toBeInTheDocument();
    expect(screen.getByTestId('heat-diagnosis')).toHaveTextContent('No entró en celo');
    expect(screen.getByLabelText('Descripción')).toHaveValue(
      'Se observó que la vaca no entró en celo en el periodo esperado',
    );
    await register();
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toEqual([
      {
        occurred_on: '2026-11-26',
        description: 'Se observó que la vaca no entró en celo en el periodo esperado',
        payload: { type: 'HEAT', outcome: 'NOT_OBSERVED' },
      },
    ]);
  });

  it('records ② in the waiting period', async () => {
    renderFlow();
    await answer('Confirmar', 'Sí', 'No', 'Sí');
    expect(screen.getByTestId('heat-diagnosis')).toHaveTextContent(
      'No se inseminó por periodo de espera',
    );
    await register();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.payload).toEqual({ type: 'HEAT', outcome: 'VWP', clean: true });
  });

  it('warns about the missed heat before recording ③, and Regresar goes back to the question', async () => {
    renderFlow();
    await answer('Confirmar', 'Sí', 'No', 'No');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      'cada celo es una oportunidad para inseminar tus vacas, y no hacerlo representa pérdidas importantes',
    );
    expect(alert).toHaveTextContent(
      'la vaca 00004 tuvo un celo que fue limpio y no la inseminaste',
    );
    await answer('Regresar');
    expect(screen.getByText('¿Se encuentra en periodo de espera voluntario?')).toBeVisible();
    await answer('No', 'Entendido');
    // The description is left for the reason (event-flows 1.13 note): optional, empty.
    const description = screen.getByLabelText('Descripción');
    expect(description).toHaveValue('');
    await user().type(description, 'No había semen disponible');
    await register();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      occurred_on: '2026-11-26',
      description: 'No había semen disponible',
      payload: { type: 'HEAT', outcome: 'NOT_INSEMINATED', clean: true },
    });
  });

  it('records ④ with the treatment, which Regresar keeps', async () => {
    renderFlow();
    await answer('Confirmar', 'No', 'Sí');
    expect(screen.getByText('Paso 4 de 5')).toBeInTheDocument();
    await user().click(screen.getByRole('combobox', { name: /Tipo de tratamiento/ }));
    await user().click(await screen.findByRole('option', { name: 'Antiséptico' }));
    await answer('Continuar');
    expect(screen.getByTestId('heat-diagnosis')).toHaveTextContent('Celo sucio con medicación');
    await answer('Regresar');
    expect(screen.getByRole('combobox', { name: /Tipo de tratamiento/ })).toHaveTextContent(
      'Antiséptico',
    );
    await answer('Continuar');
    // Erasing the description is allowed: it is optional.
    await user().clear(screen.getByLabelText('Descripción'));
    await register();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      occurred_on: '2026-11-26',
      payload: {
        type: 'HEAT',
        outcome: 'DIRTY_MEDICATED',
        clean: false,
        treatment: {
          type: 'ANTISEPTICO',
          presentation: 'INYECCION',
          start_date: '2026-11-26',
          duration_days: 5,
          withdrawal_days: 3,
        },
      },
    });
  });

  it('records ⑤ without a treatment', async () => {
    renderFlow();
    await answer('Confirmar', 'No', 'No');
    await register();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.payload).toEqual({
      type: 'HEAT',
      outcome: 'DIRTY_NOT_MEDICATED',
      clean: false,
    });
  });

  it('records ⑦ with the bull picked from a search and the method', async () => {
    renderFlow();
    await answer('Confirmar', 'Sí', 'Sí');
    expect(screen.getByText('Paso 4 de 4')).toBeInTheDocument();
    // No bull yet: Registrar asks for one instead of saving.
    await register();
    expect(await screen.findByText('Selecciona el toro utilizado')).toBeVisible();
    expect(posts).toEqual([]);

    await user().type(screen.getByRole('searchbox', { name: 'Buscar toro' }), 'torn');
    await waitFor(() => expect(bullQueries.some((q) => q.get('q') === 'torn')).toBe(true));
    expect(bullQueries.every((q) => q.get('kind') === 'TORO')).toBe(true);
    await user().click(screen.getByRole('combobox', { name: /Toro utilizado/ }));
    expect(screen.queryByRole('option', { name: /Pajilla/ })).not.toBeInTheDocument();
    await user().click(await screen.findByRole('option', { name: 'T-01 · Tornado' }));
    await user().click(screen.getByRole('radio', { name: 'Monta natural' }));
    await register();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      occurred_on: '2026-11-26',
      description:
        'Se observó que entrara en celo en el periodo esperado, el celo fue limpio y se inseminó a la vaca',
      payload: {
        type: 'HEAT',
        outcome: 'INSEMINATED',
        clean: true,
        bull_id: 'b-1',
        method: 'MONTA',
      },
    });
  });

  it('only offers IA for a semen-only bull', async () => {
    renderFlow();
    await answer('Confirmar', 'Sí', 'Sí');
    await user().click(await screen.findByRole('radio', { name: 'Monta natural' }));
    await user().click(screen.getByRole('combobox', { name: /Toro utilizado/ }));
    await user().click(await screen.findByRole('option', { name: /T-02 · Pajilla/ }));
    expect(screen.getByRole('radio', { name: 'Monta natural' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Inseminación artificial' })).toBeChecked();
    expect(screen.getByText(/solo está disponible como semen/)).toBeVisible();
  });

  it('adds a bull inline and comes back with him picked and the form as it was', async () => {
    renderFlow();
    await answer('Confirmar', 'Sí', 'Sí');
    const description = screen.getByLabelText('Descripción');
    await user().clear(description);
    await user().type(description, 'Pajilla nueva');
    await answer('Agregar toro');
    const form = screen.getByRole('heading', {
      name: 'Toro utilizado para la inseminación o monta',
    }).parentElement as HTMLElement;
    // Required fields first.
    await user().click(within(form).getByRole('button', { name: 'Registrar toro' }));
    expect(within(form).getAllByText('Este campo es obligatorio')).toHaveLength(2);
    await user().type(within(form).getByLabelText('Nombre'), 'Relámpago');
    await user().type(within(form).getByLabelText(/ID control interno/), 'T-01');
    await user().type(within(form).getByLabelText(/Fecha de nacimiento/), '01/02/2022');
    // The API's refusal lands on its field.
    await user().click(within(form).getByRole('button', { name: 'Registrar toro' }));
    expect(await within(form).findByText('El ID ingresado está repetido')).toBeVisible();
    await user().clear(within(form).getByLabelText(/ID control interno/));
    await user().type(within(form).getByLabelText(/ID control interno/), 'T-09');
    await user().click(within(form).getByRole('button', { name: 'Registrar toro' }));

    expect(await screen.findByRole('combobox', { name: /Toro utilizado/ })).toHaveTextContent(
      'T-09 · Relámpago',
    );
    expect(created.at(-1)).toMatchObject({
      sex: 'MACHO',
      development_stage: 'TORO',
      control_id: 'T-09',
      name: 'Relámpago',
      birth_date: '2022-02-01',
      bull_availability: 'EN_RANCHO',
    });
    expect(screen.getByLabelText('Descripción')).toHaveValue('Pajilla nueva');
    await register();
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.payload).toMatchObject({ bull_id: 'b-new', method: 'IA' });
  });

  it('answers one question per double tap', async () => {
    renderFlow();
    await answer('Confirmar');
    // Sí sits where the next question's Sí appears.
    const yes = screen.getByRole('button', { name: 'Sí' });
    await waitFor(() => expect(yes).toBeEnabled());
    await user().dblClick(yes);
    expect(await screen.findByText('¿La inseminaste?')).toBeVisible();
    expect(screen.getByText('Paso 3 de 4')).toBeInTheDocument();
  });

  it('counts the missed-heat warning as a step of its own', async () => {
    renderFlow();
    await answer('Confirmar', 'Sí', 'No', 'No');
    expect(screen.getByText('Paso 5 de 6')).toBeInTheDocument();
    await answer('Entendido');
    expect(screen.getByText('Paso 6 de 6')).toBeInTheDocument();
  });

  it('asks before leaving once a question was answered', async () => {
    const onClose = renderFlow();
    await answer('Confirmar');
    await answer('Cerrar');
    expect(await screen.findByText('¿Descartar los cambios?')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });
});
