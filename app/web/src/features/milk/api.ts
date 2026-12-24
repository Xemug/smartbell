import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { subDays } from 'date-fns';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { fromIso, toIso } from '../../ui/dates';
import { animalKeys, ApiError, type Animal } from '../animals/list/api';
import { periodQuery, type Period } from './period';

export type HerdLog = components['schemas']['HerdLogOut'];
export type CowLog = components['schemas']['CowLogOut'];
export type MilkSummary = components['schemas']['MilkSummary'];
export type Bucket = components['schemas']['Bucket'];
export type MilkDestination = components['schemas']['MilkDestination'];

/** The API's error code: `detail` (or its `code`) when given, the first field error's type, or
 * `http_<status>`. */
export function fail(error: unknown, response: Response): never {
  // A 5xx is no answer, whatever its body says: saved data stays (offline/errors `noAnswer`).
  if (response.status >= 500) throw new ApiError(`http_${response.status}`);
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  if (typeof detail === 'string') throw new ApiError(detail);
  if (Array.isArray(detail) && typeof detail[0]?.type === 'string') {
    throw new ApiError(detail[0].type as string);
  }
  const code = (detail as { code?: unknown } | undefined)?.code;
  if (typeof code === 'string') throw new ApiError(code);
  throw new ApiError(`http_${response.status}`);
}

export const milkKeys = {
  all: ['milk'] as const,
  summary: (period: Period, today: string) => ['milk', 'summary', period, today] as const,
  herdLogs: (days: number, today: string) => ['milk', 'herd-logs', days, today] as const,
  cowLogs: ['milk', 'cow-logs', 'today'] as const,
  cowHistory: (id: string, start: string, end: string) =>
    ['milk', 'cow-history', id, start, end] as const,
  // Under the animals' key, so an animal edit refreshes it and a milk save does not.
  cows: [...animalKeys.all, 'milk-cows'] as const,
};

/** The production history for a rolling period ending `today`. */
export function useMilkSummary(period: Period, today: string) {
  return useQuery({
    queryKey: milkKeys.summary(period, today),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/milk/summary', {
        params: { query: periodQuery(period, today) },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
}

/** The herd logs of the last `days` days, newest first (S2's "Últimos 7 días"). */
export function useHerdLogs(days: number, today: string) {
  return useQuery({
    queryKey: milkKeys.herdLogs(days, today),
    queryFn: async () => {
      const start = toIso(subDays(fromIso(today), days - 1));
      const { data, error, response } = await api.GET('/api/milk/herd-logs', {
        params: { query: { start, end: today } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
}

/** The ranch's cow logs for today (the server's today). */
export function useTodayCowLogs() {
  return useQuery({
    queryKey: milkKeys.cowLogs,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/milk/cow-logs');
      if (!data) fail(error, response);
      return data;
    },
  });
}

const PAGE = 100; // The API's largest page.

/** Every active cow of the ranch, read in pages: the list API has no lactation filter, so the
 * per-cow log picks the cows in milk from these, and names logged cows from them too. */
export function useCows() {
  return useQuery({
    queryKey: milkKeys.cows,
    queryFn: async () => {
      const cows: Animal[] = [];
      for (let page = 1; ; page++) {
        const { data, error, response } = await api.GET('/api/animals', {
          params: { query: { kind: 'VACA', sort: 'control_id', page, page_size: PAGE } },
        });
        if (!data) fail(error, response);
        cows.push(...data.items);
        if (page * PAGE >= data.total || data.items.length === 0) break;
      }
      return cows;
    },
  });
}

/** The destinations in the order every screen lists them (Tanque, Vaquillas, Antibióticos). */
export const DESTINATIONS: MilkDestination[] = ['TANQUE', 'BECERRAS', 'ANTIBIOTICOS'];

/** One cow's logs between two days, newest first: her history list and milking curve. */
export function useCowHistory(id: string, start: string, end: string, enabled = true) {
  return useQuery({
    queryKey: milkKeys.cowHistory(id, start, end),
    enabled,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/milk/cows/{animal_id}/logs', {
        params: { path: { animal_id: id }, query: { start, end } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
}

export function useDeleteCowLog() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (log: Pick<CowLog, 'animal_id' | 'date' | 'destination'>) => {
      const { error, response } = await api.DELETE(
        '/api/milk/cow-logs/{animal_id}/{day}/{destination}',
        {
          params: {
            path: { animal_id: log.animal_id, day: log.date, destination: log.destination },
          },
        },
      );
      if (!response.ok) fail(error, response);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: milkKeys.all }),
  });
}

export function useDeleteHerdLog() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (day: string) => {
      const { error, response } = await api.DELETE('/api/milk/herd-logs/{day}', {
        params: { path: { day } },
      });
      if (!response.ok) fail(error, response);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: milkKeys.all }),
  });
}
