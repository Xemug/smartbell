import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { CreateError, type Refusal } from '../animals/forms/api';
import { animalKeys, ApiError } from '../animals/list/api';
import { useAuth } from '../auth/useAuth';
import { taskKeys } from '../tasks/api';

export type IncomingTransfer = components['schemas']['IncomingTransferOut'];
export type TransferCreate = components['schemas']['TransferCreate'];

export const transferKeys = { all: ['siniigaTransfers'] as const };

/** The sale as the buyer states it. */
export interface Sale {
  saleDate: string;
  note: string;
  /** The buyer's ranch, when it still has the name every ranch starts with. */
  ranchName: string | null;
}

/** Whether a refused number can be asked for: the API says so, and nothing about who holds it. */
export const canTransfer = (refusal: Refusal): boolean => refusal.ctx?.transfer === 'available';

/** Asks for a number another ranch holds, registering the animal without it when it is new. */
export function useRequestTransfer() {
  const queryClient = useQueryClient();
  const { refreshAccount } = useAuth();
  return useMutation({
    mutationFn: async (body: TransferCreate) => {
      const { data, error, response } = await api.POST('/api/siniiga-transfers', { body });
      if (data) return data;
      const detail = (error as { detail?: unknown } | undefined)?.detail;
      if (Array.isArray(detail)) throw new CreateError('invalid', detail as Refusal[]);
      throw new CreateError(typeof detail === 'string' ? detail : `http_${response.status}`);
    },
    onSuccess: (_, body) => {
      // The header shows the ranch's new name. If the re-read fails, the next visit does.
      if (body.ranch_name) void refreshAccount().catch(() => undefined);
      return queryClient.invalidateQueries({ queryKey: animalKeys.all });
    },
  });
}

/** The open requests for numbers this ranch's animals hold (Dueño only), oldest first. */
export function useIncomingTransfers(enabled: boolean) {
  return useQuery({
    queryKey: transferKeys.all,
    enabled,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/siniiga-transfers');
      if (data) return data;
      const detail = (error as { detail?: unknown } | undefined)?.detail;
      throw new ApiError(typeof detail === 'string' ? detail : `http_${response.status}`);
    },
  });
}

/** `saleDate` confirms the sale on that date; null declines the request. */
export function useAnswerTransfer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, saleDate }: { id: string; saleDate: string | null }) => {
      const params = { path: { request_id: id } };
      const { error, response } =
        saleDate === null
          ? await api.POST('/api/siniiga-transfers/{request_id}/decline', { params })
          : await api.POST('/api/siniiga-transfers/{request_id}/confirm', {
              params,
              body: { sale_date: saleDate },
            });
      if (response.ok) return;
      const detail = (error as { detail?: unknown } | undefined)?.detail;
      if (Array.isArray(detail)) throw new CreateError('invalid', detail as Refusal[]);
      throw new CreateError(typeof detail === 'string' ? detail : `http_${response.status}`);
    },
    onSettled: () =>
      Promise.all(
        [transferKeys.all, taskKeys.all, animalKeys.all].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
}
