import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import {
  newTreatment,
  suggestedWithdrawal,
  toTreatment,
  treatmentErrors,
  updateTreatment,
  type TreatmentDraft,
} from './treatment';
import { TreatmentFields } from './TreatmentFields';

const DAY = '2026-11-28';

describe('treatment draft', () => {
  it('starts on Antibiótico, Inyección, 5 days, and the type’s §3.6 withdrawal', () => {
    expect(toTreatment(newTreatment(DAY))).toEqual({
      type: 'ANTIBIOTICO',
      presentation: 'INYECCION',
      start_date: DAY,
      duration_days: 5,
      withdrawal_days: 7,
    });
    expect(newTreatment(DAY, { type: 'CORTICOIDE' }).withdrawalDays).toBe('4');
    expect(newTreatment(DAY, { heatSync: true }).withdrawalDays).toBe('0');
    expect(newTreatment(DAY, { type: '' }).withdrawalDays).toBe('');
  });

  it('suggests the §3.6 withdrawal when the drug changes', () => {
    const next = updateTreatment(newTreatment(DAY), { type: 'CORTICOIDE' });
    expect(next.withdrawalDays).toBe('4');
    expect(updateTreatment(next, { type: 'ANTIINFLAMATORIO' }).withdrawalDays).toBe('3');
    expect(updateTreatment(next, { presentation: 'TOPICO' }).withdrawalDays).toBe('0');
  });

  it('keeps a withdrawal the user typed', () => {
    const typed = updateTreatment(newTreatment(DAY), { withdrawalDays: '7' });
    expect(updateTreatment(typed, { type: 'CORTICOIDE' }).withdrawalDays).toBe('7');
  });

  it('suggests no withdrawal for a heat synchronisation', () => {
    expect(suggestedWithdrawal(newTreatment(DAY), { heatSync: true })).toBe(0);
  });

  it.each([
    ['ANTIBIOTICO', 7],
    ['ANTIBACTERIANO', 7],
    ['ANTIMICROBIANO', 7],
    ['CORTICOIDE', 4],
    ['ANTIINFLAMATORIO', 3],
    ['ANTIPARASITARIO', 42],
    ['ANTISEPTICO', 3],
    ['ANTIMICOTICO', 3],
  ] as const)('suggests the label value for %s: %i days', (type, days) => {
    expect(suggestedWithdrawal({ type, alsoType: '', presentation: 'INYECCION' })).toBe(days);
  });

  it('needs the drug given with a surgery, and the withdrawal entered by hand', () => {
    let draft = updateTreatment(newTreatment(DAY), { type: 'QUIRURGICO' });
    expect(draft.withdrawalDays).toBe('');
    expect(suggestedWithdrawal(draft)).toBeNull();
    expect(treatmentErrors(draft)).toEqual({ alsoType: 'alsoType', withdrawalDays: 'days' });
    expect(toTreatment(draft)).toBeNull();
    draft = updateTreatment(draft, { alsoType: 'ANTISEPTICO' });
    expect(draft.withdrawalDays).toBe('');
    draft = updateTreatment(draft, { withdrawalDays: '4' });
    expect(toTreatment(draft)).toMatchObject({
      type: 'QUIRURGICO',
      also_type: 'ANTISEPTICO',
      withdrawal_days: 4,
    });
    // Leaving surgery drops the second drug.
    expect(updateTreatment(draft, { type: 'ANTIBIOTICO' }).alsoType).toBe('');
  });

  it('sends the corticoid only with Corticoide', () => {
    const draft = updateTreatment(newTreatment(DAY), {
      type: 'CORTICOIDE',
      corticoidSubtype: 'DEXAMETASONA',
    });
    expect(toTreatment(draft)?.corticoid_subtype).toBe('DEXAMETASONA');
    expect(toTreatment(updateTreatment(draft, { type: 'ANTIBIOTICO' }))).not.toHaveProperty(
      'corticoid_subtype',
    );
  });

  it('reports every missing field', () => {
    const empty: TreatmentDraft = {
      ...newTreatment('', { type: '' }),
      presentation: '',
      durationDays: '',
      withdrawalDays: '',
    };
    expect(Object.keys(treatmentErrors(empty)).sort()).toEqual(
      ['durationDays', 'presentation', 'startDate', 'type', 'withdrawalDays'].sort(),
    );
  });
});

function Harness({ initial }: { initial: TreatmentDraft }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <TreatmentFields value={value} onChange={setValue} showErrors />
      <output data-testid="value">{JSON.stringify(toTreatment(value))}</output>
    </>
  );
}

describe('TreatmentFields', () => {
  it('selecting Corticoide suggests 4 days out of production', async () => {
    const user = userEvent.setup();
    render(<Harness initial={newTreatment(DAY)} />);
    await user.click(screen.getByRole('combobox', { name: /Tipo de tratamiento/ }));
    await user.click(await screen.findByRole('option', { name: 'Corticoide' }));
    expect(screen.getByRole('textbox', { name: /Tiempo fuera de producción/ })).toHaveValue('4');
    expect(screen.getByText(/Sugerido: 4 días/)).toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId('value').textContent ?? 'null')).toMatchObject({
      type: 'CORTICOIDE',
      withdrawal_days: 4,
    });
  });

  it('tells the farmer the label or the vet decides, even with no suggestion', () => {
    render(
      <TreatmentFields
        value={updateTreatment(newTreatment(DAY), { type: 'QUIRURGICO' })}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByText(/Sugerido/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Usa el retiro que indica la etiqueta o tu veterinario. Si el producto no está aprobado para vacas en lactancia, pide el dato a tu veterinario.',
      ),
    ).toBeInTheDocument();
  });

  it('asks for the drug given with a surgery', async () => {
    const user = userEvent.setup();
    render(<Harness initial={updateTreatment(newTreatment(DAY), { type: 'QUIRURGICO' })} />);
    expect(screen.getByText(/La cirugía necesita otro tratamiento/)).toBeInTheDocument();
    expect(screen.getByTestId('value').textContent).toBe('null');
    await user.click(screen.getByRole('combobox', { name: /acompaña la cirugía/ }));
    expect(screen.queryByRole('option', { name: 'Quirúrgico' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'Antibiótico' }));
    await user.type(screen.getByRole('textbox', { name: /Tiempo fuera de producción/ }), '8');
    expect(JSON.parse(screen.getByTestId('value').textContent ?? 'null')).toMatchObject({
      type: 'QUIRURGICO',
      also_type: 'ANTIBIOTICO',
      withdrawal_days: 8,
    });
  });
});
