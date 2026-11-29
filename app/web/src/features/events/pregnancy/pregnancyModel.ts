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
  diet: string;
  groupOn: boolean;
  groupId: string;
}

/** Why "Registrar diagnóstico" is disabled, or null when the form can be saved. A negative result
 * is the one diagnosis whose description is required (event-flows 1.14). */
export function blocker(form: PregnancyForm): 'date' | 'description' | 'diet' | 'group' | null {
  if (!form.date) return 'date';
  if (form.result === 'NEGATIVE' && form.description.trim() === '') return 'description';
  if (form.result === 'POSITIVE' && form.dietOn && form.diet.trim() === '') return 'diet';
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
  if (form.dietOn && form.diet.trim())
    bodies.push({
      occurred_on: form.date,
      payload: { type: 'DIET_CHANGE', reason: 'ETAPA_REPRODUCTIVA', diet: form.diet.trim() },
    });
  if (form.groupOn && form.groupId)
    bodies.push({
      occurred_on: form.date,
      payload: { type: 'GROUP_CHANGE', to_group_id: form.groupId },
    });
  return bodies;
}
