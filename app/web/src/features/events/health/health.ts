/**
 * The health flows' pure parts (event-flows 1.2–1.8): what each form holds, when it can be saved,
 * and the `EventCreate` body it sends. The components only draw them.
 */
import type { EventCreate } from '../useRecordEvent';
import { toTreatment, type TreatmentDraft } from '../treatment/treatment';

export const ILLNESSES = [
  'MASTITIS',
  'BRUCELOSIS',
  'PULMONIA',
  'CETOSIS',
  'TUBERCULOSIS',
  'COJERA',
  'FIEBRE_AFTOSA',
  'ENVENENAMIENTO',
  'OTRO',
] as const;
export type Illness = (typeof ILLNESSES)[number];

export const MEDICAL_KINDS = [
  'SINCRONIZACION_CELO',
  'HORMONAS_CRECIMIENTO',
  'REDUCCION_LECHE',
  'VACUNAS',
  'OTROS',
] as const;
export type MedicalKind = (typeof MEDICAL_KINDS)[number];

/** The optional "Cambios por enfermedad / accidente" (event-flows 1.3): no default; a box that is
 * checked needs its value. */
export interface Changes {
  diet: boolean;
  dietText: string;
  potrero: boolean;
  groupId: string;
}

export const NO_CHANGES: Changes = { diet: false, dietText: '', potrero: false, groupId: '' };

export const changesComplete = (changes: Changes) =>
  (!changes.diet || changes.dietText.trim() !== '') && (!changes.potrero || changes.groupId !== '');

type DietReason = 'ENFERMEDAD' | 'TRATAMIENTO';

function changePayload(changes: Changes, reason: DietReason) {
  return {
    ...(changes.diet ? { diet_change: { reason, diet: changes.dietText.trim() } } : {}),
    ...(changes.potrero ? { group_change: { to_group_id: changes.groupId } } : {}),
  };
}

const text = (value: string) => value.trim() || null;

/** The event happens the day the treatment starts (the diagnosis date on an illness). */
const day = (treatment: TreatmentDraft) => treatment.startDate;

export interface IllnessDraft {
  illness: Illness | '';
  description: string;
  treatment: TreatmentDraft;
  changes: Changes;
}

/** Step 1 (event-flows 1.2): the illness, its description (required on phones, so always) and
 * the treatment. */
export const illnessStepDone = (draft: IllnessDraft) =>
  draft.illness !== '' && draft.description.trim() !== '' && toTreatment(draft.treatment) !== null;

export function illnessBody(draft: IllnessDraft): EventCreate | null {
  const treatment = toTreatment(draft.treatment);
  if (!illnessStepDone(draft) || !treatment || !changesComplete(draft.changes)) return null;
  return {
    occurred_on: day(draft.treatment),
    description: text(draft.description),
    payload: {
      type: 'ILLNESS',
      illness: draft.illness as Illness,
      treatment,
      ...changePayload(draft.changes, 'ENFERMEDAD'),
    },
  };
}

export interface AccidentDraft {
  description: string;
  treatment: TreatmentDraft;
  changes: Changes;
}

export function accidentBody(draft: AccidentDraft): EventCreate | null {
  const treatment = toTreatment(draft.treatment);
  if (!treatment || !changesComplete(draft.changes)) return null;
  const description = text(draft.description);
  return {
    occurred_on: day(draft.treatment),
    description,
    payload: {
      type: 'ACCIDENT',
      ...(description ? { description } : {}),
      treatment,
      ...changePayload(draft.changes, 'TRATAMIENTO'),
    },
  };
}

export interface MedicalDraft {
  kind: MedicalKind | '';
  description: string;
  treatment: TreatmentDraft;
}

export function medicalBody(draft: MedicalDraft): EventCreate | null {
  const treatment = toTreatment(draft.treatment);
  if (!draft.kind || !treatment) return null;
  return {
    occurred_on: day(draft.treatment),
    description: text(draft.description),
    payload: { type: 'MEDICAL_TREATMENT', kind: draft.kind, treatment },
  };
}

export type FollowupOutcome = 'SUCCESS' | 'CHANGE';

/** Tratamiento exitoso is recorded today; a change of treatment on the new treatment's start. */
export function followupBody(
  outcome: FollowupOutcome | '',
  treatment: TreatmentDraft,
  today: string,
): EventCreate | null {
  if (outcome === 'SUCCESS')
    return { occurred_on: today, payload: { type: 'TREATMENT_FOLLOWUP', outcome } };
  if (outcome !== 'CHANGE') return null;
  const next = toTreatment(treatment);
  if (!next) return null;
  return {
    occurred_on: day(treatment),
    payload: { type: 'TREATMENT_FOLLOWUP', outcome, new_treatment: next },
  };
}
