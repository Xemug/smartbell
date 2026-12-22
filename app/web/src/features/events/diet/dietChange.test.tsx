import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { eventBody } from '../../../test/eventBodies';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import { detail } from '../../animals/profile/testData';
import { launcherEntries } from '../eventTypes';
import { EventWizard } from '../EventWizard';
import { hasFlow } from '../flows';
import {
  dietChangeBody,
  dietValuesOf,
  isDirty,
  stepOneErrors,
  type DietChangeValues,
} from './dietChange';

const TODAY = new Date(2026, 10, 26, 9);
let posts: unknown[];
let birthDate: string;

const filled: DietChangeValues = {
  since: '2026-11-20',
  reason: 'ETAPA_REPRODUCTIVA',
  diet: '  Materia seca alta en fibra ',
  dietType: '',
  dailyKg: '',
  dailyCost: '',
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  posts = [];
  birthDate = '2024-01-10';
  const cow = () => detail({ id: 'a-1', birth_date: birthDate });
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/api/animals/a-1')
        return Response.json(cow());
      if (request.method === 'POST' && url.pathname === '/api/animals/a-1/events') {
        posts.push(await eventBody(request));
        return Response.json({ animal: cow(), open_alerts: [] }, { status: 201 });
      }
      return Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function renderForm(onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <MemoryRouter>
          <EventWizard animalId="a-1" kind="DIET_CHANGE" onClose={onClose} />
        </MemoryRouter>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

describe('the diet change model', () => {
  it('needs a date, a reason and a description', () => {
    expect(stepOneErrors({ ...filled, since: '', reason: '', diet: '  ' })).toEqual({
      since: 'required',
      reason: 'required',
      diet: 'required',
    });
    expect(stepOneErrors(filled)).toEqual({});
  });

  it('sends the optional details only when given', () => {
    expect(dietChangeBody(filled)).toEqual({
      occurred_on: '2026-11-20',
      payload: {
        type: 'DIET_CHANGE',
        reason: 'ETAPA_REPRODUCTIVA',
        diet: 'Materia seca alta en fibra',
        diet_type: null,
        daily_kg: null,
        daily_cost: null,
      },
    });
    expect(
      dietChangeBody({ ...filled, dietType: ' Materia Seca ', dailyKg: '10.', dailyCost: '45.5' })
        .payload,
    ).toMatchObject({ diet_type: 'Materia Seca', daily_kg: 10, daily_cost: 45.5 });
    // A lone "." is no amount, not NaN.
    expect(dietChangeBody({ ...filled, dailyKg: '.' }).payload).toMatchObject({ daily_kg: null });
  });

  it('reads a recorded diet change back for editing, and sends it back unchanged', () => {
    const payload = { reason: 'OTRA', diet: 'Silo', diet_type: null, daily_kg: 5, daily_cost: 30 };
    const values = dietValuesOf('2026-11-20', payload);
    expect(values).toEqual({
      since: '2026-11-20',
      reason: 'OTRA',
      diet: 'Silo',
      dietType: '',
      dailyKg: '5',
      dailyCost: '30',
    });
    expect(dietChangeBody(values).payload).toEqual({ type: 'DIET_CHANGE', ...payload });
    // An unknown reason (an older payload) has to be picked again.
    expect(dietValuesOf('2026-11-20', { reason: 'VIEJA', diet: 'Silo' }).reason).toBe('');
  });

  it('counts only what the user entered as unsaved data', () => {
    const blank = { ...filled, since: '2026-11-26', reason: '' as const, diet: '' };
    expect(isDirty(blank)).toBe(false);
    expect(isDirty({ ...blank, since: '2026-11-20' })).toBe(true);
    expect(isDirty({ ...blank, dailyKg: '3' })).toBe(true);
  });

  it('turns on the Cambio de dieta entry in the Salud launcher', () => {
    const diet = launcherEntries(detail(), 'salud', TODAY, hasFlow).find(
      (entry) => entry.kind === 'DIET_CHANGE',
    );
    expect(diet).toEqual({ kind: 'DIET_CHANGE', reason: null });
  });
});

describe('DietChangeForm', () => {
  it('records a diet change with its details', async () => {
    const onClose = renderForm();
    expect(screen.getByText('Registro de cambio de dieta')).toBeInTheDocument();
    expect(await screen.findByLabelText(/Fecha inicio dieta/)).toHaveValue('26/11/2026');

    await userEvent.click(screen.getByRole('combobox', { name: /Razón cambio de dieta/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Tratamiento médico' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: /Descripción nueva dieta/ }),
      'Forraje verde',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));

    await userEvent.type(await screen.findByRole('textbox', { name: /Tipo de dieta/ }), 'Verde');
    await userEvent.type(screen.getByRole('textbox', { name: /Cantidad diaria/ }), '12.5');
    await userEvent.type(screen.getByRole('textbox', { name: /Costo diario/ }), '40');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar cambio de dieta' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toEqual([
      {
        occurred_on: '2026-11-26',
        payload: {
          type: 'DIET_CHANGE',
          reason: 'TRATAMIENTO',
          diet: 'Forraje verde',
          diet_type: 'Verde',
          daily_kg: 12.5,
          daily_cost: 40,
        },
      },
    ]);
    expect(screen.getByText('Cambio de dieta registrado')).toBeInTheDocument();
  });

  it('will not continue until the reason and the diet are given', async () => {
    renderForm();
    await userEvent.click(await screen.findByRole('button', { name: 'Continuar' }));
    expect(screen.getByRole('combobox', { name: /Razón cambio de dieta/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByRole('textbox', { name: /Descripción nueva dieta/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.queryByRole('textbox', { name: /Tipo de dieta/ })).not.toBeInTheDocument();
    expect(posts).toEqual([]);
  });

  it('refuses a start date before the animal was born', async () => {
    birthDate = '2026-06-01';
    renderForm();
    const date = await screen.findByLabelText(/Fecha inicio dieta/);
    await userEvent.clear(date);
    await userEvent.type(date, '15/05/2026');
    expect(date).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(screen.getByRole('combobox', { name: /Razón cambio de dieta/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Otra' }));
    await userEvent.type(screen.getByRole('textbox', { name: /Descripción nueva dieta/ }), 'Pasto');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.queryByRole('textbox', { name: /Tipo de dieta/ })).not.toBeInTheDocument();
  });

  it('keeps step 1 when going back from the details, and asks before leaving', async () => {
    const onClose = renderForm();
    await userEvent.click(await screen.findByRole('combobox', { name: /Razón cambio de dieta/ }));
    await userEvent.click(await screen.findByRole('option', { name: 'Otra' }));
    await userEvent.type(screen.getByRole('textbox', { name: /Descripción nueva dieta/ }), 'Pasto');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    await screen.findByRole('textbox', { name: /Tipo de dieta/ });

    await userEvent.click(screen.getByRole('button', { name: 'Regresar' }));
    expect(screen.getByRole('textbox', { name: /Descripción nueva dieta/ })).toHaveValue('Pasto');

    await userEvent.click(screen.getByRole('button', { name: 'Regresar' }));
    expect(
      await screen.findByRole('alertdialog', { name: '¿Descartar los cambios?' }),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });
});
