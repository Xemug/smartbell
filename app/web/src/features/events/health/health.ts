/**
 * The health flows' pure parts (event-flows 1.2–1.8): what each form holds, when it can be saved,
 * and the `EventCreate` body it sends. The components only draw them.
 */
import type { EventCreate } from '../useRecordEvent';
import {
  HEAT_SYNC_WITHDRAWAL_DAYS,
  toTreatment,
  type TreatmentDraft,
} from '../treatment/treatment';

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

/**
 * The days out of production a kind suggests (domain-model §3.6), as the API has it
 * (smartbell/domain/withdrawal.py `WITHDRAWAL_DAYS_BY_KIND`): heat sync, bST and vaccines carry no
 * milk withdrawal on the label. Reducción de producción de leche and Otros have none: the product
 * decides, so the user enters it.
 */
export const WITHDRAWAL_BY_KIND: Partial<Record<MedicalKind, number>> = {
  SINCRONIZACION_CELO: HEAT_SYNC_WITHDRAWAL_DAYS,
  HORMONAS_CRECIMIENTO: 0,
  VACUNAS: 0,
};

export const suggestedKindWithdrawal = (kind: MedicalKind | ''): number | null =>
  kind ? (WITHDRAWAL_BY_KIND[kind] ?? null) : null;

/** ID03 (event-flows 1.8, M 2071:260359): the kind, its start, the description and the days out
 * of production. No drug: a heat sync, a vaccine or bST is none. */
export interface MedicalDraft {
  kind: MedicalKind | '';
  startDate: string;
  description: string;
  withdrawalDays: string;
  /** The user typed the days: a new kind no longer replaces them with its suggestion. */
  withdrawalEdited: boolean;
}

export const newMedicalDraft = (startDate: string): MedicalDraft => ({
  kind: '',
  startDate,
  description: '',
  withdrawalDays: '',
  withdrawalEdited: false,
});

/** Applies a change, re-suggesting the days when the kind changes and nobody typed them. */
export function updateMedical(draft: MedicalDraft, patch: Partial<MedicalDraft>): MedicalDraft {
  const next = { ...draft, ...patch };
  if ('withdrawalDays' in patch) next.withdrawalEdited = true;
  if (patch.kind !== undefined && !next.withdrawalEdited) {
    const days = suggestedKindWithdrawal(next.kind);
    // No suggestion (Otros, Reducción): the field empties, so the user has to enter it.
    next.withdrawalDays = days === null ? '' : String(days);
  }
  return next;
}

export type MedicalField = 'kind' | 'startDate' | 'withdrawalDays';

/** What is missing, as i18n keys under `events.treatment.errors`. Empty when it can be saved. */
export function medicalErrors(draft: MedicalDraft): Partial<Record<MedicalField, string>> {
  const errors: Partial<Record<MedicalField, string>> = {};
  if (!draft.kind) errors.kind = 'type';
  if (!draft.startDate) errors.startDate = 'startDate';
  if (!/^\d+$/.test(draft.withdrawalDays)) errors.withdrawalDays = 'days';
  return errors;
}

/** Repro states in which she carries a calf: GESTANTE, and SECA (dry, awaiting calving). */
const PREGNANT_STATES: ReadonlySet<string> = new Set(['GESTANTE', 'SECA']);

/** A prostaglandin heat sync can abort a pregnant cow: the form asks first (the API warns too,
 * `HEAT_SYNC_PREGNANT`). A warning, not a block: vets sometimes induce on purpose. */
export const heatSyncNeedsWarning = (kind: MedicalKind | '', reproState: string | null) =>
  kind === 'SINCRONIZACION_CELO' && reproState !== null && PREGNANT_STATES.has(reproState);

export function medicalBody(draft: MedicalDraft, acknowledged = false): EventCreate | null {
  if (!draft.kind || Object.keys(medicalErrors(draft)).length > 0) return null;
  return {
    occurred_on: draft.startDate,
    description: text(draft.description),
    payload: {
      type: 'MEDICAL_TREATMENT',
      kind: draft.kind,
      start_date: draft.startDate,
      withdrawal_days: Number(draft.withdrawalDays),
      ...(acknowledged ? { pregnancy_warning_acknowledged: true } : {}),
    },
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
