import type { Task } from './api';

/** A task as `GET /tasks` returns it: an open one-off manual task, due 2026-12-20. */
export function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 't-1',
    source: 'MANUAL',
    kind: 'MANUAL',
    title: 'Hacer inventario de farmacia',
    due_date: '2026-12-20',
    frequency: 'ONCE',
    category: 'OTRA',
    animal_id: null,
    animal_control_id: null,
    assignee_user_id: null,
    notes: null,
    status: 'OPEN',
    completed_by: null,
    completed_at: null,
    linked_event_id: null,
    alert_id: null,
    completion_rule: null,
    priority: 3,
    promo: false,
    ...overrides,
  };
}
