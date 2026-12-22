import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { animalKeys, ApiError } from '../animals/list/api';
import { taskKeys } from '../tasks/api';

export type PendingDeletion = components['schemas']['PendingDeletionOut'];

export const deletionRequestKeys = {
  all: ['deletionRequests'] as const,
};

/** The API's error code (`request_closed`, `animal_removed`, …) or `http_<status>`. */
function fail(error: unknown, response: Response): never {
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw new ApiError(typeof detail === 'string' ? detail : `http_${response.status}`);
}

/** The ranch's pending deletion requests, oldest first (ANIMALS_DELETE only). */
export function usePendingDeletions(enabled: boolean) {
  return useQuery({
    queryKey: deletionRequestKeys.all,
    enabled,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/deletion-requests');
      if (!data) fail(error, response);
      return data;
    },
  });
}

export type Decision = 'approve' | 'reject';

/**
 * Approves (deletes the event, re-projects the animal) or rejects a request. Either way the list,
 * the tasks (its review task closes) and the animal's cached profile and bitácora are refreshed.
 */
export function useDecideDeletion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, decision }: { id: string; decision: Decision }) => {
      const path =
        decision === 'approve'
          ? '/api/deletion-requests/{request_id}/approve'
          : '/api/deletion-requests/{request_id}/reject';
      const { error, response } = await api.POST(path, {
        params: { path: { request_id: id } },
      });
      if (!response.ok) fail(error, response);
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: deletionRequestKeys.all }),
        queryClient.invalidateQueries({ queryKey: taskKeys.all }),
        queryClient.invalidateQueries({ queryKey: animalKeys.all }),
      ]),
  });
}
