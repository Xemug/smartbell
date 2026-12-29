import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client';
import { useActiveRanch } from '../../app/useActiveRanch';
import type { components } from '../../api/schema';
import { useOptionalAuth } from '../auth/useAuth';
import { ApiError } from '../config/api';

export type OnboardingStatus = components['schemas']['OnboardingOut'];

export type OnboardingRanch = components['schemas']['OnboardingRanchIn'];

export const onboardingKey = (ranchId: string) => ['onboarding', ranchId] as const;

/** Where the account is: ranch, first cow, offer or done. Always asked again: a kept answer may be old. */
export function useOnboarding() {
  const { activeRanch } = useActiveRanch();
  return useQuery({
    queryKey: onboardingKey(activeRanch.id),
    enabled: Boolean(activeRanch.id),
    refetchOnMount: 'always',
    queryFn: async (): Promise<OnboardingStatus> => {
      const { data, response } = await api.GET('/api/onboarding/status');
      if (!data) throw new ApiError(`http_${response.status}`);
      return data;
    },
  });
}

/** The farmer's answers about the ranch. Without signal it fails at once instead of being held. */
export function useSaveRanch() {
  const queryClient = useQueryClient();
  const auth = useOptionalAuth();
  return useMutation({
    networkMode: 'always',
    mutationFn: async (body: OnboardingRanch) => {
      const { response } = await api.PUT('/api/onboarding/ranch', { body });
      if (!response.ok) throw new ApiError(`http_${response.status}`);
    },
    // Not awaited: the name, the herd and the price show on many screens, and are read again there.
    onSuccess: () => {
      void queryClient.invalidateQueries();
      auth?.refreshAccount().catch(() => undefined);
    },
  });
}

/** Skipped or taken, the offer is over. Tried again if it fails, while the farmer moves on. */
export function useMarkOfferSeen() {
  const queryClient = useQueryClient();
  const { activeRanch } = useActiveRanch();
  return useMutation({
    retry: 3,
    mutationFn: async () => {
      const { response } = await api.POST('/api/onboarding/offer/seen');
      if (!response.ok) throw new ApiError(`http_${response.status}`);
    },
    onSuccess: () =>
      queryClient.setQueryData<OnboardingStatus>(
        onboardingKey(activeRanch.id),
        (status) => status && { ...status, step: 'DONE' },
      ),
  });
}
