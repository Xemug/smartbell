import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../../api/client';
import type { components } from '../../../api/schema';
import { canTransfer } from '../../siniigaTransfers/api';
import type { Refusal } from '../forms/api';
import { animalKeys, ApiError } from '../list/api';
import { useHerdAnimal } from '../list/herd';
import type { Removal } from '../reproCull';

export type AnimalDetail = components['schemas']['AnimalDetail'];
export type AnimalEvent = components['schemas']['EventOut'];
export type CowMilk = components['schemas']['CowMilkStats'];
export type BullService = components['schemas']['BullServiceOut'];

function fail(error: unknown, response: Response): never {
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw new ApiError(
    typeof detail === 'string' && response.status < 500 ? detail : `http_${response.status}`,
  );
}

export const profileKeys = {
  animal: (id: string) => ['animals', 'detail', id] as const,
  events: (id: string) => ['animals', 'events', id] as const,
  milk: (id: string) => ['animals', 'milk', id] as const,
  services: (id: string) => ['animals', 'services', id] as const,
};

export const animalQuery = (id: string) =>
  queryOptions({
    queryKey: profileKeys.animal(id),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/animals/{animal_id}', {
        params: { path: { animal_id: id } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });

export function useAnimal(id: string | undefined) {
  return useQuery({ ...animalQuery(id ?? ''), enabled: Boolean(id) });
}

/** What names an animal beside another (a parent, a bull, a calf): her profile, or her row in the
 * herd saved on the device when the profile isn't there. */
export function useAnimalName(
  id: string | null | undefined,
): Pick<AnimalDetail, 'control_id' | 'name'> | undefined {
  const animal = useAnimal(id ?? undefined).data;
  const saved = useHerdAnimal(id);
  return animal ?? saved;
}

export const animalEventsQuery = (id: string) =>
  queryOptions({
    queryKey: profileKeys.events(id),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/animals/{animal_id}/events', {
        params: { path: { animal_id: id } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });

/** The bitácora, newest first. */
export function useAnimalEvents(id: string | undefined) {
  return useQuery({ ...animalEventsQuery(id ?? ''), enabled: Boolean(id) });
}

/** Her litres, for the Lts promedio tile. Only asked for when the user may see reports. */
export function useCowMilk(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: profileKeys.milk(id ?? ''),
    enabled: Boolean(id) && enabled,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/milk/cows/{animal_id}', {
        params: { path: { animal_id: id ?? '' } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
}

export const bullServicesQuery = (id: string) =>
  queryOptions({
    queryKey: profileKeys.services(id),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/animals/{animal_id}/services', {
        params: { path: { animal_id: id } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });

/** The cows a bull served, newest first: his reproduction history. Only asked for on a bull. */
export function useBullServices(id: string | undefined, enabled: boolean) {
  return useQuery({ ...bullServicesQuery(id ?? ''), enabled: Boolean(id) && enabled });
}

/** `deleted`: gone, the animal re-projected. `requested`: sent to an admin for approval. */
export type DeleteOutcome = 'deleted' | 'requested';

export function useDeleteEvent(animalId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (eventId: string): Promise<DeleteOutcome> => {
      const { error, response } = await api.DELETE('/api/animals/{animal_id}/events/{event_id}', {
        params: { path: { animal_id: animalId, event_id: eventId } },
      });
      if (!response.ok) fail(error, response);
      return response.status === 202 ? 'requested' : 'deleted';
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: animalKeys.all }),
  });
}

/** Drops a deleted animal's cached profile, so going back to it can't show it again. */
export function useForgetAnimal() {
  const queryClient = useQueryClient();
  return (animalId: string) =>
    queryClient.removeQueries({
      queryKey: animalKeys.all,
      predicate: (query) => query.queryKey.includes(animalId),
    });
}

export type EventUpdate = components['schemas']['EventUpdate'];

/** Changes a recorded event: its comment, or for a diet change its date and payload too. */
export function useEditEvent(animalId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ eventId, body }: { eventId: string; body: EventUpdate }) => {
      const { data, error, response } = await api.PATCH(
        '/api/animals/{animal_id}/events/{event_id}',
        {
          params: { path: { animal_id: animalId, event_id: eventId } },
          body,
        },
      );
      if (!data) fail(error, response);
      return data;
    },
    // Her profile and lists: a new date or diet can change what they show.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: animalKeys.all }),
  });
}

/** Baja of one animal. Resolves true when the animal was deleted (Error al registrar). */
export function useRemoveAnimal(animalId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (removal: Removal): Promise<boolean> => {
      const { error, response } = await api.POST('/api/animals/{animal_id}/removal', {
        params: { path: { animal_id: animalId } },
        body: removal,
      });
      if (!response.ok) fail(error, response);
      return response.status === 204;
    },
    // A deleted animal's own queries aren't refetched: they'd 404 and unmount the open profile,
    // and its success dialog with it. The page forgets them once it has left (`forgetAnimal`).
    onSuccess: (deleted) =>
      queryClient.invalidateQueries({
        queryKey: animalKeys.all,
        predicate: (query) => !deleted || !query.queryKey.includes(animalId),
      }),
  });
}

/** A refused number, with the API's own message ("Este número SINIIGA ya está registrado"). */
export class SiniigaRefused extends Error {
  constructor(
    message: string,
    /** Another ranch still has it active: the buyer can ask for it. */
    readonly transferable = false,
  ) {
    super(message);
  }
}

/** Adds, corrects or clears (null) the animal's SINIIGA. The API checks the number. */
export function useSetSiniiga(animalId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (siniiga: string | null) => {
      const { data, error, response } = await api.PATCH('/api/animals/{animal_id}', {
        params: { path: { animal_id: animalId } },
        body: { siniiga },
      });
      if (data) return data;
      const detail = (error as { detail?: unknown } | undefined)?.detail;
      const refusal = Array.isArray(detail) ? (detail[0] as Refusal) : null;
      const message = refusal?.msg;
      // Pydantic puts "Value error, " before the validator's own text.
      if (refusal && typeof message === 'string')
        throw new SiniigaRefused(message.replace(/^Value error, /, ''), canTransfer(refusal));
      fail(error, response);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: animalKeys.all }),
  });
}

export type BullAvailability = NonNullable<AnimalDetail['bull_availability']>;

/** Moves a cow to another potrero from her profile: a GROUP_CHANGE on her bitácora, which the
 * API refuses for an AUTO potrero and records in the ranch history. */
export function useChangeGroup(animalId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ toGroupId, on }: { toGroupId: string; on: string }) => {
      const { data, error, response } = await api.POST('/api/animals/{animal_id}/events', {
        params: { path: { animal_id: animalId } },
        body: { occurred_on: on, payload: { type: 'GROUP_CHANGE', to_group_id: toGroupId } },
      });
      if (!data) fail(error, response);
      return data;
    },
    // Her profile, her bitácora and every potrero list name her group.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: animalKeys.all }),
        queryClient.invalidateQueries({ queryKey: animalKeys.groups }),
      ]),
  });
}

/** A bull's availability, through the animal's PATCH so the history records it. */
export function useSetBullAvailability(animalId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (value: BullAvailability) => {
      const { data, error, response } = await api.PATCH('/api/animals/{animal_id}', {
        params: { path: { animal_id: animalId } },
        body: { bull_availability: value },
      });
      if (!data) fail(error, response);
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: animalKeys.all }),
  });
}
