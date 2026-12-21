import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { ApiError } from '../animals/list/api';
import { nextDay, type TaskView } from './taskList';

export type Task = components['schemas']['TaskOut'];
export type TaskCreate = components['schemas']['TaskCreate'];
export type TaskCategory = components['schemas']['TaskCategory'];
export type TaskFrequency = components['schemas']['TaskFrequency'];
export type TaskKind = components['schemas']['TaskKind'];

/** One request of "load more". */
export const PAGE_SIZE = 20;

/** The API's error code: `detail` when it's a string, the first field error's type otherwise. */
function fail(error: unknown, response: Response): never {
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  if (typeof detail === 'string') throw new ApiError(detail);
  if (Array.isArray(detail) && typeof detail[0]?.type === 'string') {
    throw new ApiError(detail[0].type as string);
  }
  throw new ApiError(`http_${response.status}`);
}

export const taskKeys = {
  all: ['tasks'] as const,
  list: (view: TaskView, today: string) => ['tasks', 'list', view, today] as const,
  one: (id: string) => ['tasks', 'one', id] as const,
  ranch: ['ranch', 'detail'] as const,
};

/**
 * Where the next page of a view comes from. The home ("Hoy") reads today first, then the days
 * after it: the `later` phase starts the day after today, so today stays on top of the list.
 */
export interface PageParam {
  phase: 'first' | 'later';
  cursor: string | null;
}

interface ListQuery {
  from?: string;
  to?: string;
  overdue?: boolean;
  limit: number;
  cursor?: string;
}

/** The query a page of a view asks `GET /tasks` for. Pure, so the paging is unit-tested. */
export function pageQuery(view: TaskView, today: string, param: PageParam): ListQuery {
  const query: ListQuery = { limit: PAGE_SIZE };
  if (param.cursor) query.cursor = param.cursor;
  if (view.type === 'overdue') {
    query.overdue = true;
  } else if (view.type === 'day') {
    query.from = view.day;
    query.to = view.day;
  } else if (param.phase === 'first') {
    query.from = today;
    query.to = today;
  } else {
    query.from = nextDay(today);
  }
  return query;
}

/** After a page: more of the same phase, the days after today once today is done, or the end. */
export function nextPageParam(
  view: TaskView,
  param: PageParam,
  nextCursor: string | null,
): PageParam | undefined {
  if (nextCursor) return { phase: param.phase, cursor: nextCursor };
  if (view.type === 'today' && param.phase === 'first') return { phase: 'later', cursor: null };
  return undefined;
}

export function useTaskPages(view: TaskView, today: string) {
  return useInfiniteQuery({
    queryKey: taskKeys.list(view, today),
    initialPageParam: { phase: 'first', cursor: null } as PageParam,
    queryFn: async ({ pageParam }) => {
      const { data, error, response } = await api.GET('/api/tasks', {
        params: { query: pageQuery(view, today, pageParam) },
      });
      if (!data) fail(error, response);
      return { ...data, param: pageParam };
    },
    getNextPageParam: (last) => nextPageParam(view, last.param, last.next_cursor),
  });
}

export function useTask(id: string) {
  return useQuery({
    queryKey: taskKeys.one(id),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/tasks/{task_id}', {
        params: { path: { task_id: id } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
}

/** The active ranch's head count and declared herd, for the value banner. */
export function useRanchDetail() {
  return useQuery({
    queryKey: taskKeys.ranch,
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/ranch');
      if (!data) fail(error, response);
      return data;
    },
  });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: TaskCreate) => {
      const { data, error, response } = await api.POST('/api/tasks', { body });
      if (!data) fail(error, response);
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

/** "Completada" with no event: a manual task, or an automatic one whose event is already in. */
export async function completeTask(id: string) {
  const { data, error, response } = await api.POST('/api/tasks/{task_id}/complete', {
    params: { path: { task_id: id } },
    body: { negated: false },
  });
  if (!data) fail(error, response);
  return data;
}

export async function fetchTask(id: string) {
  const { data, error, response } = await api.GET('/api/tasks/{task_id}', {
    params: { path: { task_id: id } },
  });
  if (!data) fail(error, response);
  return data;
}

export function useCompleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: completeTask,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error, response } = await api.DELETE('/api/tasks/{task_id}', {
        params: { path: { task_id: id } },
      });
      if (!data) fail(error, response);
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: taskKeys.all }),
  });
}
