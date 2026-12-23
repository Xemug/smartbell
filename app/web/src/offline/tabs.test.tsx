import 'fake-indexeddb/auto';

import { useIsRestoring, type QueryClient } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { act, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createStore, get } from 'idb-keyval';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SnackbarProvider } from '../ui/SnackbarProvider';
import { OfflineQueryProvider } from './OfflineQueryProvider';
import { PendingWritesChip } from './PendingWritesChip';
import { createQueryClient } from './persist';
import { retryTiming } from './queue';
import { refusedWrites } from './refused';
import { deviceStorage } from './storage';
import { tabTiming } from './tabs';
import { useQueuedWrite } from './useQueuedWrite';

/** One lock, as the browser gives it out: in turn, abandoned by a signal, or taken by force. */
class FakeLocks {
  private held: { lost: (error: Error) => void } | null = null;
  private queue: (() => void)[] = [];

  request = (_name: string, options: LockOptions, callback: () => Promise<void> | undefined) =>
    new Promise<void>((resolve, reject) => {
      const grant = () => {
        const mine = { lost: reject };
        this.held = mine;
        void Promise.resolve(callback()).then(() => {
          resolve();
          if (this.held !== mine) return;
          this.held = null;
          this.queue.shift()?.();
        });
      };
      options.signal?.addEventListener('abort', () => {
        const at = this.queue.indexOf(grant);
        if (at < 0) return;
        this.queue.splice(at, 1);
        reject(new DOMException('gave up', 'AbortError'));
      });
      if (options.steal) {
        this.held?.lost(new DOMException('stolen', 'AbortError'));
        grant();
      } else if (this.held) this.queue.push(grant);
      else grant();
    });
}

/** Tabs that hear nothing: the system froze them. */
let frozen: FakeChannel[];
let channels: FakeChannel[];
class FakeChannel {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() {
    channels.push(this);
  }
  postMessage(data: unknown) {
    for (const other of channels)
      if (other !== this && !frozen.includes(other))
        queueMicrotask(() => other.onmessage?.({ data }));
  }
  close() {
    channels = channels.filter((other) => other !== this);
  }
}

let sent: unknown[];
/** When set, sends wait for it. */
let hold: Promise<void> | null;
let online: boolean;

function openTab({ strict = false } = {}) {
  const client: QueryClient = createQueryClient();
  const tab = {
    client,
    submit: (() => {}) as (liters: number) => void,
    view: null as unknown as ReturnType<typeof within>,
    unmount: () => {},
  };
  function Screen() {
    const write = useQueuedWrite('milkHerdLog');
    tab.submit = (liters) => void write.submit({ date: '2026-12-20', total_liters: liters });
    const restoring = useIsRestoring();
    return (
      <>
        {!restoring && <p>Establo</p>}
        <PendingWritesChip />
      </>
    );
  }
  const app = (
    <OfflineQueryProvider client={client}>
      <SnackbarProvider>
        <Screen />
      </SnackbarProvider>
    </OfflineQueryProvider>
  );
  const { container, unmount } = render(strict ? <StrictMode>{app}</StrictMode> : app);
  tab.view = within(container);
  tab.unmount = unmount;
  return tab;
}
type Tab = ReturnType<typeof openTab>;

const NOTICE = 'Smartbell está abierta en otra pestaña';
const runs = (tab: Tab) => tab.view.findByText('Establo');
const waits = (tab: Tab) => tab.view.findByText(NOTICE);
const takeOver = async (tab: Tab) =>
  userEvent.click(await tab.view.findByRole('button', { name: 'Usar aquí' }));
const stored = async () =>
  (
    await get<PersistedClient>('smartbell-query-cache', createStore('smartbell', 'offline'))
  )?.clientState.mutations.map(
    ({ state }) => (state.variables as { body: { total_liters: number } }).body.total_liters,
  ) ?? [];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const signal = (on: boolean) => {
  online = on;
  act(() => void window.dispatchEvent(new Event(on ? 'online' : 'offline')));
};

const timing = { ...tabTiming };
beforeEach(() => {
  sent = [];
  hold = null;
  online = true;
  channels = [];
  frozen = [];
  Object.assign(tabTiming, { grace: 20, sends: 150, force: 400 });
  retryTiming.base = 5;
  localStorage.clear();
  refusedWrites.reset();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  Object.defineProperty(navigator, 'locks', { configurable: true, value: new FakeLocks() });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      sent.push(((await request.json()) as { total_liters: number }).total_liters);
      if (hold) await hold;
      return Response.json({ logs: [], warnings: [] });
    }),
  );
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'locks');
  vi.restoreAllMocks();
  Object.assign(tabTiming, timing);
  retryTiming.base = 1000;
  signal(true);
  deviceStorage.ok();
});

describe('two tabs', () => {
  it('only one runs the app; "Usar aquí" moves the queue, and each write is sent once', async () => {
    const first = openTab();
    await runs(first);
    signal(false);
    act(() => [10, 20].forEach((liters) => first.submit(liters)));
    await waitFor(async () => expect(await stored()).toEqual([10, 20]));

    const second = openTab();
    await waits(second);
    expect(second.view.queryByText('Establo')).toBeNull();
    await pause(50);
    expect(await stored()).toEqual([10, 20]);

    await takeOver(second);
    await runs(second);
    await waits(first);
    expect(first.view.queryByText('Establo')).toBeNull();
    expect(await second.view.findByRole('button', { name: '2 pendientes' })).toBeInTheDocument();
    expect(sent).toEqual([]);

    signal(true);
    await waitFor(() => expect(sent).toEqual([10, 20]));
    await waitFor(async () => expect(await stored()).toEqual([]));

    // And back, with one more.
    signal(false);
    act(() => second.submit(30));
    await second.view.findByText('1 pendiente');
    await takeOver(first);
    await runs(first);
    await waits(second);
    signal(true);
    await waitFor(() => expect(sent).toEqual([10, 20, 30]));
    await pause(50);
    expect(sent).toEqual([10, 20, 30]);
    expect(await stored()).toEqual([]);
  });

  it('lets a send on its way finish before handing over', async () => {
    const first = openTab();
    await runs(first);
    let release = () => {};
    hold = new Promise((resolve) => {
      release = resolve;
    });
    act(() => [10, 20].forEach((liters) => first.submit(liters)));
    await waitFor(() => expect(sent).toEqual([10]));
    const second = openTab();
    await takeOver(second);
    await pause(30);
    expect(first.view.getByText('Establo')).toBeInTheDocument();
    release();
    await runs(second);
    await waitFor(() => expect(sent).toEqual([10, 20]));
    await waits(first);
    await pause(50);
    expect(sent).toEqual([10, 20]);
  });

  it('takes the app from a tab that does not answer, which then stores nothing more', async () => {
    const first = openTab();
    await runs(first);
    signal(false);
    act(() => first.submit(10));
    await waitFor(async () => expect(await stored()).toEqual([10]));
    frozen = [...channels];
    const second = openTab();
    await takeOver(second);
    await runs(second);
    await waits(first);
    act(() => second.submit(20));
    await waitFor(async () => expect(await stored()).toEqual([10, 20]));
    act(() => void window.dispatchEvent(new Event('pagehide')));
    await pause(30);
    expect(await stored()).toEqual([10, 20]);
  });

  it('keeps the app where it is if its writes could not be stored', async () => {
    const first = openTab();
    await runs(first);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const full = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    signal(false);
    act(() => first.submit(10));
    await first.view.findByText('1 sin guardar');
    const second = openTab();
    await takeOver(second);
    expect(
      await second.view.findByText(/tiene registros que no se pudieron guardar/),
    ).toBeInTheDocument();
    expect(first.view.getByText('Establo')).toBeInTheDocument();

    full.mockRestore();
    error.mockRestore();
    await takeOver(second);
    await runs(second);
    expect(await second.view.findByText('1 pendiente')).toBeInTheDocument();
  });

  it('opens at once when the other tab was closed, and under StrictMode', async () => {
    const first = openTab({ strict: true });
    await runs(first);
    const second = openTab();
    await waits(second);
    first.unmount();
    await takeOver(second);
    await runs(second);
  });

  it('runs the app if the browser refuses the lock', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refuse = () => Promise.reject(new DOMException('no', 'SecurityError'));
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: refuse } });
    await runs(openTab());
    expect(error).toHaveBeenCalled();
  });
});
