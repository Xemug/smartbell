import { DESTINATIONS, type HerdLog, type MilkDestination } from './api';
import { MAX_HERD_LITERS, overMax } from './format';

/** The herd log form's three fields (Tanque, Vaquillas, Antibióticos), as typed. */
export type HerdDraft = Record<MilkDestination, string>;

export const EMPTY_DRAFT: HerdDraft = { TANQUE: '', BECERRAS: '', ANTIBIOTICOS: '' };

/** A stored log, back in the form to correct it (zeros left empty). */
export function draftOf(log: HerdLog): HerdDraft {
  const draft = { ...EMPTY_DRAFT };
  for (const destination of DESTINATIONS) {
    const value = Number(log.by_destination[destination] ?? 0);
    draft[destination] = value ? String(value) : '';
  }
  return draft;
}

/** Something typed in at least one field: an all-empty log is refused. */
export const draftFilled = (draft: HerdDraft) =>
  DESTINATIONS.some((destination) => draft[destination] !== '');

/** The three together, as the server stores their sum in a column of the same size. */
export const draftTotalTooMuch = (draft: HerdDraft) =>
  DESTINATIONS.reduce((sum, destination) => sum + (Number(draft[destination]) || 0), 0) >
  MAX_HERD_LITERS;

export const draftTooMuch = (draft: HerdDraft) =>
  DESTINATIONS.some((destination) => overMax(draft[destination], MAX_HERD_LITERS)) ||
  draftTotalTooMuch(draft);

/** The request's litres by destination: an empty field is zero, as on the server. */
export function draftBody(draft: HerdDraft): Record<MilkDestination, string> {
  return {
    TANQUE: draft.TANQUE || '0',
    BECERRAS: draft.BECERRAS || '0',
    ANTIBIOTICOS: draft.ANTIBIOTICOS || '0',
  };
}
