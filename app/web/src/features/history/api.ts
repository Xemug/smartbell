import { useInfiniteQuery } from '@tanstack/react-query';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { ApiError } from '../animals/list/api';

export type HistoryItem = components['schemas']['HistoryItemOut'];
export type HistoryCategory = components['schemas']['HistoryCategory'];
export type HistoryKey = components['schemas']['HistoryKey'];
export type HistoryUser = components['schemas']['HistoryUser'];
export type Role = components['schemas']['Role'];

export const HISTORY_PATH = '/historial';

/** One request of the infinite scroll. */
export const PAGE_SIZE = 30;

/** The feed's filters; empty fields don't filter. Dates are ISO ranch days, both included. */
export interface HistoryFilters {
  category?: HistoryCategory;
  role?: Role;
  from?: string;
  to?: string;
  /** A cow's control ID, matched whole. */
  animal?: string;
}

/** The query one page asks `GET /history` for. Pure, so it's unit-tested. */
export function historyQuery(filters: HistoryFilters, cursor: string | null) {
  const query: HistoryFilters & { limit: number; cursor?: string } = { limit: PAGE_SIZE };
  if (filters.category) query.category = filters.category;
  if (filters.role) query.role = filters.role;
  if (filters.from) query.from = filters.from;
  if (filters.to) query.to = filters.to;
  const animal = filters.animal?.trim();
  if (animal) query.animal = animal;
  if (cursor) query.cursor = cursor;
  return query;
}

export function useHistoryPages(filters: HistoryFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['history', filters] as const,
    enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const { data, error, response } = await api.GET('/api/history', {
        params: { query: historyQuery(filters, pageParam) },
      });
      if (!data) {
        const detail = (error as { detail?: unknown } | undefined)?.detail;
        throw new ApiError(typeof detail === 'string' ? detail : `http_${response.status}`);
      }
      return data;
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
}

/** Consecutive entries of the same ranch day, newest day first, as the API sends them. */
export function groupByDay(items: HistoryItem[]): { day: string; items: HistoryItem[] }[] {
  const days: { day: string; items: HistoryItem[] }[] = [];
  for (const item of items) {
    const last = days[days.length - 1];
    if (last?.day === item.day) last.items.push(item);
    else days.push({ day: item.day, items: [item] });
  }
  return days;
}

// Ranches are in Mexico (the API's RANCH_TIMEZONE): the time goes with the ranch day it's grouped
// under, whatever zone the browser is in.
const ranchClock = new Intl.DateTimeFormat('es-MX', {
  timeZone: 'America/Mexico_City',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** HH:mm on the ranch's clock. */
export const ranchTime = (createdAt: string): string => ranchClock.format(new Date(createdAt));
