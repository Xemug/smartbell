import { describe, expect, it } from 'vitest';

import { nextPageParam, pageQuery, PAGE_SIZE } from './api';
import {
  bannerValues,
  canComplete,
  dayLabel,
  formatMxn,
  groupTasks,
  monthLabel,
  taskAction,
  viewFromParams,
  viewParams,
} from './taskList';
import { task } from './testData';

const paths = { newAnimal: '/vacas/nueva', profile: (id: string) => `/vacas/${id}` };

describe('grouping', () => {
  it('groups by month then day, keeping the order the API sent', () => {
    const groups = groupTasks([
      task({ id: 'a', due_date: '2024-05-04' }),
      task({ id: 'b', due_date: '2024-05-04' }),
      task({ id: 'c', due_date: '2024-05-05' }),
      task({ id: 'd', due_date: '2024-06-05' }),
    ]);
    expect(
      groups.map((m) => [m.month, m.days.map((d) => [d.day, d.tasks.map((t) => t.id)])]),
    ).toEqual([
      [
        '2024-05',
        [
          ['2024-05-04', ['a', 'b']],
          ['2024-05-05', ['c']],
        ],
      ],
      ['2024-06', [['2024-06-05', ['d']]]],
    ]);
  });

  it('labels months and days in Spanish, as drawn', () => {
    expect(monthLabel('2024-05')).toBe('Mayo 2024');
    expect(dayLabel('2024-05-07')).toEqual({ lead: 'Martes 7', rest: 'de Mayo de 2024' });
  });
});

describe('paging', () => {
  const today = '2026-12-20';

  it('reads today first, then the days after it', () => {
    const view = { type: 'today' } as const;
    expect(pageQuery(view, today, { phase: 'first', cursor: null })).toEqual({
      limit: PAGE_SIZE,
      from: today,
      to: today,
    });
    expect(nextPageParam(view, { phase: 'first', cursor: null }, 'c1')).toEqual({
      phase: 'first',
      cursor: 'c1',
    });
    expect(nextPageParam(view, { phase: 'first', cursor: 'c1' }, null)).toEqual({
      phase: 'later',
      cursor: null,
    });
    expect(pageQuery(view, today, { phase: 'later', cursor: null })).toEqual({
      limit: PAGE_SIZE,
      from: '2026-12-21',
    });
    expect(nextPageParam(view, { phase: 'later', cursor: null }, null)).toBeUndefined();
  });

  it('asks for the past-due view and for one picked day', () => {
    expect(pageQuery({ type: 'overdue' }, today, { phase: 'first', cursor: 'x' })).toEqual({
      limit: PAGE_SIZE,
      overdue: true,
      cursor: 'x',
    });
    expect(
      pageQuery({ type: 'day', day: '2027-01-02' }, today, { phase: 'first', cursor: null }),
    ).toEqual({
      limit: PAGE_SIZE,
      from: '2027-01-02',
      to: '2027-01-02',
    });
    expect(
      nextPageParam({ type: 'overdue' }, { phase: 'first', cursor: null }, null),
    ).toBeUndefined();
  });

  it('keeps the view in the URL', () => {
    expect(viewFromParams(new URLSearchParams('vista=vencidas'))).toEqual({ type: 'overdue' });
    expect(viewFromParams(new URLSearchParams('dia=2027-01-02'))).toEqual({
      type: 'day',
      day: '2027-01-02',
    });
    expect(viewFromParams(new URLSearchParams('dia=nope'))).toEqual({ type: 'today' });
    expect(viewParams({ type: 'day', day: '2027-01-02' })).toEqual({ dia: '2027-01-02' });
  });
});

describe('what a tap does', () => {
  it('opens the event form of an automatic task', () => {
    const heat = task({
      source: 'AUTOMATIC',
      kind: 'HEAT_OBSERVE',
      animal_id: 'a-1',
      alert_id: 'al',
    });
    expect(taskAction(heat, paths, true)).toEqual({ type: 'event', kind: 'HEAT', animalId: 'a-1' });
    // Without EVENTS_RECORD it can only be read.
    expect(taskAction(heat, paths, false)).toEqual({ type: 'detail' });
    expect(canComplete(heat, false)).toBe(false);
    expect(canComplete(heat, true)).toBe(true);
  });

  it('sends the onboarding rules where they are done', () => {
    expect(taskAction(task({ source: 'SYSTEM', kind: 'REGISTER_ANIMALS' }), paths, true)).toEqual({
      type: 'navigate',
      to: '/vacas/nueva',
    });
    expect(
      taskAction(task({ source: 'PROMO', kind: 'BUY_PLAN', promo: true }), paths, true),
    ).toEqual({
      type: 'plan',
    });
    expect(
      taskAction(task({ source: 'SYSTEM', kind: 'ONBOARDING_TUTORIAL' }), paths, true),
    ).toEqual({
      type: 'complete',
    });
    expect(
      taskAction(task({ source: 'SYSTEM', kind: 'FIRST_EVENT', animal_id: 'a-9' }), paths, true),
    ).toEqual({ type: 'navigate', to: '/vacas/a-9' });
    expect(canComplete(task({ kind: 'BUY_PLAN' }), true)).toBe(false);
  });

  it('opens the deletion requests from a review task, which no click completes', () => {
    const review = task({ source: 'SYSTEM', kind: 'DELETION_REVIEW', animal_id: 'a-1' });
    expect(taskAction(review, paths, true)).toEqual({ type: 'navigate', to: '/solicitudes' });
    expect(canComplete(review, true)).toBe(false);
  });

  it('opens the animals of a missing-SINIIGA task, which no click completes', () => {
    const missing = task({ source: 'SYSTEM', kind: 'MISSING_SINIIGA' });
    expect(taskAction(missing, paths, true)).toEqual({ type: 'detail' });
    expect(canComplete(missing, true)).toBe(false);
  });

  it('opens the SINIIGA requests from their task, which no click completes', () => {
    const review = task({ source: 'SYSTEM', kind: 'SINIIGA_TRANSFER', animal_id: 'a-1' });
    expect(taskAction(review, paths, true)).toEqual({
      type: 'navigate',
      to: '/solicitudes-siniiga',
    });
    expect(canComplete(review, true)).toBe(false);
    const news = task({ source: 'SYSTEM', kind: 'SINIIGA_TRANSFER_UPDATE', animal_id: 'a-1' });
    expect(taskAction(news, paths, true)).toEqual({ type: 'detail' });
    expect(canComplete(news, false)).toBe(true);
  });

  it('opens the detail of manual tasks and of automatic ones with no form', () => {
    expect(taskAction(task(), paths, true)).toEqual({ type: 'detail' });
    expect(
      taskAction(task({ source: 'AUTOMATIC', kind: 'DRY_OFF', animal_id: 'a-1' }), paths, true),
    ).toEqual({ type: 'detail' });
    expect(canComplete(task({ status: 'DONE' }), true)).toBe(false);
  });
});

describe('the value banner', () => {
  it('values registered and declared cows at $175 MXN a month', () => {
    expect(bannerValues(2, 50)).toEqual({
      registered: 2,
      declared: 50,
      current: 350,
      total: 8750,
    });
    expect(formatMxn(105000)).toBe('$105,000');
  });

  it('hides with no declared herd or once it is registered', () => {
    expect(bannerValues(2, null)).toBeNull();
    expect(bannerValues(50, 50)).toBeNull();
  });
});
