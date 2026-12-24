import { useQuery } from '@tanstack/react-query';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { ApiError, animalKeys } from '../animals/list/api';
import type { Category } from '../reports/overview/filters';

export type Dashboard = components['schemas']['DashboardOut'];
export type HeatWatch = components['schemas']['HeatWatchOut'];
export type Pregnancy = components['schemas']['PregnancyOut'];

export const dashboardKeys = {
  // Under the animals' key: whatever changes an animal changes the board.
  board: (category: Category, today: string) =>
    [...animalKeys.all, 'dashboard', category, today] as const,
};

/**
 * Today's board for cows or heifers. While the other category loads, the last answer stays as a
 * placeholder for the counters, which are the ranch's; its tiles must not be shown as the new ones.
 */
export function useDashboard(category: Category, today: string) {
  return useQuery({
    queryKey: dashboardKeys.board(category, today),
    placeholderData: (last: Dashboard | undefined) => last,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/dashboard', {
        params: { query: { category } },
      });
      if (data) return data;
      const detail = (error as { detail?: unknown } | undefined)?.detail;
      throw new ApiError(
        typeof detail === 'string' && response.status < 500 ? detail : `http_${response.status}`,
      );
    },
  });
}
