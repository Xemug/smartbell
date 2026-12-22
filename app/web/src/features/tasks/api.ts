import {
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { isRefused } from '../../offline/errors';
import { useOnline } from '../../offline/useOnline';
import { useUnreachable } from '../../offline/useUnreachable';
import { todayIso } from '../../ui/dates';
import { ApiError } from '../animals/list/api';
import { nextDay, tasksOf, type TaskView } from './taskList';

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
  if (typeof detail === 'string' && response.status < 500) throw new ApiError(detail);
  if (Array.isArray(detail) && typeof detail[0]?.type === 'string') {
    throw new ApiError(detail[0].type as string);
  }
  throw new ApiError(`http_${response.status}`);
}

export const taskKeys = {
  all: ['tasks'] as const,
  list: (view: TaskView, today: string) => ['tasks', 'list', view, today] as const,
  one: (id: string) => ['tasks', 'one', id] as const,
  open: ['tasks', 'open'] as const,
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

/** The open tasks saved on the device, past-due and from today on, each in the API's order. */
export interface OpenTasks {
  overdue: Task[];
  upcoming: Task[];
}

const OPEN_PAGE = 200; // The API's largest page.
/** The most kept of each half: the nearest days come first. */
export const OPEN_TASKS_LIMIT = 400;

/** Fetched only by the refresh in src/offline; a screen reads it when the server can't answer. */
export const openTasksQuery = (today: string = todayIso()) =>
  queryOptions({
    queryKey: taskKeys.open,
    queryFn: async (): Promise<OpenTasks> => {
      const read = async (query: Omit<ListQuery, 'limit' | 'cursor'>) => {
        const tasks: Task[] = [];
        let cursor: string | undefined;
        do {
          const { data, error, response } = await api.GET('/api/tasks', {
            params: { query: { ...query, limit: OPEN_PAGE, ...(cursor && { cursor }) } },
          });
          if (!data) fail(error, response);
          tasks.push(...data.items);
          cursor = data.next_cursor ?? undefined;
        } while (cursor && tasks.length < OPEN_TASKS_LIMIT);
        return tasks;
      };
      const [overdue, upcoming] = await Promise.all([
        read({ overdue: true }),
        read({ from: today }),
      ]);
      return { overdue, upcoming };
    },
  });

/** The home's list: pages from the server, or the saved open tasks when it can't answer. */
export function useTaskPages(view: TaskView, today: string) {
  const online = useOnline();
  const saved = useQuery({ ...openTasksQuery(today), enabled: false });
  const pages = useInfiniteQuery({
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
  const unreachable = useUnreachable(pages);
  // Pages with more behind them can't go on without the server: the saved tasks are all there.
  const whole = pages.data && !pages.hasNextPage && pages.dataUpdatedAt >= saved.dataUpdatedAt;
  const local = unreachable && saved.data && !whole ? saved.data : null;
  const read = isRefused(pages) ? undefined : pages.data;
  const known = Boolean(local ?? read);
  const tasks = useMemo(
    () => (local ? tasksOf(local, view, today) : read?.pages.flatMap((page) => page.items)),
    // The view is a new object each render: its parts are what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [local, read, view.type, view.type === 'day' ? view.day : null, today],
  );
  return {
    tasks: tasks ?? [],
    isSuccess: known,
    isPending: !known && pages.isPending && online,
    isError: !known && pages.isError,
    isFetching: pages.isFetching,
    isFetchingNextPage: pages.isFetchingNextPage,
    // Without signal there is no next page to ask for.
    hasNextPage: online && !local && pages.hasNextPage,
    fetchNextPage: pages.fetchNextPage,
    refetch: pages.refetch,
    notOnDevice: !online && !known,
    asOf: local ? saved.dataUpdatedAt : pages.dataUpdatedAt,
    unreachable,
  };
}

/** One task; its row among the saved open tasks when the server can't answer (the same shape). */
export function useTask(id: string) {
  const online = useOnline();
  const saved = useQuery({ ...openTasksQuery(), enabled: false });
  const task = useQuery({
    queryKey: taskKeys.one(id),
    queryFn: async () => {
      const { data, error, response } = await api.GET('/api/tasks/{task_id}', {
        params: { path: { task_id: id } },
      });
      if (!data) fail(error, response);
      return data;
    },
  });
  const unreachable = useUnreachable(task);
  const local =
    unreachable && saved.data && (!task.data || task.dataUpdatedAt < saved.dataUpdatedAt)
      ? [...saved.data.overdue, ...saved.data.upcoming].find((row) => row.id === id)
      : undefined;
  const data = isRefused(task) ? undefined : (local ?? task.data);
  return {
    data,
    error: task.error,
    isError: !data && task.isError,
    refetch: task.refetch,
    notOnDevice: !online && !data,
    asOf: local ? saved.dataUpdatedAt : task.dataUpdatedAt,
    unreachable,
  };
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
