import { queryOptions, useQuery } from '@tanstack/react-query';

import { api } from '../../../api/client';
import type { components } from '../../../api/schema';
import { lacksSiniiga } from './animalFacts';
import type { ListQuery, ReproGroup, ReproState } from './listState';

type Animal = components['schemas']['AnimalOut'];
type AnimalPage = components['schemas']['AnimalPage'];
type Group = components['schemas']['GroupOut'];

/**
 * The herd as saved on the device: every active animal's list row, so the lists, their search and
 * filters, a potrero's members and the bull picker answer without signal. Only the refresh in
 * src/offline fetches it; a screen reads it when the server can't answer.
 */
export interface Herd {
  animals: Animal[];
  /** False when the ranch has more animals than the device keeps. */
  complete: boolean;
}

/** The most animals kept on a device, about 2 MB of rows. */
export const HERD_LIMIT = 2000;
const PAGE = 100; // The API's largest page.

/** A refused read, named like the lists' `ApiError` (which can't be imported here: api.ts reads
 * this file). */
class HerdError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'HerdError';
  }
}

export const herdQuery = queryOptions({
  // Under the animals' key, so it goes stale with every other list.
  queryKey: ['animals', 'herd'] as const,
  queryFn: async (): Promise<Herd> => {
    const animals: Animal[] = [];
    for (let page = 1; ; page++) {
      const { data, response } = await api.GET('/api/animals', {
        params: { query: { sort: 'control_id', page, page_size: PAGE } },
      });
      if (!data) throw new HerdError(`http_${response.status}`);
      animals.push(...data.items);
      if (page * PAGE >= data.total || data.items.length === 0) return { animals, complete: true };
      if (animals.length >= HERD_LIMIT) return { animals, complete: false };
    }
  },
});

/** The saved herd, if any. Never fetches. */
export function useHerd() {
  return useQuery({ ...herdQuery, enabled: false });
}

/** One saved animal's row: names a parent, bull or calf whose own profile isn't on the device. */
export function useHerdAnimal(id: string | null | undefined): Animal | undefined {
  const herd = useHerd().data;
  return id ? herd?.animals.find((animal) => animal.id === id) : undefined;
}

// The API's cycle order (ReproState): En desarrollo first, Seca last.
const CYCLE: ReproState[] = ['VAQUILLA', 'RECIEN_PARIDA', 'ABIERTA', 'SERVIDA', 'GESTANTE', 'SECA'];

function sortKey(animal: Animal, name: string): string | number | null {
  if (name === 'repro_state') return animal.repro_state ? CYCLE.indexOf(animal.repro_state) : null;
  return animal[name as 'control_id' | 'birth_date' | 'last_calving_date'] ?? null;
}

/** The donut slice she is in; none for one that is served, which has a state of her own. */
function reproGroup({ repro_state: state }: Animal): ReproGroup | null {
  if (state === 'SERVIDA') return null;
  return state === 'GESTANTE' || state === 'SECA' ? 'PRENADAS' : 'ABIERTAS';
}

const compare = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b));

/**
 * What `GET /api/animals` would answer from the saved herd: the same filters, order and pages as
 * `list_animals` in app/api/smartbell/services/animals.py. Null when the device can't tell: the
 * bajas aren't kept, and a preset potrero needs the groups.
 */
export function localPage(
  herd: Herd,
  groups: Group[] | undefined,
  query: ListQuery,
): AnimalPage | null {
  if (query.removed_reason) return null;
  let inGroup: (animal: Animal) => boolean = () => true;
  if (query.group) {
    const uuid = /^[0-9a-f-]{36}$/i.test(query.group);
    if (!uuid && !groups) return null;
    const ids = uuid
      ? new Set([query.group])
      : new Set((groups ?? []).filter((g) => g.preset === query.group).map((g) => g.id));
    // An animal with no group is in General, the default potrero.
    inGroup = (animal) => (animal.group_id ? ids.has(animal.group_id) : query.group === 'GENERAL');
  }
  const term = query.q?.trim().toLowerCase();
  const rows = herd.animals.filter(
    (a) =>
      (!query.kind || a.kind === query.kind) &&
      (!query.sex || a.sex === query.sex) &&
      (!term ||
        a.control_id.toLowerCase().includes(term) ||
        (a.name?.toLowerCase().includes(term) ?? false)) &&
      inGroup(a) &&
      (!query.breed || a.breed === query.breed) &&
      (!query.repro || a.repro_state === query.repro) &&
      (!query.repro_group || reproGroup(a) === query.repro_group) &&
      (!query.health || a.is_sick === (query.health === 'ENFERMA')) &&
      (!query.born_from || a.birth_date >= query.born_from) &&
      (!query.born_to || a.birth_date <= query.born_to) &&
      (!query.availability || a.bull_availability === query.availability) &&
      (!query.missing_siniiga || lacksSiniiga(a)) &&
      (!query.on_ranch || a.bull_availability === 'EN_RANCHO' || a.bull_availability === 'AMBOS'),
  );
  const sort = query.sort ?? 'control_id';
  const descending = sort.startsWith('-');
  const name = descending ? sort.slice(1) : sort;
  rows.sort((a, b) => {
    const [x, y] = [sortKey(a, name), sortKey(b, name)];
    // No value goes last in both directions, and ties read in ID order.
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1;
    } else {
      const order = compare(x, y);
      if (order !== 0) return descending ? -order : order;
    }
    return compare(a.control_id, b.control_id);
  });
  const page = query.page ?? 1;
  const size = query.page_size ?? 10;
  return {
    items: rows.slice((page - 1) * size, page * size),
    total: rows.length,
    missing_siniiga_count: rows.filter(lacksSiniiga).length,
    page,
    page_size: size,
  };
}
