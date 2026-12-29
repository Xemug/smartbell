import { addDays, format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';

import type { components } from '../../api/schema';
import type { EventKind } from '../events/eventTypes';

type Task = components['schemas']['TaskOut'];
type TaskKind = components['schemas']['TaskKind'];

export const TASKS_PATH = '/tareas';
export const NEW_TASK_PATH = '/tareas/nueva';
export const TASK_ROUTE = '/tareas/:id';
export const taskPath = (id: string) => `/tareas/${id}`;
/** The deletion requests a review task opens (features/deletionRequests). */
export const DELETION_REQUESTS_PATH = '/solicitudes';
/** Where a ranch answers who bought its animals (features/siniigaTransfers). */
export const SINIIGA_TRANSFERS_PATH = '/solicitudes-siniiga';

/** $175 MXN of extra profit per registered cow a month: the $2,100 a year of domain-model §7.5,
 * shown monthly because that is how a farmer sees cash flow (founder, 2026-12-29). */
export const VALUE_PER_COW_MONTHLY_MXN = 2100 / 12;

// --- Views ---------------------------------------------------------------------------------------

/** What the tasks page lists: today then later days, the past-due tasks, or one picked day. */
export type TaskView = { type: 'today' } | { type: 'overdue' } | { type: 'day'; day: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The view kept in the URL (`?vista=vencidas`, `?dia=2026-12-24`), so back returns to it. */
export function viewFromParams(params: URLSearchParams): TaskView {
  const day = params.get('dia');
  if (day && ISO_DAY.test(day) && !Number.isNaN(parseISO(day).getTime())) {
    return { type: 'day', day };
  }
  if (params.get('vista') === 'vencidas') return { type: 'overdue' };
  return { type: 'today' };
}

export function viewParams(view: TaskView): Record<string, string> {
  if (view.type === 'day') return { dia: view.day };
  if (view.type === 'overdue') return { vista: 'vencidas' };
  return {};
}

export const nextDay = (iso: string): string => format(addDays(parseISO(iso), 1), 'yyyy-MM-dd');

/**
 * A view of the open tasks saved on the device, as the API would list it. They may have been read
 * on an earlier day, so `today` decides again which are past due. Within a day they keep the API's
 * order (§3.3); past-due days go newest first.
 */
export function tasksOf(
  saved: { overdue: readonly Task[]; upcoming: readonly Task[] },
  view: TaskView,
  today: string,
): Task[] {
  const tasks = [...saved.overdue, ...saved.upcoming];
  if (view.type === 'day') return tasks.filter((task) => task.due_date === view.day);
  const byDay = (a: Task, b: Task) =>
    a.due_date === b.due_date ? 0 : a.due_date < b.due_date ? -1 : 1;
  return view.type === 'overdue'
    ? tasks.filter((task) => task.due_date < today).sort((a, b) => byDay(b, a))
    : tasks.filter((task) => task.due_date >= today).sort(byDay);
}

// --- Grouping ------------------------------------------------------------------------------------

export interface DayGroup {
  day: string;
  tasks: Task[];
}

export interface MonthGroup {
  /** `yyyy-MM`. */
  month: string;
  days: DayGroup[];
}

/**
 * Month bars and day headings, in the order the API sent the tasks: by day then the §3.3
 * priority (newest day first in the past-due view). Pages are concatenated before grouping, so a
 * day split across two pages stays one group.
 */
export function groupTasks(tasks: readonly Task[]): MonthGroup[] {
  const months: MonthGroup[] = [];
  for (const task of tasks) {
    const month = task.due_date.slice(0, 7);
    let monthGroup = months.at(-1);
    if (monthGroup?.month !== month) {
      monthGroup = { month, days: [] };
      months.push(monthGroup);
    }
    let dayGroup = monthGroup.days.at(-1);
    if (dayGroup?.day !== task.due_date) {
      dayGroup = { day: task.due_date, tasks: [] };
      monthGroup.days.push(dayGroup);
    }
    dayGroup.tasks.push(task);
  }
  return months;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Mayo 2024", for the month bar "Tareas Mayo 2024". */
export const monthLabel = (month: string): string =>
  capitalize(format(parseISO(`${month}-01`), 'MMMM yyyy', { locale: es }));

/** The day heading: "Martes 4" (bold) and "de Mayo de 2024". */
export function dayLabel(day: string): { lead: string; rest: string } {
  const date = parseISO(day);
  return {
    lead: capitalize(format(date, 'EEEE d', { locale: es })),
    rest: `de ${capitalize(format(date, 'MMMM', { locale: es }))} de ${format(date, 'yyyy')}`,
  };
}

// --- What a tap does -----------------------------------------------------------------------------

/** The event form an automatic task opens (`openEvent`), by task kind. */
export const TASK_EVENTS: Partial<Record<TaskKind, EventKind>> = {
  HEAT_OBSERVE: 'HEAT',
  INSEMINATE: 'HEAT',
  PREG_CONFIRM: 'PREGNANCY_CHECK',
  CALVING_OBSERVE: 'CALVING',
  HEALTH_FOLLOWUP: 'TREATMENT_FOLLOWUP',
  DIET_CHANGE: 'DIET_CHANGE',
};

/**
 * Kinds that close on a condition, not a click (the API refuses "Completada" on them). A deletion
 * review closes when its request is approved or rejected, a SINIIGA transfer when it is answered.
 */
export const RULE_KINDS: ReadonlySet<TaskKind> = new Set([
  'REGISTER_ANIMALS',
  'BUY_PLAN',
  'FIRST_EVENT',
  'DELETION_REVIEW',
  'MISSING_SINIIGA',
  'SINIIGA_TRANSFER',
]);

export type TaskAction =
  | { type: 'event'; kind: EventKind; animalId: string }
  | { type: 'navigate'; to: string }
  | { type: 'complete' }
  | { type: 'plan' }
  | { type: 'detail' };

/**
 * Automatic tasks with an event form open it; the onboarding rules go where they are done; every
 * other task (manual ones, and automatic ones with no form yet) opens its detail.
 */
export function taskAction(
  task: Task,
  paths: { newAnimal: string; profile: (id: string) => string },
  canRecord: boolean,
): TaskAction {
  const event = TASK_EVENTS[task.kind];
  if (task.source === 'AUTOMATIC' && event && task.animal_id && canRecord) {
    return { type: 'event', kind: event, animalId: task.animal_id };
  }
  switch (task.kind) {
    case 'ONBOARDING_TUTORIAL':
      return { type: 'complete' };
    case 'REGISTER_ANIMALS':
      return { type: 'navigate', to: paths.newAnimal };
    case 'BUY_PLAN':
      return { type: 'plan' };
    case 'DELETION_REVIEW':
      return { type: 'navigate', to: DELETION_REQUESTS_PATH };
    case 'SINIIGA_TRANSFER':
      return { type: 'navigate', to: SINIIGA_TRANSFERS_PATH };
    case 'FIRST_EVENT':
    case 'HEIFER_TO_REGISTER':
      if (task.animal_id) return { type: 'navigate', to: paths.profile(task.animal_id) };
      return { type: 'detail' };
    default:
      return { type: 'detail' };
  }
}

/** Whether the detail offers "Completada". Recording, or closing an alert, takes EVENTS_RECORD. */
export function canComplete(task: Task, canRecord: boolean): boolean {
  if (task.status !== 'OPEN' || RULE_KINDS.has(task.kind)) return false;
  return task.alert_id === null || canRecord;
}

// --- The value banner ----------------------------------------------------------------------------

export interface BannerValues {
  registered: number;
  declared: number;
  current: number;
  total: number;
}

/** Shown while fewer cows are registered than were declared; hidden with no declared herd. */
export function bannerValues(registered: number, declared: number | null): BannerValues | null {
  if (!declared || registered >= declared) return null;
  return {
    registered,
    declared,
    current: registered * VALUE_PER_COW_MONTHLY_MXN,
    total: declared * VALUE_PER_COW_MONTHLY_MXN,
  };
}

export const formatMxn = (amount: number): string =>
  new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: 0,
  }).format(amount);
