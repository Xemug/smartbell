import type { components } from '../../../api/schema';
import type { AnimalFormInitial } from '../../animals/forms/AnimalForm';
import { NEW_ANIMAL_PATH } from '../../animals/list/AnimalListPage';
import type { AnimalDetail } from '../../animals/profile/api';

export type CalvingTiming = components['schemas']['CalvingTiming'];

/**
 * The timing label shown before saving. The API computes the one it stores with the same rule
 * (`_calving_timing`: before the window anticipado, after it retrasado, inside it esperado), so
 * this is only a preview of it; with no window the API says esperado too.
 */
export function previewTiming(
  calving: AnimalDetail['projection']['calving'],
  occurredOn: string,
): CalvingTiming {
  if (!calving || !occurredOn) return 'ESPERADO';
  if (occurredOn < calving.start) return 'ANTICIPADO';
  return occurredOn > calving.end ? 'RETRASADO' : 'ESPERADO';
}

/**
 * The calf form's starting point (event-flows 1.15 C2): a female born on the calving date, of her
 * dam's breed, with dam = the cow that calved and sire = the bull of her last service, if known.
 */
export function calfInitial(
  dam: Pick<AnimalDetail, 'id' | 'control_id' | 'breed'>,
  birthDate: string,
  sire: Pick<AnimalDetail, 'id' | 'control_id'> | null | undefined,
): AnimalFormInitial {
  return {
    values: { sex: 'HEMBRA', birthDate, breed: dam.breed },
    dam: { kind: 'existing', id: dam.id, controlId: dam.control_id },
    sire: sire ? { kind: 'existing', id: sire.id, controlId: sire.control_id } : null,
  };
}

/** The calf of a calving saved with "Registrar después": the form starts from her dam and, when
 * given, that calving's date (a cow can have several calves still to register). */
export const newCalfPath = (damId: string, calvedOn?: string) =>
  `${NEW_ANIMAL_PATH}?madre=${damId}${calvedOn ? `&parto=${calvedOn}` : ''}`;
