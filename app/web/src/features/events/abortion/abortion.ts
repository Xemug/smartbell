import type { components } from '../../../api/schema';
import type { AnimalDetail } from '../../animals/profile/api';
import type { Illness } from '../health/health';
import type { EventCreate } from '../useRecordEvent';

export type AbortionKind = components['schemas']['AbortionKind'];
export type AbortionCause = components['schemas']['AbortionCause'];
export type LossKind = components['schemas']['LossKind'];

/** event-flows 1.15 D: the causes each kind offers, in the order the form lists them. Accidente
 * comes first for an induced abortion, as the design preselects it. */
export const CAUSES: Record<AbortionKind, AbortionCause[]> = {
  NATURAL: ['HORMONAL', 'REABSORCION', 'NUTRICION', 'DESCONOCIDO'],
  INDUCIDO: [
    'ACCIDENTE',
    'ENFERMEDAD',
    'INTOXICACION_NUTRICIONAL',
    'VIRUS',
    'BACTERIA',
    'TRATAMIENTO',
  ],
};

/**
 * domain-model §3.9: the ranch settings `abortion_min_days` and `abortion_max_days`, seeded at 42
 * and 260 and not editable in the app. Only the preview uses them; the API classifies with the
 * stored settings and returns the class it used, which is what the bitácora shows.
 */
export const EARLY_LOSS_DAYS = 42;
export const LATE_LOSS_DAYS = 260;

const SERVED_STATES = new Set<AnimalDetail['repro_state']>(['SERVIDA', 'GESTANTE', 'SECA']);

const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8));

/**
 * What the API will record this loss as, by the days since her service. Null when she isn't
 * served or pregnant, or her service has no date: the API then keeps it as an abortion.
 */
export function previewLoss(
  animal: Pick<AnimalDetail, 'repro_state' | 'last_service_date'>,
  occurredOn: string,
): { loss: LossKind; days: number } | null {
  const served = animal.last_service_date;
  if (!served || !occurredOn || !SERVED_STATES.has(animal.repro_state)) return null;
  const days = Math.round((dayNumber(occurredOn) - dayNumber(served)) / 86_400_000);
  if (days < 0) return null;
  if (days < EARLY_LOSS_DAYS) return { loss: 'EARLY_EMBRYONIC_DEATH', days };
  return { loss: days < LATE_LOSS_DAYS ? 'ABORTION' : 'CALVING', days };
}

export interface AbortionDraft {
  date: string;
  kind: AbortionKind | '';
  cause: AbortionCause | '';
  illness: Illness | '';
  /** Null until the user edits it: the description then follows the cause. */
  description: string | null;
}

export const newAbortionDraft = (date: string): AbortionDraft => ({
  date,
  kind: '',
  cause: '',
  illness: '',
  description: null,
});

/** Picking a kind preselects its first cause (Accidente for an induced one, as designed). */
export function withKind(draft: AbortionDraft, kind: AbortionKind): AbortionDraft {
  return kind === 'INDUCIDO'
    ? { ...draft, kind, cause: 'ACCIDENTE', illness: '' }
    : { ...draft, kind, cause: '', illness: '' };
}

/** "Registrar aborto" stays off until the cause, and for an illness the illness, are chosen. */
export const abortionReady = (draft: AbortionDraft) =>
  Boolean(
    draft.date && draft.kind && draft.cause && (draft.cause !== 'ENFERMEDAD' || draft.illness),
  );

/** The POST body, or null while the form isn't complete. */
export function abortionBody(draft: AbortionDraft, description: string): EventCreate | null {
  if (!abortionReady(draft) || !draft.kind || !draft.cause) return null;
  return {
    occurred_on: draft.date,
    description: description.trim() || null,
    payload: {
      type: 'ABORTION',
      kind: draft.kind,
      cause: draft.cause,
      illness: draft.cause === 'ENFERMEDAD' && draft.illness ? draft.illness : null,
    },
  };
}
