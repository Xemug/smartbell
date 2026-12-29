import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { appRoutes } from '../app/appRoutes';
import { AuthProvider } from '../features/auth/AuthProvider';
import type { AuthBackend } from '../features/auth/backend';
import { SnackbarProvider } from '../ui/SnackbarProvider';
import { watchInstall } from './install';
import { pushTiming } from './push';

const KEY = 'BAAB'; // Any base64url: the fake browser doesn't check it.
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';

/** The browser: its permission, its answer when asked, and this device's subscription. */
class FakeBrowser {
  permission: NotificationPermission = 'default';
  answer: NotificationPermission = 'granted';
  subscription: { endpoint: string; key: Uint8Array } | null = null;
  made = 0;
  requestPermission = vi.fn(async () => (this.permission = this.answer));
  subscribe = vi.fn(async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
    this.made += 1;
    this.subscription = {
      endpoint: `https://push.test/${this.made}`,
      key: applicationServerKey,
    };
    return this.view();
  });

  view() {
    const subscription = this.subscription;
    if (!subscription) return null;
    return {
      endpoint: subscription.endpoint,
      options: { applicationServerKey: subscription.key.slice().buffer },
      toJSON: () => ({ endpoint: subscription.endpoint, keys: { p256dh: 'p', auth: 'a' } }),
      unsubscribe: async () => {
        this.subscription = null;
        return true;
      },
    };
  }

  install({ standalone = false, userAgent }: { standalone?: boolean; userAgent?: string } = {}) {
    const registration = {
      pushManager: { getSubscription: async () => this.view(), subscribe: this.subscribe },
    };
    const serviceWorker = {
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
    };
    vi.stubGlobal(
      'navigator',
      new Proxy(window.navigator, {
        has: (target, key) => key === 'serviceWorker' || key in target,
        get: (target, key) => {
          if (key === 'serviceWorker') return serviceWorker;
          if (key === 'userAgent' && userAgent) return userAgent;
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      }),
    );
    vi.stubGlobal('PushManager', vi.fn());
    const permission = () => this.permission;
    vi.stubGlobal('Notification', {
      get permission() {
        return permission();
      },
      requestPermission: this.requestPermission,
    });
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('standalone') ? standalone : false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  }
}

class FakeBackend implements AuthBackend {
  private listener: (signedIn: boolean) => void = () => {};
  constructor(public user: string | null = 'ana') {}
  set(user: string | null) {
    this.user = user;
    this.listener(user !== null);
  }
  onChange(listener: (signedIn: boolean) => void) {
    this.listener = listener;
    queueMicrotask(() => listener(this.user !== null));
    return () => {};
  }
  getToken = async () => this.user;
  uid = () => this.user;
  signIn = async (email: string) => this.set(email);
  signUp = async (email: string) => this.set(email);
  signInWithProvider = async () => {};
  sendPasswordReset = async () => {};
  sendEmailVerification = async () => {};
  refreshIdentity = async () => {};
  hasPassword = () => true;
  changePassword = async () => {};
  signOut = async () => this.set(null);
}

interface Call {
  what: string;
  as: string | null;
  ranch: string | null;
  body: Record<string, unknown> | null;
}

let browser: FakeBrowser;
let calls: Call[];
let key: string | null;
let channels: string[];
/** What the API answers to the device's calls. */
let deviceStatus: number;
/** Another ranch already has push on: activating then leaves every ranch as it was. */
let onInAnotherRanch: boolean;

const devices = (method: string) =>
  calls.filter((call) => call.what === `${method} /api/push/subscriptions`);
const saves = () => calls.filter((call) => call.what.startsWith('PUT'));

async function answer(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  const text = request.method === 'GET' ? '' : await request.clone().text();
  const as = request.headers.get('Authorization')?.replace('Bearer ', '') ?? null;
  const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  const what = `${request.method} ${path}`;
  calls.push({ what, as, ranch: request.headers.get('X-Ranch-Id'), body });
  if (path === '/api/auth/session') {
    return Response.json({
      user: { id: `id-${as}`, first_name: as, email: `${as}@example.com`, photo_url: null },
      ranches: [{ id: 'r1', name: 'Rancho Alegre', permissions: ['ANIMALS_VIEW'] }],
      ranch_creation: 'upsell',
      is_admin: false,
      created: false,
    });
  }
  if (path === '/api/push/key') return Response.json({ public_key: key });
  if (path === '/api/push/subscriptions') {
    if (deviceStatus === 204 && body?.activate && !onInAnotherRanch)
      channels = [...new Set([...channels, 'WEB_PUSH'])];
    return new Response(null, { status: deviceStatus });
  }
  if (path === '/api/ranch/notification-preferences') {
    if (body) channels = body.channels as string[];
    return Response.json({ channels, available: ['IN_APP', 'EMAIL', 'WEB_PUSH'] });
  }
  if (path === '/api/tasks') return Response.json({ items: [], next_cursor: null });
  if (path === '/api/ranch') return Response.json({ id: 'r1', animal_count: 1 });
  return Response.json({ detail: 'not_mocked' }, { status: 404 });
}

const user = userEvent.setup();

beforeEach(() => {
  browser = new FakeBrowser();
  calls = [];
  key = KEY;
  channels = ['IN_APP', 'EMAIL'];
  deviceStatus = 204;
  onInAnotherRanch = false;
  pushTiming.leave = 200;
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(answer));
  vi.stubGlobal('scrollTo', vi.fn());
});

function open(path: string, backend = new FakeBackend()) {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SnackbarProvider>
        <AuthProvider backend={backend}>
          <RouterProvider router={router} />
        </AuthProvider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return { backend, close: view.unmount };
}

const activateButton = { name: 'Activar notificaciones' };
const tasksReady = () => screen.findByText('No tienes tareas para hoy');

describe('the card on Tareas', () => {
  it('asks the browser only after the tap, subscribes, and is gone for good', async () => {
    browser.install();
    const first = open('/tareas');
    const button = await screen.findByRole('button', activateButton);
    expect(browser.requestPermission).not.toHaveBeenCalled();
    expect(browser.subscribe).not.toHaveBeenCalled();

    await user.click(button);

    expect(await screen.findByText('Notificaciones activadas')).toBeInTheDocument();
    expect(devices('POST').map((call) => call.body)).toEqual([
      { endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' }, activate: true },
    ]);
    expect(screen.queryByRole('button', activateButton)).toBeNull();

    first.close();
    open('/tareas');
    await tasksReady();
    expect(screen.queryByRole('button', activateButton)).toBeNull();
    // Opening the app renews the device without touching what was chosen.
    await waitFor(() => expect(devices('POST').at(-1)?.body?.activate).toBe(false));
    expect(browser.made).toBe(1);
  });

  it('never comes back after "Ahora no", without asking the browser', async () => {
    browser.install();
    const first = open('/tareas');
    await user.click(await screen.findByRole('button', { name: 'Ahora no' }));
    expect(screen.queryByRole('button', activateButton)).toBeNull();
    first.close();
    open('/tareas');
    await tasksReady();
    expect(screen.queryByRole('button', activateButton)).toBeNull();
    expect(browser.requestPermission).not.toHaveBeenCalled();
  });

  it('says how to undo a refusal in the browser', async () => {
    browser.answer = 'denied';
    browser.install();
    open('/tareas');
    await user.click(await screen.findByRole('button', activateButton));
    expect(await screen.findByText(/están bloqueadas para Smartbell/)).toBeInTheDocument();
    expect(devices('POST')).toHaveLength(0);
    expect(screen.queryByRole('button', activateButton)).toBeNull();
  });

  it('stays to try again when the server fails', async () => {
    deviceStatus = 500;
    browser.install();
    open('/tareas');
    await user.click(await screen.findByRole('button', activateButton));
    expect(await screen.findByText(/No pudimos activar las notificaciones/)).toBeInTheDocument();
    deviceStatus = 204;
    await user.click(screen.getByRole('button', activateButton));
    expect(await screen.findByText('Notificaciones activadas')).toBeInTheDocument();
  });

  it('is not shown while the server has push off', async () => {
    key = null;
    browser.install();
    open('/tareas');
    await tasksReady();
    await waitFor(() => expect(calls.some((c) => c.what === 'GET /api/push/key')).toBe(true));
    expect(screen.queryByRole('button', activateButton)).toBeNull();
  });

  it('shows the Home Screen steps on an iPhone until the app is installed', async () => {
    browser.install({ userAgent: IPHONE });
    const first = open('/tareas');
    expect(await screen.findByText(/Agregar a inicio/)).toBeInTheDocument();
    expect(screen.queryByRole('button', activateButton)).toBeNull();
    first.close();

    browser.install({ userAgent: IPHONE, standalone: true });
    open('/tareas');
    expect(await screen.findByRole('button', activateButton)).toBeInTheDocument();
    expect(screen.queryByText(/Agregar a inicio/)).toBeNull();
  });

  it('offers to install the app once', async () => {
    key = null;
    browser.install();
    watchInstall();
    const prompt = vi.fn(async () => {});
    const offer = () =>
      act(() => {
        const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
          prompt,
        });
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true); // Chrome's own bar stays away.
      });
    offer();
    const first = open('/tareas');
    await user.click(await screen.findByRole('button', { name: 'Instalar Smartbell' }));
    expect(prompt).toHaveBeenCalledTimes(1);
    first.close();

    offer();
    open('/tareas');
    await tasksReady();
    expect(screen.queryByRole('button', { name: 'Instalar Smartbell' })).toBeNull();
  });
});

describe('Notificaciones in Configuración', () => {
  it('turns this device on, then the ranch off without losing the email', async () => {
    browser.install();
    open('/config/notificaciones');
    expect(await screen.findByRole('switch', { name: 'Correo diario' })).toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Notificaciones' })).toBeNull();

    await user.click(await screen.findByRole('button', activateButton));
    const toggle = await screen.findByRole('switch', { name: 'Notificaciones' });
    await waitFor(() => expect(toggle).toBeChecked());
    expect(saves()).toHaveLength(0); // The subscription turned it on.

    await user.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(saves().map((call) => [call.ranch, call.body])).toEqual([
      ['r1', { channels: ['IN_APP', 'EMAIL'] }],
    ]);
  });

  it('turns this ranch on from a second device, where activating changes no ranch', async () => {
    onInAnotherRanch = true;
    browser.install();
    open('/config/notificaciones');
    await user.click(await screen.findByRole('button', activateButton));
    expect(await screen.findByText('Notificaciones activadas')).toBeInTheDocument();
    expect(saves().map((call) => [call.ranch, call.body])).toEqual([
      ['r1', { channels: ['IN_APP', 'EMAIL', 'WEB_PUSH'] }],
    ]);
    expect(await screen.findByRole('switch', { name: 'Notificaciones' })).toBeChecked();
  });

  it('keeps the device on when only the ranch’s switch could not be read', async () => {
    browser.install();
    open('/config/notificaciones');
    const button = await screen.findByRole('button', activateButton);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) =>
        request.url.endsWith('/notification-preferences')
          ? new Response('{}', { status: 500 })
          : answer(request),
      ),
    );
    await user.click(button);
    expect(await screen.findByText(/No pudimos guardar el cambio/)).toBeInTheDocument();
    expect(
      await screen.findByText('Este dispositivo recibe las notificaciones.'),
    ).toBeInTheDocument();
  });

  it('puts the switch back when the change is not saved', async () => {
    browser.install();
    open('/config/notificaciones');
    const toggle = await screen.findByRole('switch', { name: 'Correo diario' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) =>
        request.method === 'PUT' ? new Response('{}', { status: 500 }) : answer(request),
      ),
    );
    await user.click(toggle);
    expect(await screen.findByText(/No pudimos guardar el cambio/)).toBeInTheDocument();
    expect(toggle).toBeChecked();
  });

  it('offers no push where the browser has none, but keeps the email switch', async () => {
    browser.install();
    vi.stubGlobal('Notification', undefined);
    Reflect.deleteProperty(window, 'Notification');
    open('/config/notificaciones');
    expect(await screen.findByRole('switch', { name: 'Correo diario' })).toBeInTheDocument();
    expect(screen.queryByRole('button', activateButton)).toBeNull();
  });
});

describe('whose device it is', () => {
  async function turnOn(backend = new FakeBackend()) {
    browser.install();
    const app = open('/tareas', backend);
    await user.click(await screen.findByRole('button', activateButton));
    await screen.findByText('Notificaciones activadas');
    return app;
  }
  const signOut = async () => {
    await user.click(screen.getByRole('button', { name: /cuenta/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Cerrar sesión' }));
  };

  it('signing out ends the subscription here and on the server, as its owner', async () => {
    const { backend } = await turnOn();
    await signOut();
    await waitFor(() => expect(backend.user).toBeNull());
    expect(devices('DELETE')).toEqual([
      expect.objectContaining({ as: 'ana', body: { endpoint: 'https://push.test/1' } }),
    ]);
    expect(browser.subscription).toBeNull();
  });

  it('signing out does not wait on a server that never answers', async () => {
    const { backend } = await turnOn();
    vi.stubGlobal(
      'fetch',
      vi.fn((request: Request) =>
        request.method === 'DELETE' ? new Promise(() => {}) : answer(request),
      ),
    );
    await signOut();
    await waitFor(() => expect(backend.user).toBeNull());
    expect(browser.subscription).toBeNull();
  });

  it('a session ended by someone else also ends it on the device', async () => {
    const { backend } = await turnOn();
    act(() => backend.set(null));
    await waitFor(() => expect(browser.subscription).toBeNull());
  });

  it('comes back for the same person, and is never the next one’s', async () => {
    const { backend } = await turnOn();
    act(() => backend.set(null));
    await waitFor(() => expect(browser.subscription).toBeNull());

    const before = devices('POST').length;
    act(() => backend.set('luis'));
    await waitFor(() =>
      expect(calls.some((c) => c.what.includes('key') && c.as === 'luis')).toBe(true),
    );
    expect(browser.subscription).toBeNull();
    expect(devices('POST')).toHaveLength(before);

    act(() => backend.set(null));
    act(() => backend.set('ana'));
    await waitFor(() => expect(devices('POST')).toHaveLength(before + 1));
    expect(devices('POST').at(-1)).toMatchObject({ as: 'ana', body: { activate: false } });
  });

  it('a prompt answered after signing out signs nobody up', async () => {
    let answerPrompt: (value: NotificationPermission) => void = () => {};
    browser.requestPermission.mockImplementation(
      () =>
        new Promise((resolve) => {
          answerPrompt = (value) => resolve((browser.permission = value));
        }),
    );
    browser.install();
    const { backend } = open('/tareas');
    await user.click(await screen.findByRole('button', activateButton));
    act(() => backend.set(null));
    await waitFor(() => expect(screen.queryByRole('button', activateButton)).toBeNull());
    act(() => backend.set('luis'));
    await waitFor(() =>
      expect(calls.some((c) => c.what === 'POST /api/auth/session' && c.as === 'luis')).toBe(true),
    );
    await act(async () => {
      answerPrompt('granted');
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(devices('POST')).toHaveLength(0);
  });

  it('says it is off when the server did not save the renewed device', async () => {
    const { backend, close } = await turnOn();
    act(() => backend.set(null));
    await waitFor(() => expect(browser.subscription).toBeNull());
    close();
    deviceStatus = 500;
    open('/config/notificaciones');
    await waitFor(() => expect(devices('POST')).toHaveLength(2));
    expect(await screen.findByRole('button', activateButton)).toBeInTheDocument();
    expect(screen.queryByText('Este dispositivo recibe las notificaciones.')).toBeNull();
  });

  it('drops a subscription somebody else left behind', async () => {
    browser.permission = 'granted';
    browser.subscription = { endpoint: 'https://push.test/old', key: new Uint8Array([4, 0, 1]) };
    browser.install();
    open('/tareas');
    await tasksReady();
    await waitFor(() => expect(browser.subscription).toBeNull());
    expect(devices('POST')).toHaveLength(0);
  });

  it('subscribes again when the server’s key changed', async () => {
    const { close } = await turnOn();
    close();
    key = 'BBBB';
    open('/tareas');
    await waitFor(() => expect(devices('POST').at(-1)?.body?.endpoint).toBe('https://push.test/2'));
  });
});
