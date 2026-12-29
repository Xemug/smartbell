import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client';
import { useActiveRanch } from '../../app/useActiveRanch';
import type { components } from '../../api/schema';
import { ApiError } from '../config/api';

export type OnboardingStatus = components['schemas']['OnboardingOut'];

export const onboardingKey = (ranchId: string) => ['onboarding', ranchId] as const;

/** Where the account is: first cow, offer or done. Always asked again: a kept answer may be old. */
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
