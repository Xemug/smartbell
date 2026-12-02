import { dietChangeBody, EMPTY, stepOneErrors, type DietChangeValues } from '../diet/dietChange';
import type { EventCreate } from '../useRecordEvent';

export type PregnancyResult = 'POSITIVE' | 'NEGATIVE';
export type PregnancyMethod = 'TACTO' | 'ULTRASONIDO';

/** The diagnosis form (event-flows 1.14 step C). */
export interface PregnancyForm {
  result: PregnancyResult;
  method: PregnancyMethod;
  /** ISO day of the diagnosis; empty while the date field is incomplete. */
  date: string;
  description: string;
  /** "Cambios por preñez": each box, once checked, needs its value. Positive results only. */
  dietOn: boolean;
  /** The diet change form's fields (features/events/diet). Its reason and start date are not
   * asked: a pregnancy is the reproductive stage, and the diet starts on the diagnosis date. */
  diet: DietChangeValues;
  groupOn: boolean;
  groupId: string;
}

/** Why "Registrar diagnóstico" is disabled, or null when the form can be saved. A negative result
 * is the one diagnosis whose description is required (event-flows 1.14). */
/** A fresh diet section: the diet form's empty values. */
export const NO_DIET: DietChangeValues = EMPTY;

/** The diet change this diagnosis brings, as the diet change form would have it. */
const dietValues = (form: PregnancyForm): DietChangeValues => ({
  ...form.diet,
  reason: 'ETAPA_REPRODUCTIVA',
  since: form.date,
});

export function blocker(form: PregnancyForm): 'date' | 'description' | 'diet' | 'group' | null {
  if (!form.date) return 'date';
  if (form.result === 'NEGATIVE' && form.description.trim() === '') return 'description';
  // The diet form's own rules: the new diet is required, its details are not.
  if (form.result === 'POSITIVE' && form.dietOn && stepOneErrors(dietValues(form)).diet)
    return 'diet';
  if (form.result === 'POSITIVE' && form.groupOn && !form.groupId) return 'group';
  return null;
}

/**
 * What to record, in order: the PREGNANCY_CHECK, then the diet change (reason: reproductive stage)
 * and the potrero change the user ticked. Changes are offered for a positive result only.
 */
export function pregnancyBodies(form: PregnancyForm): EventCreate[] {
  const description = form.description.trim();
  const bodies: EventCreate[] = [
    {
      occurred_on: form.date,
      payload: {
        type: 'PREGNANCY_CHECK',
        method: form.method,
        result: form.result,
        ...(description ? { description } : {}),
      },
    },
  ];
  if (form.result !== 'POSITIVE') return bodies;
  if (form.dietOn) bodies.push(dietChangeBody(dietValues(form)));
  if (form.groupOn && form.groupId)
    bodies.push({
      occurred_on: form.date,
      payload: { type: 'GROUP_CHANGE', to_group_id: form.groupId },
    });
  return bodies;
}
