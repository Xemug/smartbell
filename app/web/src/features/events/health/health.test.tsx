import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { eventBody } from '../../../test/eventBodies';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SnackbarProvider } from '../../../ui/SnackbarProvider';
import type { AnimalDetail } from '../../animals/profile/api';
import { detail } from '../../animals/profile/testData';
import type { EventKind } from '../eventTypes';
import { EventWizard } from '../EventWizard';
import { newTreatment } from '../treatment/treatment';
import {
  accidentBody,
  followupBody,
  illnessBody,
  medicalBody,
  newMedicalDraft,
  NO_CHANGES,
  updateMedical,
} from './health';

const TODAY = new Date(2026, 10, 28, 9);
const DAY = '2026-11-28';
let cow: AnimalDetail;
let posts: { occurred_on: string; description?: string | null; payload: Record<string, unknown> }[];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
  vi.setSystemTime(TODAY);
  posts = [];
  cow = detail({ id: 'a-1', control_id: '00001', group_id: 'g-high', is_sick: true });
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
      if (request.method === 'GET' && url.pathname === '/api/animals/a-1/events')
        return Response.json([
          { id: 'e-1', type: 'ILLNESS', occurred_on: DAY, payload: { illness: 'MASTITIS' } },
        ]);
      if (request.method === 'GET' && url.pathname === '/api/groups')
        return Response.json([
          {
            id: 'g-high',
            name: 'Alta',
            preset: 'ALTA_PRODUCCION',
            type: 'PRESET',
            selection: 'MANUAL',
          },
          { id: 'g-dry', name: 'Secas', preset: 'SECAS_RETO', type: 'PRESET', selection: 'MANUAL' },
          { id: 'g-auto', name: 'Auto', preset: null, type: 'CUSTOM', selection: 'AUTO' },
        ]);
      if (request.method === 'POST' && url.pathname === '/api/animals/a-1/events') {
        posts.push(await eventBody(request));
        return Response.json({ animal: cow, open_alerts: [] }, { status: 201 });
      }
      return Response.json({ detail: 'not_mocked' }, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

function open(kind: EventKind) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <SnackbarProvider>
        <EventWizard animalId="a-1" kind={kind} onClose={onClose} />
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

async function choose(user: ReturnType<typeof userEvent.setup>, label: RegExp, option: string) {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('the bodies', () => {
  const treatment = newTreatment(DAY);

  it('needs the illness and a description', () => {
    expect(illnessBody({ illness: '', description: 'x', treatment, changes: NO_CHANGES })).toBe(
      null,
    );
    expect(
      illnessBody({ illness: 'MASTITIS', description: ' ', treatment, changes: NO_CHANGES }),
    ).toBe(null);
  });

  it('sends a checked change only once it has a value', () => {
    const draft = { description: '', treatment, changes: { ...NO_CHANGES, potrero: true } };
    expect(accidentBody(draft)).toBeNull();
    expect(
      accidentBody({ ...draft, changes: { ...draft.changes, groupId: 'g-dry' } })?.payload,
    ).toMatchObject({ type: 'ACCIDENT', group_change: { to_group_id: 'g-dry' } });
  });

  it('sends a medical treatment with its kind, start and days, and no drug', () => {
    const fresh = newMedicalDraft(DAY);
    expect(medicalBody(fresh)).toBeNull();
    const vaccine = updateMedical(fresh, { kind: 'VACUNAS', description: ' Rabia ' });
    expect(medicalBody(vaccine)).toEqual({
      occurred_on: DAY,
      description: 'Rabia',
      payload: { type: 'MEDICAL_TREATMENT', kind: 'VACUNAS', start_date: DAY, withdrawal_days: 0 },
    });
  });

  it.each([
    ['SINCRONIZACION_CELO', '0'],
    ['HORMONAS_CRECIMIENTO', '0'],
    ['VACUNAS', '0'],
    ['REDUCCION_LECHE', ''],
    ['OTROS', ''],
  ] as const)('suggests the days for %s', (kind, days) => {
    const draft = updateMedical(newMedicalDraft(DAY), { kind });
    expect(draft.withdrawalDays).toBe(days);
    // No suggestion: the user has to enter it before it can be saved.
    expect(medicalBody(draft) === null).toBe(days === '');
  });

  it('stops re-suggesting the days once the user typed them', () => {
    let draft = updateMedical(newMedicalDraft(DAY), { kind: 'OTROS' });
    draft = updateMedical(draft, { kind: 'VACUNAS' });
    expect(draft.withdrawalDays).toBe('0');
    draft = updateMedical(draft, { withdrawalDays: '3' });
    draft = updateMedical(draft, { kind: 'OTROS' });
    expect(draft.withdrawalDays).toBe('3');
    expect(medicalBody(draft)?.payload).toMatchObject({ kind: 'OTROS', withdrawal_days: 3 });
  });

  it('records a cure today and a change with its new treatment', () => {
    expect(followupBody('', treatment, DAY)).toBeNull();
    expect(followupBody('SUCCESS', treatment, DAY)).toEqual({
      occurred_on: DAY,
      payload: { type: 'TREATMENT_FOLLOWUP', outcome: 'SUCCESS' },
    });
    expect(followupBody('CHANGE', treatment, DAY)?.payload).toMatchObject({
      outcome: 'CHANGE',
      new_treatment: { type: 'ANTIBIOTICO', withdrawal_days: 7 },
    });
  });
});

describe('IllnessForm', () => {
  it('records mastitis with its description, the defaults and no changes', async () => {
    const user = userEvent.setup();
    const onClose = open('ILLNESS');
    const next = await screen.findByRole('button', { name: /Continuar/ });
    expect(next).toBeDisabled();

    await choose(user, /^Enfermedad/, 'Mastitis');
    expect(screen.getByRole('textbox', { name: /Descripción/ })).toHaveValue(
      'La vaca se inflamó la ubre',
    );
    await choose(user, /Tipo de tratamiento/, 'Corticoide');
    expect(screen.getByRole('textbox', { name: /Tiempo fuera de producción/ })).toHaveValue('4');
    await user.click(next);

    expect(await screen.findByText('Cambios por enfermedad y diagnóstico')).toBeInTheDocument();
    // A checked box needs its value.
    await user.click(screen.getByRole('checkbox', { name: 'Potrero' }));
    const submit = screen.getByRole('button', { name: 'Registrar enfermedad' });
    expect(submit).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: /Nuevo potrero/ }));
    // Not her own potrero, and never an AUTO one.
    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Secas o en reto']);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('checkbox', { name: 'Potrero' }));
    await user.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toEqual([
      {
        occurred_on: DAY,
        description: 'La vaca se inflamó la ubre',
        payload: {
          type: 'ILLNESS',
          illness: 'MASTITIS',
          treatment: {
            type: 'CORTICOIDE',
            presentation: 'INYECCION',
            start_date: DAY,
            duration_days: 5,
            withdrawal_days: 4,
          },
        },
      },
    ]);
  });

  it('keeps a description the user wrote when the illness changes', async () => {
    const user = userEvent.setup();
    open('ILLNESS');
    await screen.findByRole('button', { name: /Continuar/ });
    await choose(user, /^Enfermedad/, 'Mastitis');
    const description = screen.getByRole('textbox', { name: /Descripción/ });
    await user.clear(description);
    await user.type(description, 'Ubre caliente');
    await choose(user, /^Enfermedad/, 'Cojera');
    expect(description).toHaveValue('Ubre caliente');
  });
});

describe('AccidentForm', () => {
  it('records an accident with a diet change', async () => {
    const user = userEvent.setup();
    const onClose = open('ACCIDENT');
    await user.type(
      await screen.findByRole('textbox', { name: /Descripción accidente/ }),
      'Se cayó en un hoyo',
    );
    await user.click(screen.getByRole('checkbox', { name: 'Dieta' }));
    const submit = screen.getByRole('button', { name: 'Registrar' });
    expect(submit).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: /Descripción nueva dieta/ }), 'Forraje');
    await user.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts[0]).toMatchObject({
      description: 'Se cayó en un hoyo',
      payload: {
        type: 'ACCIDENT',
        description: 'Se cayó en un hoyo',
        treatment: { type: 'ANTIBIOTICO', withdrawal_days: 7 },
        diet_change: { reason: 'TRATAMIENTO', diet: 'Forraje' },
      },
    });
  });
});

describe('MedicalTreatmentForm', () => {
  it('asks for the kind, date, description and days, and no drug (M 2071:260359)', async () => {
    const user = userEvent.setup();
    const onClose = open('MEDICAL_TREATMENT');
    const submit = await screen.findByRole('button', { name: 'Registrar' });
    expect(submit).toBeDisabled();
    expect(screen.queryByText('Presentación')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /^Tipo de tratamiento\s*\*?$/ })).toBeNull();
    await choose(user, /Tipo de tratamiento médico/, 'Sincronización hormonal para celo');
    const days = screen.getByRole('textbox', { name: /Tiempo fuera de producción/ });
    expect(days).toHaveValue('0');
    expect(screen.getByText(/Sugerido: 0 días/)).toBeInTheDocument();
    await user.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts[0]).toEqual({
      occurred_on: DAY,
      description: null,
      payload: {
        type: 'MEDICAL_TREATMENT',
        kind: 'SINCRONIZACION_CELO',
        start_date: DAY,
        withdrawal_days: 0,
      },
    });
  });

  it('asks before a heat sync on a pregnant cow and records the confirmation', async () => {
    cow = { ...cow, repro_state: 'GESTANTE' };
    const user = userEvent.setup();
    const onClose = open('MEDICAL_TREATMENT');
    const submit = await screen.findByRole('button', { name: 'Registrar' });
    await choose(user, /Tipo de tratamiento médico/, 'Sincronización hormonal para celo');
    await user.click(submit);

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/pueden hacerla abortar/)).toBeInTheDocument();
    expect(posts).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(posts).toHaveLength(0);

    await user.click(submit);
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Registrar de todos modos',
      }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts[0]?.payload).toMatchObject({
      kind: 'SINCRONIZACION_CELO',
      pregnancy_warning_acknowledged: true,
    });
  });

  it('blocks Registrar on Otros until the days are entered', async () => {
    const user = userEvent.setup();
    const onClose = open('MEDICAL_TREATMENT');
    const submit = await screen.findByRole('button', { name: 'Registrar' });
    await choose(user, /Tipo de tratamiento médico/, 'Otros');
    const days = screen.getByRole('textbox', { name: /Tiempo fuera de producción/ });
    expect(days).toHaveValue('');
    expect(screen.getByText('Escribe los días')).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await user.type(days, '4');
    await user.click(submit);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts[0]?.payload).toMatchObject({ kind: 'OTROS', withdrawal_days: 4 });
  });
});

describe('FollowUp', () => {
  it('records Tratamiento exitoso in one step', async () => {
    const user = userEvent.setup();
    const onClose = open('TREATMENT_FOLLOWUP');
    const register = await screen.findByRole('button', { name: 'Registrar' });
    expect(register).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Tratamiento exitoso' }));
    expect(screen.getByText('Paso 1 de 1')).toBeInTheDocument();
    await user.click(register);

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts).toEqual([
      { occurred_on: DAY, payload: { type: 'TREATMENT_FOLLOWUP', outcome: 'SUCCESS' } },
    ]);
  });

  it('asks for the new treatment of a change, naming the illness', async () => {
    const user = userEvent.setup();
    const onClose = open('TREATMENT_FOLLOWUP');
    await user.click(await screen.findByRole('radio', { name: 'Cambio de tratamiento' }));
    await user.click(screen.getByRole('button', { name: /Continuar/ }));
    expect(await screen.findByText('Mastitis: cambio de tratamiento')).toBeInTheDocument();
    await choose(user, /Tipo de tratamiento/, 'Antiséptico');
    await user.click(screen.getByRole('button', { name: 'Registrar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
    expect(posts[0]?.payload).toMatchObject({
      type: 'TREATMENT_FOLLOWUP',
      outcome: 'CHANGE',
      new_treatment: { type: 'ANTISEPTICO', withdrawal_days: 3 },
    });
  });
});
