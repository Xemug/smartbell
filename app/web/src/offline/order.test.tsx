import 'fake-indexeddb/auto';

import {
  onlineManager,
  QueryClientProvider,
  QueryObserver,
  type QueryClient,
} from '@tanstack/react-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
  type PersistedClient,
} from '@tanstack/react-query-persist-client';
import { act, render, screen, waitFor } from '@testing-library/react';
import { createStore, get, keys, set } from 'idb-keyval';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveRanchId } from '../api/client';
import { SnackbarProvider } from '../ui/SnackbarProvider';
import { PendingWritesChip } from './PendingWritesChip';
import { createQueryClient, indexedDbPersister, persistOptions } from './persist';
import { setQueueOwner } from './owner';
import { retryTiming } from './queue';
import { refusedWrites } from './refused';
import { useQueuedWrite } from './useQueuedWrite';

const DAY = '2026-12-20';
const QUEUED = 'Guardado sin conexión; se enviará al recuperar la señal';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The litres of each cow log or herd log, or the event type, as the server gets and stores them. */
let arrived: string[];
let finished: string[];
/** Milliseconds, or a promise, the answer to a write waits for. */
let slow: Record<string, number | Promise<void>>;
/** Status answered to a write, once each, in order; then 200. */
let answers: Record<string, (number | 'network')[]>;
let outcomes: string[];
let api: {
  cows: (cows: string[], liters: string, date?: string) => void;
  herd: (liters: string, date?: string) => void;
  event: (animal: string, type: 'HEAT' | 'DRY_OFF') => void;
};

function Forms() {
  const cows = useQueuedWrite('milkCowLogs');
  const herd = useQueuedWrite('milkHerdLog');
  const event = useQueuedWrite('recordEvent');
  const told = (name: string) => ({
    onSent: () => void outcomes.push(`${name} sent`),
    onQueued: () => void outcomes.push(`${name} queued`),
  });
  api = {
    cows: (ids, liters, date = DAY) =>
      cows.submit(
        {
          date,
          entries: ids.map((id) => ({ animal_id: id, destination: 'TANQUE', liters })),
          replace_day: false,
        },
        told(liters),
      ),
    herd: (liters, date = DAY) => herd.submit({ date, total_liters: liters }, told(liters)),
    event: (id, type) =>
      event.submit(
        {
          animal: { id, kind: 'VACA', control_id: id },
          kind: 'HEAT',
          fromTask: false,
          bodies: { occurred_on: DAY, payload: { type } } as never,
        },
        told(type),
      ),
  };
  return null;
}

function App({ client }: { client: QueryClient }) {
  return (
    <QueryClientProvider client={client}>
      <SnackbarProvider>
        <PendingWritesChip />
        <Forms />
      </SnackbarProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  arrived = [];
  finished = [];
  slow = {};
  answers = {};
  outcomes = [];
  retryTiming.base = 5;
  localStorage.clear();
  refusedWrites.reset();
  setQueueOwner(null);
  setActiveRanchId('ranch-1');
  onlineManager.setOnline(true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const body = JSON.parse(await request.text());
      const name = body.entries?.[0]?.liters ?? body.total_liters ?? body.payload?.type;
      arrived.push(name);
      const delay = slow[name];
      await (typeof delay === 'number' ? wait(delay) : delay);
      const answer = answers[name]?.shift() ?? 200;
      if (answer === 'network') throw new TypeError('Failed to fetch');
      if (answer >= 400) return Response.json({ detail: 'refused' }, { status: answer });
      finished.push(name);
      return Response.json({ logs: [], warnings: [], open_alerts: [] });
    }),
  );
});

afterEach(() => {
  retryTiming.base = 1000;
  onlineManager.setOnline(true);
  setActiveRanchId(null);
});

/** Closes the app and opens it again: only what is in IndexedDB is left. */
async function reload(client: QueryClient, view: ReturnType<typeof render>, name: string) {
  const options = persistOptions(indexedDbPersister(createStore(name, 'offline')));
  await persistQueryClientSave({ ...options, queryClient: client });
  view.unmount();
  client.clear();
  const after = createQueryClient();
  await persistQueryClientRestore({ ...options, queryClient: after });
  render(<App client={after} />);
  return after;
}

describe('writes to the same record', () => {
  it('reach the server in the order they were made, though the first is slow', async () => {
    render(<App client={createQueryClient()} />);
    onlineManager.setOnline(false);
    act(() => api.cows(['a-1'], '10'));
    act(() => api.cows(['a-1'], '12'));
    slow = { '10': 60 };
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(finished).toHaveLength(2));
    expect(finished).toEqual(['10', '12']);
  });

  it('keep that order after a reload', async () => {
    const client = createQueryClient();
    const view = render(<App client={client} />);
    onlineManager.setOnline(false);
    act(() => api.cows(['a-1'], '10'));
    act(() => api.cows(['a-1'], '12'));
    act(() => api.cows(['a-1'], '14'));
    const after = await reload(client, view, 'order-reload');
    expect(await screen.findByText('3 pendientes')).toBeInTheDocument();
    slow = { '10': 60, '12': 30 };
    onlineManager.setOnline(true);
    await act(() => after.resumePausedMutations());
    await waitFor(() => expect(finished).toHaveLength(3));
    expect(finished).toEqual(['10', '12', '14']);
  });

  it('are put in order when stored by a version of the app without scopes', async () => {
    const store = createStore('order-old', 'offline');
    const client = createQueryClient();
    render(<App client={client} />);
    onlineManager.setOnline(false);
    act(() => api.cows(['a-1'], '10'));
    await persistQueryClientSave({
      ...persistOptions(indexedDbPersister(store)),
      queryClient: client,
    });
    // Gone before the signal returns, or it would send its write in the next test.
    client.clear();
    const [key] = await keys<string>(store);
    const old = await get<PersistedClient>(key as string, store);
    for (const mutation of old?.clientState.mutations ?? []) delete mutation.scope;
    await set(key as string, old, store);
    const restored = await indexedDbPersister(store).restoreClient();
    expect(restored?.clientState.mutations[0]?.scope).toEqual({
      id: `milkCowLogs:ranch-1:${DAY}`,
    });
  });

  it('include a batch of cows and one of them on her own, and events of one animal', async () => {
    render(<App client={createQueryClient()} />);
    onlineManager.setOnline(false);
    act(() => api.cows(['a-1', 'a-2'], '10'));
    act(() => api.cows(['a-2'], '12'));
    act(() => api.herd('300'));
    act(() => api.herd('320'));
    act(() => api.event('a-1', 'HEAT'));
    act(() => api.event('a-1', 'DRY_OFF'));
    slow = { '10': 60, '300': 60, HEAT: 60 };
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(finished).toHaveLength(6));
    expect(finished.filter((n) => ['10', '12'].includes(n))).toEqual(['10', '12']);
    expect(finished.filter((n) => ['300', '320'].includes(n))).toEqual(['300', '320']);
    expect(finished.filter((n) => ['HEAT', 'DRY_OFF'].includes(n))).toEqual(['HEAT', 'DRY_OFF']);
  });

  it('wait for one being sent again, and go on past one that is refused', async () => {
    render(<App client={createQueryClient()} />);
    onlineManager.setOnline(false);
    act(() => api.cows(['a-1'], '10'));
    act(() => api.cows(['a-1'], '12'));
    act(() => api.cows(['a-1'], '14'));
    answers = { '10': [503, 'network'], '12': [409] };
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(finished).toEqual(['10', '14']));
    expect(arrived).toEqual(['10', '10', '10', '12', '14']);
    expect(refusedWrites.list()).toHaveLength(1);
  });
});

it('writes to different records go out in parallel', async () => {
  render(<App client={createQueryClient()} />);
  onlineManager.setOnline(false);
  act(() => api.cows(['a-1'], '10'));
  act(() => api.cows(['a-1'], '12', '2026-12-19'));
  act(() => api.event('a-1', 'HEAT'));
  act(() => api.event('a-2', 'DRY_OFF'));
  slow = { '10': 60, HEAT: 60 };
  act(() => onlineManager.setOnline(true));
  await waitFor(() => expect(finished).toHaveLength(4));
  expect(finished.slice(0, 2).sort()).toEqual(['12', 'DRY_OFF']);
});

describe('a write made online behind another to the same record', () => {
  it('waits its turn without telling its form it was saved offline', async () => {
    render(<App client={createQueryClient()} />);
    slow = { '10': 40 };
    act(() => api.cows(['a-1'], '10'));
    act(() => api.cows(['a-1'], '12'));
    await waitFor(() => expect(outcomes).toEqual(['10 sent', '12 sent']));
    expect(finished).toEqual(['10', '12']);
    expect(screen.queryByText(QUEUED)).not.toBeInTheDocument();
  });

  it('is queued with it when the first gets no answer', async () => {
    render(<App client={createQueryClient()} />);
    slow = { '10': 20 };
    answers = { '10': ['network'] };
    act(() => api.cows(['a-1'], '10'));
    act(() => api.cows(['a-1'], '12'));
    await waitFor(() => expect(finished).toEqual(['10', '12']));
    expect([...outcomes].sort()).toEqual(['10 queued', '12 queued']);
  });

  it('is queued when the signal goes while it waits', async () => {
    let answer = () => {};
    slow = { '10': new Promise((resolve) => (answer = resolve)) };
    render(<App client={createQueryClient()} />);
    act(() => api.cows(['a-1'], '10'));
    act(() => api.cows(['a-1'], '12'));
    await waitFor(() => expect(arrived).toEqual(['10']));
    expect(outcomes).toEqual([]);
    act(() => onlineManager.setOnline(false));
    expect(outcomes).toEqual(['12 queued']);
    answer();
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(finished).toEqual(['10', '12']));
  });

  it('does not wait for the screens to refresh after the first', async () => {
    let read = () => {};
    const client = createQueryClient();
    const reading = new Promise<string>((resolve) => (read = () => resolve('done')));
    const stop = new QueryObserver(client, {
      queryKey: ['milk', 'x'],
      queryFn: () => reading,
    }).subscribe(() => {});
    render(<App client={client} />);
    act(() => api.cows(['a-1'], '10'));
    act(() => api.cows(['a-1'], '12'));
    await waitFor(() => expect(finished).toEqual(['10', '12']));
    read();
    stop();
  });
});
