import 'fake-indexeddb/auto';

import { onlineManager, QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
  persistQueryClientSubscribe,
} from '@tanstack/react-query-persist-client';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, type UseStore } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveRanchId } from '../api/client';
import { SnackbarProvider } from '../ui/SnackbarProvider';
import { failure, WriteRefused, WriteRetryable } from './errors';
import { milkCowLogsWrite, milkHerdLogWrite } from './milkWrites';
import { PendingWritesChip } from './PendingWritesChip';
import { createQueryClient, indexedDbPersister, persistOptions } from './persist';
import { setQueueOwner } from './owner';
import { retryTiming } from './queue';
import { refusedWrites } from './refused';
import { deviceStorage } from './storage';
import { useGuardedSignOut } from './useGuardedSignOut';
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
/** When set, POSTs wait for it. */
let hold: Promise<void> | null;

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
  hold = null;
  setQueueOwner(null);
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
      if (hold) await hold;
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
  setQueueOwner(null);
  deviceStorage.ok();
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
    expect(refusedWrites.list()).toHaveLength(1);
    await userEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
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
    // Accepting the terms lets it through: until then it waits, never lost.
    expect(failure(403, { detail: 'terms_required' })).toBeInstanceOf(WriteRetryable);
  });
});

describe('milk writes', () => {
  const base = { id: 'w-1', ranchId: 'ranch-1', today: '2026-12-20' };
  const made = <T,>(vars: T) => ({ ...vars, userId: null });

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
        replace_day: false,
      },
      base,
    ).body;
    expect(cows.date).toBe('2026-12-20');
    expect(cows.entries[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(cows.entries[1]?.id).toBe('kept');
    expect(cows.replace_day).toBe(false); // passed through, so a late replay stays a merge
  });

  it('send with the ranch they were made in', async () => {
    const vars = made(milkHerdLogWrite.prepare({ total_liters: 350 }, base));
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

  it('pass the herd log body through as the screen built it', async () => {
    // A shape with litres per destination (milk-screens rework): nothing is mapped or dropped.
    const input = { tanque: 300, becerras: 20, antibioticos: 5 } as unknown as Parameters<
      typeof milkHerdLogWrite.prepare
    >[0];
    const vars = made(milkHerdLogWrite.prepare(input, base));
    expect(vars.body).toEqual({
      tanque: 300,
      becerras: 20,
      antibioticos: 5,
      id: 'w-1',
      date: '2026-12-20',
    });
    expect(milkHerdLogWrite.describe(vars)).toMatch(/^Registro global /);
    expect(milkHerdLogWrite.describe(vars)).not.toMatch(/undefined/);
    answers = [200];
    await milkHerdLogWrite.send(vars);
    expect(sent[0]?.body).toEqual(vars.body);
  });

  it('treat a deleted log as refused', async () => {
    const vars = made(milkHerdLogWrite.prepare({ total_liters: 350 }, base));
    answers = [{ status: 409, detail: { code: 'milk_log_id_conflict', reason: 'deleted' } }];
    await expect(milkHerdLogWrite.send(vars)).rejects.toMatchObject({ code: 'deleted' });
  });
});

describe('review fixes', () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('counts a save whose follow-up was refused as recorded, and lists the changes once queued', async () => {
    const client = createQueryClient();
    renderApp(client);
    // Online: the form hears it was sent, the snackbar says the changes failed, no list item.
    answers = [201, { status: 409, detail: 'animal_removed' }];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(
      await screen.findByText(
        'Celo registrado, pero no se guardaron los cambios de dieta o potrero. Regístralos desde su perfil.',
      ),
    ).toBeInTheDocument();
    expect(calls.sent).toBe(1);
    expect(refusedWrites.list()).toEqual([]);

    // Queued: the changes not saved go on the list with the reason, for whoever made them.
    setQueueOwner('u-ana');
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Guardado sin conexión; se enviará al recuperar la señal');
    answers = [201, { status: 409, detail: 'animal_removed' }];
    act(() => onlineManager.setOnline(true));
    await waitFor(() =>
      expect(refusedWrites.list()).toMatchObject([
        {
          userId: 'u-ana',
          label: 'Celo · Vaca 00001: cambios de dieta o potrero',
          code: 'animal_removed',
        },
      ]),
    );
    await wait(30);
    expect(events()).toHaveLength(4);
  });

  it('lists a refusal that arrives after the form closed mid-send', async () => {
    let release = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    const client = createQueryClient();
    const view = renderApp(client);
    answers = [{ status: 409, detail: 'animal_removed' }];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(events()).toHaveLength(1));
    view.rerender(
      <QueryClientProvider client={client}>
        <SnackbarProvider>
          <PendingWritesChip />
        </SnackbarProvider>
      </QueryClientProvider>,
    );
    release();
    await waitFor(() => expect(refusedWrites.list()).toHaveLength(1));
    expect(calls.refused).toBe(1);
  });

  it('holds a write while no one is signed in and drops it if someone else signs in', async () => {
    setQueueOwner('u-ana');
    const client = createQueryClient();
    renderApp(client);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('1 pendiente');

    // Ana signs out: nothing goes out, even online.
    setQueueOwner(null);
    act(() => onlineManager.setOnline(true));
    await wait(50);
    expect(events()).toEqual([]);

    // Beto signs in on the same phone: Ana's write is dropped, never sent with his account.
    setQueueOwner('u-beto');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /pendiente/ })).not.toBeInTheDocument(),
    );
    expect(events()).toEqual([]);
    expect(refusedWrites.list()).toEqual([]);
  });

  it('sends a held write once its maker signs back in', async () => {
    setQueueOwner('u-ana');
    const client = createQueryClient();
    renderApp(client);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('1 pendiente');
    setQueueOwner(null);
    act(() => onlineManager.setOnline(true));
    await wait(50);
    expect(events()).toEqual([]);
    setQueueOwner('u-ana');
    expect(await screen.findByText('Vaca 00001: celo registrado')).toBeInTheDocument();
    expect(events()).toHaveLength(2);
  });

  it('restores a write stored mid-retry, and lists it if the server then refuses it', async () => {
    const store = createStore('test-mid-retry', 'offline');
    const options = persistOptions(indexedDbPersister(store));
    const before = createQueryClient();
    const view = renderApp(before);
    retryTiming.base = 60_000;
    answers = ['network'];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Guardado sin conexión; se enviará al recuperar la señal');
    expect(before.getMutationCache().getAll()[0]?.state.isPaused).toBe(false);
    await persistQueryClientSave({ ...options, queryClient: before });
    view.unmount();
    before.clear();

    retryTiming.base = 5;
    const after = createQueryClient();
    await persistQueryClientRestore({ ...options, queryClient: after });
    renderApp(after, false);
    answers = [{ status: 409, detail: 'animal_removed' }];
    await act(() => after.resumePausedMutations());
    await waitFor(() => expect(refusedWrites.list()).toMatchObject([{ code: 'animal_removed' }]));
    expect(await screen.findByRole('button', { name: '1 sin registrar' })).toBeInTheDocument();
  });

  it('keeps queued writes in a store older than the cache age, dropping only the screens', async () => {
    const store = createStore('test-old', 'offline');
    const persister = indexedDbPersister(store);
    const before = createQueryClient();
    before.setQueryData(['animals', 'detail', 'a-1'], COW);
    renderApp(before);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('1 pendiente');
    await persistQueryClientSave({ ...persistOptions(persister), queryClient: before });
    const stored = await persister.restoreClient();
    // Eight days later.
    vi.spyOn(Date, 'now').mockReturnValue((stored?.timestamp ?? 0) + 8 * 24 * 60 * 60 * 1000);
    const restored = await persister.restoreClient();
    vi.restoreAllMocks();
    expect(restored?.clientState.mutations).toHaveLength(1);
    expect(restored?.clientState.queries).toEqual([]);
  });
});

describe('discarding', () => {
  const discard = 'Descartar: Celo · Vaca 00001';
  const firstDiscard = () => screen.getAllByRole('button', { name: discard })[0] as HTMLElement;

  it('takes a stuck write off the queue and the device, and sends the one behind it', async () => {
    const store = createStore('test-discard', 'offline');
    const persister = indexedDbPersister(store);
    const client = createQueryClient();
    const stop = persistQueryClientSubscribe({
      ...persistOptions(persister),
      queryClient: client,
    });
    renderApp(client);
    // The server keeps failing: the first write waits a minute, and holds back the second.
    retryTiming.base = 60_000;
    answers = [503];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('1 pendiente');
    await waitFor(() => expect(events()).toHaveLength(1));
    const stuck = events()[0]?.body.id;
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await userEvent.click(await screen.findByRole('button', { name: '2 pendientes' }));

    // Changing one's mind keeps it.
    await userEvent.click(firstDiscard());
    const dialog = await screen.findByRole('alertdialog', { name: discard });
    expect(dialog).toHaveTextContent('Este registro no se enviará. ¿Descartarlo?');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(client.getMutationCache().getAll()).toHaveLength(2);

    let release = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    await userEvent.click(firstDiscard());
    await userEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(events()).toHaveLength(2));
    expect(events()[1]?.body.id).not.toBe(stuck);
    expect(client.getMutationCache().getAll()).toHaveLength(1);
    await waitFor(async () =>
      expect((await persister.restoreClient())?.clientState.mutations).toHaveLength(1),
    );
    release();
    expect(await screen.findByText('Vaca 00001: celo registrado')).toBeInTheDocument();
    expect(events().filter((s) => s.body.id === stuck)).toHaveLength(1);
    stop();
  });

  it('ends there if the server then refuses the send that was on its way', async () => {
    const client = createQueryClient();
    renderApp(client);
    let release = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    answers = [{ status: 409, detail: 'animal_removed' }];
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(events()).toHaveLength(1));
    await userEvent.click(await screen.findByRole('button', { name: '1 pendiente' }));
    await userEvent.click(screen.getByRole('button', { name: discard }));
    await userEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(refusedWrites.list()).toEqual([]);
    expect(screen.queryByText(/No se pudo registrar/)).toBeNull();
    expect(calls).toEqual({ sent: 0, queued: 0, refused: 0 });
  });

  it('shows both counts in the chip while there are pending and refused writes', async () => {
    renderApp(createQueryClient());
    const refusal = { kind: 'recordEvent', code: 'deleted', detail: null, at: '' };
    act(() => refusedWrites.add({ ...refusal, id: 'r-1', label: 'Celo · Vaca 00002' }));
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    // Its name keeps the words where only the icons and numbers show (under 480 px).
    const chip = await screen.findByRole('button', { name: '1 pendiente · 1 sin registrar' });
    expect(chip).toHaveClass('bg-error');
    await userEvent.click(chip);
    await userEvent.click(screen.getByRole('button', { name: discard }));
    await userEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
    // The other list is left alone, and the panel stays open on it.
    expect(refusedWrites.list()).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: 'Registros sin enviar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: discard })).toBeNull();
  });
});

describe('when the device cannot store the queue', () => {
  it('warns, and keeps warning in the chip until a save works', async () => {
    const broken: UseStore = () =>
      Promise.reject(new Error('Connection to Indexed Database server lost'));
    const persister = indexedDbPersister(broken);
    const client = createQueryClient();
    renderApp(client);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('1 pendiente');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(() => persistQueryClientSave({ ...persistOptions(persister), queryClient: client }));
    error.mockRestore();

    expect(
      await screen.findByText(
        'No se pudo guardar en este teléfono. Deja la app abierta hasta que los registros pendientes se envíen.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '1 sin guardar' }));
    expect(
      await screen.findByText(/Este teléfono no está guardando los registros pendientes/),
    ).toBeInTheDocument();

    // A save that works clears it.
    await act(() =>
      persistQueryClientSave({
        ...persistOptions(indexedDbPersister(createStore('test-ok', 'offline'))),
        queryClient: client,
      }),
    );
    expect(deviceStorage.failing()).toBe(false);
  });

  it('leaves a store it could not read alone, so a later launch can still send its writes', async () => {
    const real = createStore('test-unreadable', 'offline');
    const before = createQueryClient();
    renderApp(before);
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('1 pendiente');
    await persistQueryClientSave({
      ...persistOptions(indexedDbPersister(real)),
      queryClient: before,
    });

    // This launch can't read it: nothing is restored, and nothing overwrites or deletes it.
    let fail = true;
    const flaky: UseStore = (mode, callback) =>
      fail ? ((fail = false), Promise.reject(new Error('lost'))) : real(mode, callback);
    const persister = indexedDbPersister(flaky);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await persister.restoreClient()).toBeUndefined();
    error.mockRestore();
    await persister.persistClient({
      timestamp: Date.now(),
      buster: 'v1',
      clientState: { mutations: [], queries: [] },
    });
    await persister.removeClient();

    const later = await indexedDbPersister(real).restoreClient();
    expect(later?.clientState.mutations).toHaveLength(1);
  });
});

describe('signing out', () => {
  function SignOut({ onSignOut }: { onSignOut: () => void }) {
    const guarded = useGuardedSignOut(onSignOut);
    return (
      <>
        <button type="button" onClick={guarded.request}>
          Cerrar sesión
        </button>
        {guarded.dialog}
      </>
    );
  }

  function renderWithSignOut(client: QueryClient, onSignOut: () => void) {
    return render(
      <QueryClientProvider client={client}>
        <SnackbarProvider>
          <Form />
          <SignOut onSignOut={onSignOut} />
        </SnackbarProvider>
      </QueryClientProvider>,
    );
  }

  it('signs out at once when nothing would be lost', async () => {
    const onSignOut = vi.fn();
    renderWithSignOut(createQueryClient(), onSignOut);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(onSignOut).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('warns before losing unsent and refused records, and staying keeps them', async () => {
    setQueueOwner('u-ana');
    const onSignOut = vi.fn();
    const client = createQueryClient();
    renderWithSignOut(client, onSignOut);
    refusedWrites.add({
      id: 'r-1',
      kind: 'recordEvent',
      label: 'Celo · Vaca 00002',
      code: 'deleted',
      detail: null,
      at: '2026-12-21T10:00:00Z',
    });
    onlineManager.setOnline(false);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Guardado sin conexión; se enviará al recuperar la señal');

    await userEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('¿Cerrar sesión con registros sin enviar?');
    expect(dialog).toHaveTextContent('1 registro todavía no se ha enviado.');
    expect(dialog).toHaveTextContent('1 registro no se pudo registrar');
    expect(onSignOut).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Seguir en la sesión' }));
    expect(onSignOut).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Cerrar sesión y perderlos' }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});
