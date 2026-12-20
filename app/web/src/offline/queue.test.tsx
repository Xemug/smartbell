import 'fake-indexeddb/auto';

import { onlineManager, QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from '@tanstack/react-query-persist-client';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveRanchId } from '../api/client';
import { SnackbarProvider } from '../ui/SnackbarProvider';
import { failure, WriteRefused, WriteRetryable } from './errors';
import { milkCowLogsWrite, milkHerdLogWrite } from './milkWrites';
import { PendingWritesChip } from './PendingWritesChip';
import { createQueryClient, indexedDbPersister, persistOptions } from './persist';
import { retryTiming } from './queue';
import { refusedWrites } from './refused';
import { useQueuedWrite } from './useQueuedWrite';

const COW = { id: 'a-1', kind: 'VACA' as const, control_id: '00001' };
const HEAT = {
  occurred_on: '2026-12-20',
  payload: { type: 'HEAT' as const, outcome: 'NOT_OBSERVED' as const },
};

interface Sent {
  path: string;
  ranch: string | null;
  body: Record<string, unknown>;
}
let sent: Sent[];
/** What the next POSTs answer, in order; then 201. */
let answers: (number | { status: number; detail: unknown } | 'network')[];
let stored: Set<string>;
let calls: { sent: number; queued: number; refused: number };

function Form() {
  const write = useQueuedWrite('recordEvent', {
    onSent: () => calls.sent++,
    onQueued: () => calls.queued++,
    onRefused: () => calls.refused++,
  });
  return (
    <button
      type="button"
      onClick={() =>
        write.submit({
          animal: COW,
          kind: 'HEAT',
          fromTask: false,
          bodies: [HEAT, { ...HEAT, payload: { type: 'HEAT', outcome: 'VWP', clean: true } }],
        })
      }
    >
      Guardar
    </button>
  );
}

function renderApp(client: QueryClient, form = true) {
  return render(
    <QueryClientProvider client={client}>
      <SnackbarProvider>
        <PendingWritesChip />
        {form && <Form />}
      </SnackbarProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  sent = [];
  answers = [];
  stored = new Set();
  calls = { sent: 0, queued: 0, refused: 0 };
  retryTiming.base = 5;
  localStorage.clear();
  refusedWrites.reset();
  onlineManager.setOnline(true);
  setActiveRanchId('ranch-1');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const url = new URL(request.url);
      const body = JSON.parse(await request.text()) as Record<string, unknown>;
      sent.push({ path: url.pathname, ranch: request.headers.get('X-Ranch-Id'), body });
      const answer = answers.shift() ?? 201;
      if (answer === 'network') throw new TypeError('Failed to fetch');
      if (typeof answer === 'object')
        return Response.json({ detail: answer.detail }, { status: answer.status });
      if (answer >= 400) return Response.json({ detail: 'boom' }, { status: answer });
      // The API: a body whose id is already stored answers 200 and writes nothing.
      const id = body.id as string;
      const replay = stored.has(id);
      stored.add(id);
      return Response.json({ animal: COW, open_alerts: [] }, { status: replay ? 200 : answer });
    }),
  );
});

afterEach(() => {
  retryTiming.base = 1000;
  onlineManager.setOnline(true);
  setActiveRanchId(null);
});

const events = () => sent.filter((s) => s.path === '/api/animals/a-1/events');

describe('a write made offline', () => {
  it('is queued, shown as pending, and sent once when the signal returns', async () => {
    const client = createQueryClient();
    renderApp(client);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(
      await screen.findByText('Guardado sin conexión; se enviará al recuperar la señal'),
    ).toBeInTheDocument();
    expect(calls).toEqual({ sent: 0, queued: 1, refused: 0 });
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: '1 pendiente' }));
    expect(await screen.findByText('Celo · Vaca 00001')).toBeInTheDocument();

    // The user switched ranch meanwhile: it still goes to the ranch it was made in.
    setActiveRanchId('ranch-2');
    act(() => onlineManager.setOnline(true));

    expect(await screen.findByText('Vaca 00001: celo registrado')).toBeInTheDocument();
    expect(events()).toHaveLength(2);
    expect(events().every((s) => s.ranch === 'ranch-1')).toBe(true);
    // Each body has its own client id; the form was not told again.
    expect(new Set(events().map((s) => s.body.id)).size).toBe(2);
    expect(calls).toEqual({ sent: 0, queued: 1, refused: 0 });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /pendiente/ })).not.toBeInTheDocument(),
    );
  });

  it('goes on the refused list when the server says no, and is not sent again', async () => {
    const client = createQueryClient();
    renderApp(client);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Guardado sin conexión; se enviará al recuperar la señal');

    answers = [{ status: 409, detail: 'animal_removed' }];
    act(() => onlineManager.setOnline(true));

    expect(
      await screen.findByText(
        'No se pudo registrar: Celo · Vaca 00001 — el animal ya fue dado de baja',
      ),
    ).toBeInTheDocument();
    expect(events()).toHaveLength(1);
    expect(calls.refused).toBe(0);
    expect(refusedWrites.list()).toMatchObject([
      { kind: 'recordEvent', label: 'Celo · Vaca 00001', code: 'animal_removed' },
    ]);

    await userEvent.click(await screen.findByRole('button', { name: '1 sin registrar' }));
    expect(await screen.findAllByText('el animal ya fue dado de baja')).not.toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Descartar: Celo · Vaca 00001' }));
    expect(refusedWrites.list()).toEqual([]);
    // Kept across a reload until discarded.
    expect(localStorage.getItem('smartbell.refusedWrites')).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events()).toHaveLength(1);
  });
});

describe('a write made online', () => {
  it('is queued when the server gives no answer, and the retry replays what was stored', async () => {
    const client = createQueryClient();
    renderApp(client);
    // The event goes in, the follow-up's answer is lost.
    answers = [201, 'network'];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));

    expect(
      await screen.findByText('Guardado sin conexión; se enviará al recuperar la señal'),
    ).toBeInTheDocument();
    expect(await screen.findByText('Vaca 00001: celo registrado')).toBeInTheDocument();
    // Sent again whole with the same ids: the first answers 200 (stored), nothing is doubled.
    const ids = events().map((s) => s.body.id);
    expect(ids).toEqual([ids[0], ids[1], ids[0], ids[1]]);
    expect(stored.size).toBe(2);
    expect(calls).toEqual({ sent: 0, queued: 1, refused: 0 });
  });

  it('retries a 5xx but not a refusal', async () => {
    const client = createQueryClient();
    renderApp(client);
    answers = [503];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Vaca 00001: celo registrado');
    expect(calls.queued).toBe(1);

    answers = [{ status: 422, detail: [{ type: 'before_birth', msg: 'La fecha…' }] }];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    // The form still waited: it hears the refusal, the list stays empty.
    expect(
      await screen.findByText('No se pudo registrar: la fecha es anterior al nacimiento'),
    ).toBeInTheDocument();
    expect(calls.refused).toBe(1);
    expect(refusedWrites.list()).toEqual([]);
  });

  it('tells the form it was sent when the answer comes at once', async () => {
    const client = createQueryClient();
    renderApp(client);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Celo registrado')).toBeInTheDocument();
    expect(calls).toEqual({ sent: 1, queued: 0, refused: 0 });
  });
});

describe('the persisted queue', () => {
  it('survives a reload and is sent from the restored copy', async () => {
    const store = createStore('test-queue', 'offline');
    const options = persistOptions(indexedDbPersister(store));
    const before = createQueryClient();
    const view = renderApp(before);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('1 pendiente');
    await persistQueryClientSave({ ...options, queryClient: before });
    view.unmount();
    before.clear();

    // A new page: nothing but the stored copy and the registered defaults.
    const after = createQueryClient();
    await persistQueryClientRestore({ ...options, queryClient: after });
    renderApp(after, false);
    expect(await screen.findByText('1 pendiente')).toBeInTheDocument();
    onlineManager.setOnline(true);
    await act(() => after.resumePausedMutations());

    expect(await screen.findByText('Vaca 00001: celo registrado')).toBeInTheDocument();
    expect(events()).toHaveLength(2);
    expect(events()[0]?.ranch).toBe('ranch-1');
  });
});

describe('reading an answer', () => {
  it('retries no answer, 401, 408, 429 and 5xx, and names refusals by their code', () => {
    for (const status of [401, 408, 429, 500, 503])
      expect(failure(status, {})).toBeInstanceOf(WriteRetryable);
    expect(failure(409, { detail: 'animal_removed' })).toMatchObject({ code: 'animal_removed' });
    expect(
      failure(409, { detail: { code: 'event_id_conflict', reason: 'deleted' } }),
    ).toMatchObject({ code: 'deleted' });
    expect(failure(422, { detail: [{ type: 'before_birth', msg: 'Antes de nacer' }] })).toEqual(
      new WriteRefused(422, 'before_birth', 'Antes de nacer'),
    );
    expect(failure(403, null)).toMatchObject({ code: 'http_403' });
  });
});

describe('milk writes', () => {
  const base = { id: 'w-1', ranchId: 'ranch-1', today: '2026-12-20' };

  it('fix the day when made and give every entry a client id', () => {
    expect(milkHerdLogWrite.prepare({ total_liters: 350 }, base).body).toEqual({
      id: 'w-1',
      date: '2026-12-20',
      total_liters: 350,
    });
    const cows = milkCowLogsWrite.prepare(
      {
        entries: [
          { animal_id: 'a-1', destination: 'TANQUE', liters: 12 },
          { animal_id: 'a-2', destination: 'TANQUE', liters: 9, id: 'kept' },
        ],
      },
      base,
    ).body;
    expect(cows.date).toBe('2026-12-20');
    expect(cows.entries[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(cows.entries[1]?.id).toBe('kept');
  });

  it('send with the ranch they were made in', async () => {
    const vars = milkHerdLogWrite.prepare({ total_liters: 350 }, base);
    answers = [200];
    await milkHerdLogWrite.send(vars);
    expect(sent).toEqual([
      {
        path: '/api/milk/herd-logs',
        ranch: 'ranch-1',
        body: { id: 'w-1', date: '2026-12-20', total_liters: 350 },
      },
    ]);
  });

  it('treat a deleted log as refused', async () => {
    const vars = milkHerdLogWrite.prepare({ total_liters: 350 }, base);
    answers = [{ status: 409, detail: { code: 'milk_log_id_conflict', reason: 'deleted' } }];
    await expect(milkHerdLogWrite.send(vars)).rejects.toMatchObject({ code: 'deleted' });
  });
});
