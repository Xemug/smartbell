import type { components } from '../../../api/schema';
import { today } from '../eventTypes';
import type { EventCreate } from '../useRecordEvent';

export type DietChangeReason = components['schemas']['DietChangeReason'];

/** event-flows 1.7, in the order the dropdown lists them (M 2076-182122). */
export const DIET_REASONS: readonly DietChangeReason[] = [
  'ETAPA_REPRODUCTIVA',
  'ENFERMEDAD',
  'TRATAMIENTO',
  'OTRA',
];

/** The API's cap on free text in a payload. */
export const MAX_TEXT = 500;

export interface DietChangeValues {
  since: string;
  reason: DietChangeReason | '';
  diet: string;
  dietType: string;
  dailyKg: string;
  dailyCost: string;
}

export const EMPTY: DietChangeValues = {
  since: '',
  reason: '',
  diet: '',
  dietType: '',
  dailyKg: '',
  dailyCost: '',
};

type StepOneError = Partial<Record<'since' | 'reason' | 'diet', 'required'>>;

/** What step 1 still needs before Continuar moves on. */
export function stepOneErrors(values: DietChangeValues): StepOneError {
  const errors: StepOneError = {};
  if (!values.since) errors.since = 'required';
  if (!values.reason) errors.reason = 'required';
  if (!values.diet.trim()) errors.diet = 'required';
  return errors;
}

/** Anything entered beyond the prefilled start date, so leaving should ask first. */
export function isDirty(values: DietChangeValues): boolean {
  const { since, ...typed } = values;
  return since !== today() || Object.values(typed).some((value) => value.trim() !== '');
}

/** A typed amount as the API takes it: empty (or a lone ".") is "not said", and "12." is 12. */
const amount = (value: string) => {
  const number = Number(value);
  return value.trim() === '' || !Number.isFinite(number) ? null : number;
};

/** The POST body. Step 2's details are optional; an empty one is left out. */
export function dietChangeBody(values: DietChangeValues): EventCreate {
  return {
    occurred_on: values.since,
    payload: {
      type: 'DIET_CHANGE',
      reason: values.reason as DietChangeReason,
      diet: values.diet.trim(),
      diet_type: values.dietType.trim() || null,
      daily_kg: amount(values.dailyKg),
      daily_cost: amount(values.dailyCost),
    },
  };
}
