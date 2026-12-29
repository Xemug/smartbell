// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../public/push-sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://smartbell.app';

type Handler = (event: Record<string, unknown>) => void;
interface Client {
  focused: boolean;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
}

let handlers: Record<string, Handler>;
let windows: Client[];
let showNotification: ReturnType<typeof vi.fn>;
let openWindow: ReturnType<typeof vi.fn>;

const client = (focused = false): Client => ({
  focused,
  focus: vi.fn(async () => {}),
  navigate: vi.fn(async () => ({})),
});

beforeEach(() => {
  handlers = {};
  windows = [];
  showNotification = vi.fn(async () => {});
  openWindow = vi.fn(async () => null);
  const self = {
    addEventListener: (name: string, handler: Handler) => (handlers[name] = handler),
    registration: { showNotification },
    clients: { matchAll: async () => windows, openWindow },
    location: { origin: ORIGIN },
  };
  new Function('self', source)(self);
});

/** Fires an event and waits for what the worker asked to be waited for. */
async function fire(name: string, event: Record<string, unknown>) {
  let work: unknown;
  handlers[name]?.({ ...event, waitUntil: (promise: unknown) => (work = promise) });
  await work;
}

const tap = (url?: string) =>
  fire('notificationclick', { notification: { close: vi.fn(), data: { url } } });

describe('the push worker', () => {
  it('shows what the server sent', async () => {
    const url = `${ORIGIN}/tareas?rancho=r1`;
    const message = { title: 'Tienes 1 vaca en celo', body: 'En Rancho Alegre.', url, tag: 'n-1' };
    await fire('push', { data: { json: () => message } });
    expect(showNotification).toHaveBeenCalledWith(
      'Tienes 1 vaca en celo',
      expect.objectContaining({ body: 'En Rancho Alegre.', tag: 'n-1', data: { url } }),
    );
  });

  it('still shows something for a push it cannot read', async () => {
    await fire('push', { data: null });
    expect(showNotification).toHaveBeenCalledWith('Smartbell', expect.anything());
  });

  it('opens the link in a new window when the app is closed', async () => {
    await tap(`${ORIGIN}/tareas?rancho=r1`);
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/tareas?rancho=r1`);
  });

  it('takes the open tab there instead of opening a second one', async () => {
    windows = [client(), client(true)];
    await tap(`${ORIGIN}/tareas?rancho=r1`);
    expect(windows[1]?.focus).toHaveBeenCalled();
    expect(windows[1]?.navigate).toHaveBeenCalledWith(`${ORIGIN}/tareas?rancho=r1`);
    expect(windows[0]?.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('moves the open tab even if it cannot be raised', async () => {
    const behind = client();
    behind.focus.mockRejectedValue(new Error('not allowed'));
    windows = [behind];
    await tap(`${ORIGIN}/tareas?rancho=r1`);
    expect(behind.navigate).toHaveBeenCalledWith(`${ORIGIN}/tareas?rancho=r1`);
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('opens a window if the open tab cannot be moved', async () => {
    const stuck = client();
    stuck.navigate.mockRejectedValue(new TypeError('not controlled'));
    windows = [stuck];
    await tap(`${ORIGIN}/tareas?rancho=r1`);
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/tareas?rancho=r1`);
  });

  it.each([
    ['https://evil.test/tareas', `${ORIGIN}/tareas`],
    ['https://evil.test//evil.test/x', `${ORIGIN}/`],
    ['nonsense', `${ORIGIN}/`],
    [undefined, `${ORIGIN}/`],
  ])('never leaves the app: %s', async (link, opened) => {
    await tap(link);
    expect(openWindow).toHaveBeenCalledWith(opened);
  });
});
