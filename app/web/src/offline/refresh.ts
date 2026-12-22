import {
  CancelledError,
  onlineManager,
  type FetchQueryOptions,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';

import { getActiveRanchId } from '../api/client';
import type { Permission } from '../app/useActiveRanch';
import { todayIso, toIso } from '../ui/dates';
import { groupListQuery, type Animal } from '../features/animals/list/api';
import { herdQuery } from '../features/animals/list/herd';
import {
  animalEventsQuery,
  animalQuery,
  bullServicesQuery,
  profileKeys,
  type AnimalDetail,
} from '../features/animals/profile/api';
import { membersQuery } from '../features/config/users/api';
import { heiferGroupsQuery } from '../features/groups/api';
import { openTasksQuery, type OpenTasks } from '../features/tasks/api';
import { noAnswer } from './errors';

/**
 * How many animals keep their whole profile on the device. The rest of the herd still shows in the
 * lists; a profile outside these is kept once it is opened with signal.
 */
export const PROFILE_LIMIT = 200;
/** Profiles read at a time (two requests each), so the screen in use still gets its turn. */
const AT_ONCE = 2;

/** The signal, the ranch or the session changed under the refresh: the next one starts over. */
class Stopped extends Error {}

export interface RefreshScope {
  ranchId: string;
  can: (permission: Permission) => boolean;
  signal: AbortSignal;
  /** Animals with an event just sent: read again whatever their row says, and taken off here. */
  touched: Set<string>;
}

/**
 * Reads what the barn needs into the query cache, which is stored on the device: the herd's rows,
 * the potreros, the open tasks and the first `PROFILE_LIMIT` profiles. The lists are read every
 * time; a profile only when it is missing, from another day (her windows and days in milk move) or
 * behind her list row. Resolves false if it was cut short.
 */
export async function refreshOfflineData(
  client: QueryClient,
  { ranchId, can, signal, touched }: RefreshScope,
): Promise<boolean> {
  if (!can('ANIMALS_VIEW')) return true;

  /** One query, read again. Undefined when the server refused it: the rest goes on. */
  const read = async <T, K extends QueryKey>(
    query: FetchQueryOptions<T, Error, T, K>,
  ): Promise<T | undefined> => {
    // Query keys don't name the ranch, so nothing may be read once it is no longer the active one.
    if (signal.aborted || !onlineManager.isOnline() || getActiveRanchId() !== ranchId)
      throw new Stopped();
    try {
      return await client.fetchQuery({ ...query, staleTime: 0, retry: false });
    } catch (error) {
      if (noAnswer(error) || error instanceof CancelledError) throw new Stopped();
      console.warn('offline data: refused', query.queryKey, error);
      return undefined;
    }
  };

  try {
    const [herd, tasks] = await Promise.all([
      read(herdQuery),
      read(openTasksQuery()),
      read(groupListQuery),
      read(heiferGroupsQuery),
      can('USERS_VIEW') ? read(membersQuery) : undefined,
    ]);
    const queue = profilesToKeep(herd?.animals ?? [], tasks, touched).filter(
      (animal) => touched.has(animal.id) || isBehind(client, animal),
    );
    const worker = async () => {
      for (let animal = queue.shift(); animal; animal = queue.shift()) {
        const { id, sex } = animal;
        touched.delete(id);
        try {
          await Promise.all([
            read(animalQuery(id)),
            read(animalEventsQuery(id)),
            sex === 'MACHO' ? read(bullServicesQuery(id)) : undefined,
          ]);
        } catch (error) {
          touched.add(id);
          throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    return true;
  } catch (error) {
    if (!(error instanceof Stopped)) console.error('offline data: refresh failed', error);
    return false;
  }
}

/** Her latest reproduction or health date, for "most recent first"; ISO days sort as text. */
const lastActivity = (animal: Animal) =>
  [
    animal.birth_date,
    animal.last_calving_date,
    animal.last_heat_date,
    animal.last_service_date,
    animal.pregnancy_confirmed_date,
    animal.sick_since,
  ].reduce<string>((latest, day) => (day && day > latest ? day : latest), '');

/** Whose profiles are kept: just written, then in an open task (soonest first), then most recent. */
export function profilesToKeep(
  herd: Animal[],
  tasks: OpenTasks | undefined,
  touched: ReadonlySet<string> = new Set(),
): Animal[] {
  const byId = new Map(herd.map((animal) => [animal.id, animal]));
  const inTasks = [...(tasks?.overdue ?? []), ...(tasks?.upcoming ?? [])].map((t) => t.animal_id);
  const recent = [...herd].sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
  const ids = new Set([...touched, ...inTasks, ...recent.map((animal) => animal.id)]);
  return [...ids].flatMap((id) => byId.get(id ?? '') ?? []).slice(0, PROFILE_LIMIT);
}

function isBehind(client: QueryClient, row: Animal): boolean {
  const kept = client.getQueryState<AnimalDetail>(profileKeys.animal(row.id));
  if (!kept?.data) return true;
  // Everything read with a profile: one that failed is read again, not left out until tomorrow.
  const reads = [
    kept,
    client.getQueryState(profileKeys.events(row.id)),
    ...(row.sex === 'MACHO' ? [client.getQueryState(profileKeys.services(row.id))] : []),
  ];
  if (reads.some((read) => !read?.data || toIso(new Date(read.dataUpdatedAt)) !== todayIso()))
    return true;
  const detail = kept.data;
  return (Object.keys(row) as (keyof Animal)[]).some((key) => row[key] !== detail[key]);
}
