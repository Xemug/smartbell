import type { QueryClient } from '@tanstack/react-query';
import { parseISO } from 'date-fns';

import { api } from '../api/client';
import type { components } from '../api/schema';
import i18n from '../i18n';
import { notify } from '../ui/useSnackbar';
import { animalKeys } from '../features/animals/list/api';
import { attempt, failure, newId } from './errors';
import { defineWrite } from './queue';

/**
 * Milk logs take the same queue as events (founder, 2026-12-02). The milk screens call
 * `useQueuedWrite('milkHerdLog' | 'milkCowLogs')`; their own queries should sit under `['milk']`,
 * which a sent log refreshes.
 *
 * Both creates are upserts on the day. The client ids make a late replay answer what is stored
 * instead of undoing a correction made since (milk-logs-id-aliases-and-tombstones-for-offline-
 * replays). The day is fixed when the log is made: sent tomorrow, a log of today stays today's.
 */

export type HerdLogIn = components['schemas']['HerdLogIn'];
export type CowLogsIn = components['schemas']['CowLogsIn'];

export const milkKeys = { all: ['milk'] as const };

interface MilkVars<B> {
  id: string;
  ranchId: string | null;
  userId: string | null;
  body: B;
}

async function sent(client: QueryClient, queued: boolean, what: string) {
  if (queued) notify({ kind: 'success', message: i18n.t('offline.sent', { what }) });
  await Promise.all([
    client.invalidateQueries({ queryKey: milkKeys.all }),
    // A cow's litres show on her profile.
    client.invalidateQueries({ queryKey: animalKeys.all }),
  ]);
}

function shortDate(day: string) {
  return parseISO(day).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' });
}

/** Names the day only, plus `total_liters` when the body has it: the body is passed through as the
 * milk screen built it (it may carry litres per destination instead), never mapped here. */
function describeHerdLog({ body }: { body: { date: string; total_liters?: unknown } }) {
  const date = shortDate(body.date);
  const liters = body.total_liters;
  return typeof liters === 'number' || typeof liters === 'string'
    ? i18n.t('offline.herdLogLabel', { date, liters })
    : i18n.t('offline.herdLogDay', { date });
}

function describeCowLogs({ body }: { body: CowLogsIn & { date: string } }) {
  const cows = new Set(body.entries.map((entry) => entry.animal_id)).size;
  return i18n.t('offline.cowLogsLabel', { date: shortDate(body.date), count: cows });
}

export const milkHerdLogWrite = defineWrite<
  HerdLogIn,
  MilkVars<HerdLogIn & { id: string; date: string }>,
  components['schemas']['HerdLogOut']
>({
  key: 'milkHerdLog',
  prepare(input, { id, ranchId, today }) {
    return { id, ranchId, body: { ...input, id: input.id ?? id, date: input.date ?? today } };
  },
  scope: ({ ranchId, body }) => `${ranchId}:${body.date}`,
  async send({ ranchId, body }) {
    const { data, error, response } = await attempt((signal) =>
      api.POST('/api/milk/herd-logs', {
        signal,
        body,
        headers: ranchId ? { 'X-Ranch-Id': ranchId } : undefined,
      }),
    );
    if (!data) throw failure(response.status, error);
    return data;
  },
  describe: describeHerdLog,
  // In the form, the milk screen confirms it its own way.
  onSent: ({ client, vars, queued }) => sent(client, queued, describeHerdLog(vars)),
});

export const milkCowLogsWrite = defineWrite<
  CowLogsIn,
  MilkVars<CowLogsIn & { date: string }>,
  components['schemas']['CowLogsOut']
>({
  key: 'milkCowLogs',
  prepare(input, { id, ranchId, today }) {
    return {
      id,
      ranchId,
      body: {
        ...input,
        date: input.date ?? today,
        entries: input.entries.map((entry) => ({ ...entry, id: entry.id ?? newId() })),
      },
    };
  },
  // The day, not the cow: Registro individual logs many cows in one write, and a write has one scope,
  // so by cow it could pass a write from one of their profiles.
  scope: ({ ranchId, body }) => `${ranchId}:${body.date}`,
  async send({ ranchId, body }) {
    const { data, error, response } = await attempt((signal) =>
      api.POST('/api/milk/cow-logs', {
        signal,
        body,
        headers: ranchId ? { 'X-Ranch-Id': ranchId } : undefined,
      }),
    );
    if (!data) throw failure(response.status, error);
    return data;
  },
  describe: describeCowLogs,
  onSent: ({ client, vars, queued }) => sent(client, queued, describeCowLogs(vars)),
});
