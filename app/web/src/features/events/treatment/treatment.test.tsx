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
  it('starts on the designs’ defaults: Antibiótico, Inyección, 5 and 5 days', () => {
    expect(toTreatment(newTreatment(DAY))).toEqual({
      type: 'ANTIBIOTICO',
      presentation: 'INYECCION',
      start_date: DAY,
      duration_days: 5,
      withdrawal_days: 5,
    });
  });

  it('suggests the §3.6 withdrawal when the drug changes', () => {
    const next = updateTreatment(newTreatment(DAY), { type: 'CORTICOIDE' });
    expect(next.withdrawalDays).toBe('21');
    expect(updateTreatment(next, { type: 'ANTIINFLAMATORIO' }).withdrawalDays).toBe('42');
    expect(updateTreatment(next, { presentation: 'TOPICO' }).withdrawalDays).toBe('0');
  });

  it('keeps a withdrawal the user typed', () => {
    const typed = updateTreatment(newTreatment(DAY), { withdrawalDays: '7' });
    expect(updateTreatment(typed, { type: 'CORTICOIDE' }).withdrawalDays).toBe('7');
  });

  it('suggests 2 days for a heat synchronisation', () => {
    expect(suggestedWithdrawal(newTreatment(DAY), { heatSync: true })).toBe(2);
  });

  it('needs the drug given with a surgery, and judges the withdrawal by it', () => {
    let draft = updateTreatment(newTreatment(DAY), { type: 'QUIRURGICO' });
    expect(treatmentErrors(draft)).toEqual({ alsoType: 'alsoType' });
    expect(toTreatment(draft)).toBeNull();
    draft = updateTreatment(draft, { alsoType: 'ANTISEPTICO' });
    expect(draft.withdrawalDays).toBe('3');
    expect(toTreatment(draft)).toMatchObject({ type: 'QUIRURGICO', also_type: 'ANTISEPTICO' });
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
  it('selecting Corticoide suggests 21 days out of production', async () => {
    const user = userEvent.setup();
    render(<Harness initial={newTreatment(DAY)} />);
    await user.click(screen.getByRole('combobox', { name: /Tipo de tratamiento/ }));
    await user.click(await screen.findByRole('option', { name: 'Corticoide' }));
    expect(screen.getByRole('textbox', { name: /Tiempo fuera de producción/ })).toHaveValue('21');
    expect(screen.getByText(/Sugerido: 21 días/)).toBeInTheDocument();
    expect(JSON.parse(screen.getByTestId('value').textContent ?? 'null')).toMatchObject({
      type: 'CORTICOIDE',
      withdrawal_days: 21,
    });
  });

  it('asks for the drug given with a surgery', async () => {
    const user = userEvent.setup();
    render(<Harness initial={updateTreatment(newTreatment(DAY), { type: 'QUIRURGICO' })} />);
    expect(screen.getByText(/La cirugía necesita otro tratamiento/)).toBeInTheDocument();
    expect(screen.getByTestId('value').textContent).toBe('null');
    await user.click(screen.getByRole('combobox', { name: /acompaña la cirugía/ }));
    expect(screen.queryByRole('option', { name: 'Quirúrgico' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'Antibiótico' }));
    expect(JSON.parse(screen.getByTestId('value').textContent ?? 'null')).toMatchObject({
      type: 'QUIRURGICO',
      also_type: 'ANTIBIOTICO',
      withdrawal_days: 10,
    });
  });
});
