import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import { api } from '../../../api/client';
import type { components } from '../../../api/schema';
import { isRefused } from '../../../offline/errors';
import { useOnline } from '../../../offline/useOnline';
import { useUnreachable } from '../../../offline/useUnreachable';
import { lacksSiniiga } from './animalFacts';
import { localPage, useHerd } from './herd';
import type { Removal } from '../reproCull';
import { LIST_KINDS, type ListKind, type ListQuery } from './listState';

export type Animal = components['schemas']['AnimalOut'];
export type Group = components['schemas']['GroupOut'];

/** The API's error code (`detail`), or `http_<status>` when it sent none. */
export class ApiError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ApiError';
  }
}

function fail(error: unknown, response: Response): never {
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw new ApiError(
    typeof detail === 'string' && response.status < 500 ? detail : `http_${response.status}`,
  );
}

export const animalKeys = {
  all: ['animals'] as const,
  list: (query: ListQuery) => ['animals', 'list', query] as const,
  // Not 'count': caches saved on phones hold a plain number under that key.
  counts: (kind: ListKind) => ['animals', 'counts', kind] as const,
  groups: ['groups'] as const,
};

/**
 * One page of a list. The previous page stays on screen while the next one loads. When the server
 * can't answer (no signal, or a request that got none), the page is worked out from the herd saved
 * on the device, so search, filters and paging go on working.
 */
export function useAnimalPage(query: ListQuery) {
  const online = useOnline();
  const herd = useHerd();
  const groups = useQuery({ ...groupListQuery, enabled: false });
  const page = useQuery({
    queryKey: animalKeys.list(query),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/animals', { params: { query } });
      if (!data) fail(error, response);
      return data;
    },
    placeholderData: keepPreviousData,
  });
  const unreachable = useUnreachable(page);
  // This very page, read after the herd was: at least as good as what the herd can tell.
  const own =
    page.data && !page.isPlaceholderData && page.dataUpdatedAt >= herd.dataUpdatedAt
      ? page.data
      : null;
  const asked = JSON.stringify(query);
  const local = useMemo(
    () =>
      unreachable && !own && herd.data
        ? localPage(herd.data, groups.data, JSON.parse(asked) as ListQuery)
        : null,
    [unreachable, own, herd.data, groups.data, asked],
  );
  // Offline, the previous page would pass for the one asked for.
  const stale = isRefused(page) || (!online && page.isPlaceholderData);
  const data = local ?? (stale ? undefined : page.data);
  return {
    data,
    isPending: !data && page.isPending,
    isError: !data && page.isError,
    isFetching: page.isFetching,
    refetch: page.refetch,
    /** No signal, and the device can't tell either. */
    notOnDevice: !online && !data,
    /** For `DataAsOf`: when `data` was read, and whether that is all there is for now. */
    asOf: local ? herd.dataUpdatedAt : page.dataUpdatedAt,
    unreachable,
    /** `data` comes from a herd too big to be kept whole. */
    partial: local !== null && herd.data?.complete === false,
  };
}

/** How many active animals a list holds, and how many of them lack a SINIIGA. */
export function useKindCount(kind: ListKind) {
  const online = useOnline();
  const herd = useHerd().data;
  const count = useQuery({
    queryKey: animalKeys.counts(kind),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/animals', {
        params: { query: { kind: LIST_KINDS[kind], page_size: 1 } },
      });
      if (!data) fail(error, response);
      return { total: data.total, missingSiniiga: data.missing_siniiga_count };
    },
  });
  // Offline, the same animals the list shows.
  const local =
    !online && herd?.complete
      ? herd.animals.filter((animal) => animal.kind === LIST_KINDS[kind])
      : undefined;
  return {
    data: local
      ? { total: local.length, missingSiniiga: local.filter(lacksSiniiga).length }
      : count.data,
  };
}

export const groupListQuery = queryOptions({
  queryKey: animalKeys.groups,
  queryFn: async () => {
    const { data, error, response } = await api.GET('/api/groups');
    if (!data) fail(error, response);
    return data;
  },
});

export function useGroups() {
  return useQuery(groupListQuery);
}

export interface RemovalResult {
  removed: string[];
  failed: { id: string; code: string }[];
}

/**
 * Baja of each animal, one request each so one refusal (an animal in use, say) doesn't stop the
 * rest. Resolves with what went through and what didn't.
 */
export function useRemoveAnimals() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      ids,
      removal,
    }: {
      ids: string[];
      removal: Removal;
    }): Promise<RemovalResult> => {
      const result: RemovalResult = { removed: [], failed: [] };
      for (const id of ids) {
        let outcome;
        try {
          outcome = await api.POST('/api/animals/{animal_id}/removal', {
            params: { path: { animal_id: id } },
            body: removal,
          });
        } catch {
          // A dropped connection: keep going, so the result still says what went through.
          result.failed.push({ id, code: 'network' });
          continue;
        }
        const { error, response } = outcome;
        if (response.ok) {
          result.removed.push(id);
        } else {
          const detail = (error as { detail?: unknown } | undefined)?.detail;
          result.failed.push({
            id,
            code:
              typeof detail === 'string' && response.status < 500
                ? detail
                : `http_${response.status}`,
          });
        }
      }
      return result;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: animalKeys.all }),
  });
}
