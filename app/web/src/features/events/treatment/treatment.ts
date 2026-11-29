/**
 * The treatment block shared by every event that medicates an animal: illness, accident, medical
 * treatment, a change of treatment, a dirty heat that was medicated (event-flows 1.2, 1.5, 1.6,
 * 1.8, 1.13). Pure: the form state, its checks, and the withdrawal suggestion (domain-model §3.6).
 *
 * The types are declared here rather than taken from the API schema, so this folder stands on its
 * own. `toTreatment` returns exactly the API's `Treatment` fields.
 */

export const TREATMENT_TYPES = [
  'ANTIBIOTICO',
  'ANTISEPTICO',
  'ANTIBACTERIANO',
  'ANTIMICOTICO',
  'QUIRURGICO',
  'ANTIINFLAMATORIO',
  'CORTICOIDE',
  'ANTIMICROBIANO',
  'ANTIPARASITARIO',
] as const;
export type TreatmentType = (typeof TREATMENT_TYPES)[number];

export const CORTICOID_SUBTYPES = [
  'BETAMETASONA',
  'DEXAMETASONA',
  'CORTISONA',
  'PREDNISOLONA',
  'HIDROCORTISONA',
] as const;
export type CorticoidSubtype = (typeof CORTICOID_SUBTYPES)[number];

export const PRESENTATIONS = ['TOPICO', 'ORAL', 'INYECCION'] as const;
export type Presentation = (typeof PRESENTATIONS)[number];

/** What the API stores (`schemas.events.Treatment`). */
export interface Treatment {
  type: TreatmentType;
  /** Surgery is always given with a drug: that drug. Only with QUIRURGICO. */
  also_type?: Exclude<TreatmentType, 'QUIRURGICO'>;
  corticoid_subtype?: CorticoidSubtype;
  presentation: Presentation;
  start_date: string;
  duration_days: number;
  withdrawal_days: number;
}

/** The form's state: what is on screen, numbers as typed. */
export interface TreatmentDraft {
  type: TreatmentType | '';
  alsoType: TreatmentType | '';
  corticoidSubtype: CorticoidSubtype | '';
  presentation: Presentation | '';
  startDate: string;
  durationDays: string;
  withdrawalDays: string;
  /** The user typed the withdrawal: a new type no longer replaces it with the suggestion. */
  withdrawalEdited: boolean;
}

/** event-flows 1.2: today, Antibiótico, Inyección, 5 days, 5 days out of production. */
export const DEFAULT_DURATION_DAYS = 5;
export const DEFAULT_WITHDRAWAL_DAYS = 5;

/** A fresh block with the designs' defaults. `type` empty for the forms whose type starts unset. */
export function newTreatment(
  startDate: string,
  { type = 'ANTIBIOTICO' }: { type?: TreatmentType | '' } = {},
): TreatmentDraft {
  return {
    type,
    alsoType: '',
    corticoidSubtype: '',
    presentation: 'INYECCION',
    startDate,
    durationDays: String(DEFAULT_DURATION_DAYS),
    withdrawalDays: String(DEFAULT_WITHDRAWAL_DAYS),
    withdrawalEdited: false,
  };
}

// domain-model §3.6, as the API has it (smartbell/domain/withdrawal.py). Antiinflamatorio and
// Quirúrgico have no value of their own.
const WITHDRAWAL_BY_TYPE: Partial<Record<TreatmentType, number>> = {
  CORTICOIDE: 21,
  ANTIBIOTICO: 10,
  ANTISEPTICO: 3,
  ANTIBACTERIANO: 3,
  ANTIMICROBIANO: 42,
  ANTIPARASITARIO: 42,
  ANTIMICOTICO: 3,
};
export const MAX_WITHDRAWAL_DAYS = 42;
export const HEAT_SYNC_WITHDRAWAL_DAYS = 2;

/**
 * The days out of production to suggest (§3.6): a topical drug none, a heat synchronisation 2,
 * else the drug's value, else the maximum. Surgery is judged by the drug given with it; with no
 * drug chosen yet there is nothing to suggest.
 */
export function suggestedWithdrawal(
  draft: Pick<TreatmentDraft, 'type' | 'alsoType' | 'presentation'>,
  { heatSync = false }: { heatSync?: boolean } = {},
): number | null {
  if (heatSync) return HEAT_SYNC_WITHDRAWAL_DAYS;
  if (draft.presentation === 'TOPICO') return 0;
  const drug = draft.type === 'QUIRURGICO' ? draft.alsoType : draft.type;
  if (!drug) return null;
  return WITHDRAWAL_BY_TYPE[drug] ?? MAX_WITHDRAWAL_DAYS;
}

/** Applies a change, re-suggesting the withdrawal when the drug changes and nobody typed one. */
export function updateTreatment(
  draft: TreatmentDraft,
  patch: Partial<TreatmentDraft>,
  options: { heatSync?: boolean } = {},
): TreatmentDraft {
  const next = { ...draft, ...patch };
  if (patch.type !== undefined && patch.type !== 'QUIRURGICO') next.alsoType = '';
  if (patch.type !== undefined && patch.type !== 'CORTICOIDE') next.corticoidSubtype = '';
  if ('withdrawalDays' in patch) next.withdrawalEdited = true;
  const drugChanged =
    patch.type !== undefined || patch.alsoType !== undefined || patch.presentation !== undefined;
  if (drugChanged && !next.withdrawalEdited) {
    const days = suggestedWithdrawal(next, options);
    if (days !== null) next.withdrawalDays = String(days);
  }
  return next;
}

export type TreatmentField =
  'type' | 'alsoType' | 'presentation' | 'startDate' | 'durationDays' | 'withdrawalDays';

/** What is missing, as i18n keys under `events.treatment.errors`. Empty when it can be saved. */
export function treatmentErrors(draft: TreatmentDraft): Partial<Record<TreatmentField, string>> {
  const errors: Partial<Record<TreatmentField, string>> = {};
  if (!draft.type) errors.type = 'type';
  // event-flows 1.2 (web note): surgery needs another treatment chosen with it.
  if (draft.type === 'QUIRURGICO' && (!draft.alsoType || draft.alsoType === 'QUIRURGICO'))
    errors.alsoType = 'alsoType';
  if (!draft.presentation) errors.presentation = 'presentation';
  if (!draft.startDate) errors.startDate = 'startDate';
  if (draft.durationDays === '') errors.durationDays = 'days';
  if (draft.withdrawalDays === '') errors.withdrawalDays = 'days';
  return errors;
}

/** The API body for a complete draft; null while something is missing. */
export function toTreatment(draft: TreatmentDraft): Treatment | null {
  if (Object.keys(treatmentErrors(draft)).length > 0) return null;
  const treatment: Treatment = {
    type: draft.type as TreatmentType,
    presentation: draft.presentation as Presentation,
    start_date: draft.startDate,
    duration_days: Number(draft.durationDays),
    withdrawal_days: Number(draft.withdrawalDays),
  };
  if (draft.type === 'QUIRURGICO')
    treatment.also_type = draft.alsoType as Exclude<TreatmentType, 'QUIRURGICO'>;
  if (draft.type === 'CORTICOIDE' && draft.corticoidSubtype)
    treatment.corticoid_subtype = draft.corticoidSubtype;
  return treatment;
}
