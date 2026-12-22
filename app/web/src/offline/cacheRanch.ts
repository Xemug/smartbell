import type { QueryClient } from '@tanstack/react-query';

/**
 * Which ranch the cached screens belong to. Query keys don't name the ranch (a switch resets them
 * all), so a cache restored from the device must say whose it is: opening the app on another ranch,
 * from an email link say, must not show this one's cows.
 */
const KEY = ['offline', 'ranch'] as const;

export const cacheRanch = {
  of: (client: QueryClient) => client.getQueryData<string>(KEY),
  set: (client: QueryClient, ranchId: string) => client.setQueryData(KEY, ranchId),
};
