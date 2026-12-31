import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MixpanelPerson } from '../../analytics/MixpanelSync';
import { appRoutes } from '../../app/appRoutes';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { AuthProvider } from './AuthProvider';
import { useAuth } from './useAuth';
import { AuthError, type AuthBackend } from './backend';

const tracked = vi.hoisted(() => vi.fn());
vi.mock('../../analytics/mixpanel', async (actual) => ({
  ...(await actual<object>()),
  track: tracked,
}));

const PASSWORD = 'secreto123';

class FakeBackend implements AuthBackend {
  user: string | null;
  private listeners = new Set<(signedIn: boolean) => void>();

  constructor(signedInAs: string | null = null) {
    this.user = signedInAs;
  }

  /** Google or Apple said yes. */
  arrive = async () => this.set('ana@example.com');
  private set(user: string | null) {
    this.user = user;
    this.listeners.forEach((listener) => listener(user !== null));
  }

  onChange(listener: (signedIn: boolean) => void) {
    this.listeners.add(listener);
    queueMicrotask(() => listener(this.user !== null));
    return () => this.listeners.delete(listener);
  }
  getToken = async () => (this.user ? `token-for-${this.user}` : null);
  uid = () => this.user;
  signIn = vi.fn(async (email: string, password: string) => {
    if (password !== PASSWORD) throw new AuthError('auth/invalid-credential');
    this.set(email);
  });
  signUp = vi.fn(async (email: string) => {
    if (email === 'taken@example.com') throw new AuthError('auth/email-already-in-use');
    this.set(email);
  });
  signInWithProvider = vi.fn(async () => {
    throw new AuthError('auth/popup-closed-by-user');
  });
  sendPasswordReset = vi.fn(async () => {
    throw new AuthError('auth/user-not-found');
  });
  sendEmailVerification = vi.fn(async () => {});
  refreshIdentity = vi.fn(async () => {});
  signOut = vi.fn(async () => this.set(null));
  hasPassword = () => true;
  changePassword = vi.fn(async () => {});
}

interface ApiCall {
  url: string;
  authorization: string | null;
  body: unknown;
}

function account(
  created: boolean,
  ranches = [{ id: 'r1', name: 'Mi rancho', role: 'DUENO', permissions: ['ANIMALS_CREATE'] }],
) {
  return {
    user: {
      id: 'u1',
      first_name: 'Ana',
      last_name: null,
      email: 'ana@example.com',
      phone: null,
      photo_url: null,
    },
    ranches,
    created,
  };
}

function stubApi(session: () => Response): ApiCall[] {
  const calls: ApiCall[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      const text = await request.clone().text();
      calls.push({
        url: new URL(request.url).pathname,
        authorization: request.headers.get('Authorization'),
        body: text ? JSON.parse(text) : null,
      });
      if (request.url.endsWith('/api/auth/session')) return session();
      if (new URL(request.url).pathname === '/api/tasks') {
        return Response.json({ items: [], next_cursor: null });
      }
      // Inicio's board: this suite only checks who gets in.
      if (/^\/api\/(dashboard|reports|milk)/.test(new URL(request.url).pathname)) {
        return Response.json({}, { status: 404 });
      }
      return Response.json({ status: 'ok' });
    }),
  );
  return calls;
}

function renderApp(backend: FakeBackend, path: string, client = new QueryClient()) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  vi.stubGlobal('scrollTo', vi.fn());
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={client}>
      <SnackbarProvider>
        <AuthProvider backend={backend}>
          <MixpanelPerson />
          <RouterProvider router={router} />
        </AuthProvider>
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return router;
}

const user = userEvent.setup();

async function fillSignUp(overrides: Partial<Record<string, string>> = {}) {
  const values = {
    Nombre: 'Ana Pérez',
    Teléfono: '3334567890',
    'Correo electrónico': 'ana@example.com',
    Contraseña: PASSWORD,
    'Confirmar contraseña': PASSWORD,
    ...overrides,
  };
  for (const [label, value] of Object.entries(values)) {
    if (value) await user.type(screen.getByLabelText(label, { selector: 'input' }), value);
  }
}

describe('auth', () => {
  beforeEach(() => tracked.mockClear());

  it('sends a signed-out visitor to the V4 Home, which links to log-in and sign-up', async () => {
    stubApi(() => Response.json(account(false)));
    const router = renderApp(new FakeBackend(), '/vacas');

    expect(await screen.findByRole('link', { name: 'Iniciar Sesión' })).toHaveAttribute(
      'href',
      '/entrar',
    );
    expect(screen.getByRole('link', { name: 'Crear Cuenta' })).toHaveAttribute('href', '/registro');
    expect(router.state.location.pathname).toBe('/bienvenida');
    expect(tracked.mock.calls).toEqual([['Onboarding > Slides start', {}]]);
  });

  it('shows the splash while the session is restored', () => {
    stubApi(() => Response.json(account(false)));
    renderApp(new FakeBackend('ana@example.com'), '/');

    expect(screen.getByRole('status', { name: 'Cargando Smartbell' })).toBeInTheDocument();
  });

  it('sign-up sends the profile with the token and lands on the first-cow step', async () => {
    const calls = stubApi(() => Response.json(account(true)));
    const backend = new FakeBackend();
    const router = renderApp(backend, '/registro');
    await screen.findByRole('button', { name: 'Crear Cuenta' });
    expect(tracked.mock.calls).toEqual([['Signup start', { invited: false }]]);

    await fillSignUp();
    await user.click(screen.getByRole('checkbox', { name: 'Acepto los Términos y condiciones' }));
    await user.click(screen.getByRole('button', { name: 'Crear Cuenta' }));

    expect(await screen.findByRole('heading', { name: 'Cuéntanos de tu rancho' })).toBeVisible();
    expect(router.state.location.pathname).toBe('/tu-rancho');
    expect(backend.signUp).toHaveBeenCalledWith('ana@example.com', PASSWORD, 'Ana Pérez');
    const session = calls.find((call) => call.url === '/api/auth/session');
    expect(session?.authorization).toBe('Bearer token-for-ana@example.com');
    expect(session?.body).toEqual({ first_name: 'Ana Pérez', phone: '+523334567890' });
    // The shell shows the ranch the API made.
    expect(screen.getByRole('button', { name: /Mi rancho/ })).toBeInTheDocument();
  });

  describe('what Mixpanel is told', () => {
    afterEach(() => sessionStorage.clear());
    const signIns = () =>
      tracked.mock.calls.filter(([event]) => /^(Login|User > Sign Up)/.test(event as string));
    async function logIn(password = PASSWORD) {
      await user.type(await screen.findByLabelText('Correo electrónico'), 'ana@example.com');
      await user.type(screen.getByLabelText('Contraseña', { selector: 'input' }), password);
      await user.click(screen.getByRole('button', { name: 'Ingresar' }));
    }

    it('is a new account by email, invited or not', async () => {
      stubApi(() => Response.json(account(true)));
      sessionStorage.setItem('smartbell.pendingInvitation', 'secret-token');
      renderApp(new FakeBackend(), '/registro');
      await screen.findByRole('button', { name: 'Crear Cuenta' });
      expect(tracked.mock.calls).toEqual([['Signup start', { invited: true }]]);
      await fillSignUp();
      await user.click(screen.getByRole('checkbox', { name: 'Acepto los Términos y condiciones' }));
      await user.click(screen.getByRole('button', { name: 'Crear Cuenta' }));

      await waitFor(() =>
        expect(signIns()).toEqual([
          ['User > Sign Up General', { method: 'email', invited: true }],
          ['User > Sign Up Regular', { invited: true }],
        ]),
      );
    });

    it.each([
      ['Google', 'google'],
      ['Apple', 'apple'],
    ])('is a new account by %s', async (name, method) => {
      stubApi(() => Response.json(account(true)));
      const backend = new FakeBackend();
      backend.signInWithProvider.mockImplementation(backend.arrive as () => Promise<never>);
      renderApp(backend, '/registro');
      await user.click(
        await screen.findByRole('checkbox', { name: 'Acepto los Términos y condiciones' }),
      );
      await user.click(screen.getByRole('button', { name: `Continuar con ${name}` }));

      await waitFor(() =>
        expect(signIns()).toEqual([
          ['User > Sign Up General', { method, invited: false }],
          [`User > Sign Up ${name}`, { invited: false }],
        ]),
      );
    });

    it('is a log-in, once it works', async () => {
      stubApi(() => Response.json(account(false)));
      renderApp(new FakeBackend(), '/entrar');
      await logIn('mala');
      await screen.findByRole('alert');
      expect(signIns()).toEqual([]);

      await user.clear(screen.getByLabelText('Contraseña', { selector: 'input' }));
      await user.clear(screen.getByLabelText('Correo electrónico'));
      await logIn();
      await waitFor(() => expect(signIns()).toEqual([['Login', { method: 'email' }]]));
    });

    it('is no log-in when the app opens already signed in', async () => {
      stubApi(() => Response.json(account(false)));
      renderApp(new FakeBackend('ana@example.com'), '/vacas');
      await waitFor(() => expect(tracked.mock.calls).toContainEqual(['Viewed > Animal list', {}]));
      expect(signIns()).toEqual([]);
    });
  });

  it('sign-up shows the privacy notice and links both legal pages', async () => {
    stubApi(() => Response.json(account(true)));
    renderApp(new FakeBackend(), '/registro');

    await user.click(await screen.findByText('Ver aviso de privacidad simplificado'));
    const privacy = screen.getByRole('link', { name: 'Aviso de Privacidad' });
    expect(privacy).toHaveAttribute('href', '/privacidad');
    expect(privacy).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'Términos y condiciones' })).toHaveAttribute(
      'href',
      '/terminos',
    );
  });

  it.each(['Google', 'Apple'])('sign-up with %s needs the terms accepted first', async (name) => {
    stubApi(() => Response.json(account(true)));
    const backend = new FakeBackend();
    renderApp(backend, '/registro');
    const button = await screen.findByRole('button', { name: `Continuar con ${name}` });
    const terms = screen.getByRole('checkbox', { name: 'Acepto los Términos y condiciones' });

    await user.click(button);
    const message = 'Acepta los Términos y condiciones para continuar';
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(terms).toHaveFocus();
    // Only the terms: the other fields aren't needed this way.
    expect(screen.queryByText('Es necesario tu nombre')).not.toBeInTheDocument();
    expect(backend.signInWithProvider).not.toHaveBeenCalled();

    // The words tick the box too.
    await user.click(screen.getByText('Acepto los'));
    expect(terms).toBeChecked();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    await user.click(button);
    expect(backend.signInWithProvider).toHaveBeenCalledWith(name.toLowerCase());
  });

  it('sign-up checks the form before calling Firebase', async () => {
    stubApi(() => Response.json(account(true)));
    const backend = new FakeBackend();
    renderApp(backend, '/registro');
    await screen.findByRole('button', { name: 'Crear Cuenta' });

    await fillSignUp({ 'Confirmar contraseña': 'otra-cosa' });
    await user.click(screen.getByRole('button', { name: 'Crear Cuenta' }));

    expect(await screen.findByText('Las contraseñas no coinciden')).toBeInTheDocument();
    expect(
      screen.getByText('Acepta los Términos y condiciones para continuar'),
    ).toBeInTheDocument();
    expect(backend.signUp).not.toHaveBeenCalled();
  });

  it('shows Firebase errors in Spanish', async () => {
    stubApi(() => Response.json(account(true)));
    renderApp(new FakeBackend(), '/registro');
    await screen.findByRole('button', { name: 'Crear Cuenta' });

    await fillSignUp({ 'Correo electrónico': 'taken@example.com' });
    await user.click(screen.getByRole('checkbox', { name: 'Acepto los Términos y condiciones' }));
    await user.click(screen.getByRole('button', { name: 'Crear Cuenta' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ya hay una cuenta con ese correo. Inicia sesión.',
    );
  });

  it('log-in with a wrong password says so and stays put', async () => {
    stubApi(() => Response.json(account(false)));
    const router = renderApp(new FakeBackend(), '/entrar');

    await user.type(await screen.findByLabelText('Correo electrónico'), 'ana@example.com');
    await user.type(screen.getByLabelText('Contraseña', { selector: 'input' }), 'mala');
    await user.click(screen.getByRole('button', { name: 'Ingresar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'El correo o la contraseña no son correctos',
    );
    expect(router.state.location.pathname).toBe('/entrar');
  });

  it('log-in returns to the page the visitor asked for', async () => {
    stubApi(() => Response.json(account(false)));
    const router = renderApp(new FakeBackend(), '/vacas');
    await user.click(await screen.findByRole('link', { name: 'Iniciar Sesión' }));
    // The Home link carries where the visitor was headed on to the form.
    await user.type(await screen.findByLabelText('Correo electrónico'), 'ana@example.com');
    await user.type(screen.getByLabelText('Contraseña', { selector: 'input' }), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Ingresar' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/vacas'));
  });

  it('a deep link survives the log-in redirect', async () => {
    stubApi(() => Response.json(account(false)));
    const backend = new FakeBackend();
    const router = renderApp(backend, '/vacas');
    await screen.findByRole('link', { name: 'Iniciar Sesión' });
    const from = router.state.location.state as { from: { pathname: string } };
    expect(from.from.pathname).toBe('/vacas');

    await act(() => router.navigate('/entrar', { state: from }));
    await user.type(await screen.findByLabelText('Correo electrónico'), 'ana@example.com');
    await user.type(screen.getByLabelText('Contraseña', { selector: 'input' }), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Ingresar' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/vacas'));
  });

  it('an email link survives the Home and log-in pages, query and ranch included', async () => {
    stubApi(() => Response.json(account(false)));
    const router = renderApp(new FakeBackend(), '/vacas/cow-1?rancho=ranch-9');
    // The real path: Home, its "Iniciar Sesión" link, then the form.
    await user.click(await screen.findByRole('link', { name: 'Iniciar Sesión' }));
    expect(sessionStorage.getItem('smartbell.linkedRanch')).toBe('ranch-9');
    await user.type(await screen.findByLabelText('Correo electrónico'), 'ana@example.com');
    await user.type(screen.getByLabelText('Contraseña', { selector: 'input' }), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Ingresar' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/vacas/cow-1'));
    expect(router.state.location.search).toBe('?rancho=ranch-9');
  });

  it('a refused account is signed out with the reason', async () => {
    stubApi(() => Response.json({ detail: 'email_in_use' }, { status: 409 }));
    const backend = new FakeBackend();
    renderApp(backend, '/entrar');

    await user.type(await screen.findByLabelText('Correo electrónico'), 'ana@example.com');
    await user.type(screen.getByLabelText('Contraseña', { selector: 'input' }), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Ingresar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ese correo ya pertenece a otra cuenta',
    );
    expect(backend.signOut).toHaveBeenCalled();
    expect(backend.user).toBeNull();
  });

  it('an API outage offers a retry that recovers', async () => {
    let fail = true;
    stubApi(() => (fail ? new Response('down', { status: 500 }) : Response.json(account(false))));
    renderApp(new FakeBackend('ana@example.com'), '/');

    await user.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(screen.getByText('No pudimos abrir tu cuenta')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByRole('navigation')).toBeInTheDocument();
  });

  it("a failed sign-up's profile is not sent with the next account", async () => {
    let fail = true;
    const calls = stubApi(() =>
      fail ? new Response('down', { status: 500 }) : Response.json(account(true)),
    );
    const backend = new FakeBackend();
    renderApp(backend, '/registro');
    await screen.findByRole('button', { name: 'Crear Cuenta' });
    await fillSignUp();
    await user.click(screen.getByRole('checkbox', { name: 'Acepto los Términos y condiciones' }));
    await user.click(screen.getByRole('button', { name: 'Crear Cuenta' }));
    await user.click(await screen.findByRole('button', { name: 'Cerrar sesión' }));

    fail = false;
    // Signing out leaves them on the sign-up form, whose footer goes to log-in.
    await user.click(await screen.findByRole('link', { name: 'Da click aquí' }));
    await user.type(await screen.findByLabelText('Correo electrónico'), 'luis@example.com');
    await user.type(screen.getByLabelText('Contraseña', { selector: 'input' }), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Ingresar' }));

    await screen.findByRole('heading', { name: 'Cuéntanos de tu rancho' });
    const last = calls.filter((call) => call.url === '/api/auth/session').at(-1);
    expect(last?.authorization).toBe('Bearer token-for-luis@example.com');
    expect(last?.body).toEqual({});
  });

  it('a refusal still leaves the splash when Firebase sign-out fails', async () => {
    stubApi(() => Response.json({ detail: 'email_in_use' }, { status: 409 }));
    const backend = new FakeBackend('ana@example.com');
    backend.signOut.mockRejectedValueOnce(new Error('storage'));
    renderApp(backend, '/entrar');

    expect(await screen.findByRole('alert')).toHaveTextContent('Ese correo ya pertenece');
  });

  it('forgot password answers the same whether or not the account exists', async () => {
    stubApi(() => Response.json(account(false)));
    const backend = new FakeBackend();
    renderApp(backend, '/entrar');

    await user.click(await screen.findByRole('link', { name: '¿Olvidaste tu contraseña?' }));
    await user.type(await screen.findByLabelText('Correo electrónico'), 'nadie@example.com');
    await user.click(screen.getByRole('button', { name: 'Enviar enlace' }));

    expect(await screen.findByRole('status')).toHaveTextContent('te enviamos un enlace');
    expect(backend.sendPasswordReset).toHaveBeenCalledWith('nadie@example.com');
  });

  it('closing the Google window is not an error', async () => {
    stubApi(() => Response.json(account(false)));
    const backend = new FakeBackend();
    renderApp(backend, '/entrar');

    await user.click(await screen.findByRole('button', { name: 'Continuar con Google' }));

    expect(backend.signInWithProvider).toHaveBeenCalledWith('google');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Cerrar sesión signs out and returns to the Home', async () => {
    stubApi(() => Response.json(account(false)));
    const backend = new FakeBackend('ana@example.com');
    const router = renderApp(backend, '/');

    await user.click(await screen.findByRole('button', { name: /Menú de cuenta/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Cerrar sesión' }));

    expect(await screen.findByRole('link', { name: 'Crear Cuenta' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/bienvenida');
    expect(backend.signOut).toHaveBeenCalled();
  });

  it('a signed-in visitor skips the guest pages, and API calls carry the token', async () => {
    const calls = stubApi(() => Response.json(account(false)));
    const router = renderApp(new FakeBackend('ana@example.com'), '/registro');

    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    await waitFor(() =>
      expect(calls.find((call) => call.url === '/api/dashboard')?.authorization).toBe(
        'Bearer token-for-ana@example.com',
      ),
    );
  });
});

describe('opening without signal', () => {
  afterEach(() => {
    onlineManager.setOnline(true);
    localStorage.clear();
  });
  const ranchButton = (name: string) => screen.findByRole('button', { name: new RegExp(name) });

  /** Opens the app with signal once, so the account is kept, then closes it. */
  async function openedBefore(as = 'ana@example.com') {
    stubApi(() => Response.json(account(false)));
    renderApp(new FakeBackend(as), '/');
    await ranchButton('Mi rancho');
    cleanup();
  }

  it('opens with the account as last read, then reads it again when the signal returns', async () => {
    await openedBefore();
    const calls = stubApi(() =>
      Response.json(
        account(false, [
          { id: 'r1', name: 'Rancho renombrado', role: 'DUENO', permissions: ['ANIMALS_CREATE'] },
        ]),
      ),
    );
    onlineManager.setOnline(false);
    renderApp(new FakeBackend('ana@example.com'), '/');
    expect(await ranchButton('Mi rancho')).toBeInTheDocument();
    expect(calls).toEqual([]);

    act(() => onlineManager.setOnline(true));
    expect(await ranchButton('Rancho renombrado')).toBeInTheDocument();
  });

  it('says the account is only the kept one until the API answers', async () => {
    await openedBefore();
    stubApi(() => Response.json(account(false)));
    onlineManager.setOnline(false);
    const Kept = () => {
      const { state } = useAuth();
      return <p>{state.status === 'signedIn' ? (state.kept ? 'kept' : 'read') : state.status}</p>;
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider backend={new FakeBackend('ana@example.com')}>
          <Kept />
        </AuthProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('kept')).toBeInTheDocument();
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByText('read')).toBeInTheDocument();
  });

  it('opens with it when the token or the API gets no answer', async () => {
    await openedBefore();
    stubApi(() => {
      throw new TypeError('Failed to fetch');
    });
    renderApp(new FakeBackend('ana@example.com'), '/');
    expect(await ranchButton('Mi rancho')).toBeInTheDocument();
    cleanup();

    const backend = new FakeBackend('ana@example.com');
    backend.getToken = () => Promise.reject(new AuthError('auth/network-request-failed'));
    renderApp(backend, '/');
    expect(await ranchButton('Mi rancho')).toBeInTheDocument();
  });

  it("never opens another user's account, nor one signed out of", async () => {
    await openedBefore();
    stubApi(() => {
      throw new TypeError('Failed to fetch');
    });
    onlineManager.setOnline(false);
    renderApp(new FakeBackend('beto@example.com'), '/');
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    cleanup();

    const backend = new FakeBackend('ana@example.com');
    renderApp(backend, '/');
    await ranchButton('Mi rancho');
    await act(() => backend.signOut());
    expect(localStorage.getItem('smartbell.account')).toBeNull();
  });

  it("signing out takes that person's screens with it", async () => {
    stubApi(() => Response.json(account(false)));
    const client = new QueryClient();
    const backend = new FakeBackend('ana@example.com');
    renderApp(backend, '/', client);
    await ranchButton('Mi rancho');
    client.setQueryData(['animals', 'herd'], { animals: [], complete: true });
    await act(() => backend.signOut());
    expect(client.getQueryData(['animals', 'herd'])).toBeUndefined();
  });

  it('leaves the kept account when the server refuses it once there is signal', async () => {
    await openedBefore();
    stubApi(() => Response.json({ detail: 'forbidden' }, { status: 403 }));
    onlineManager.setOnline(false);
    renderApp(new FakeBackend('ana@example.com'), '/');
    await ranchButton('Mi rancho');
    act(() => onlineManager.setOnline(true));
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mi rancho/ })).toBeNull();
    cleanup();

    stubApi(() => Response.json({ detail: 'email_in_use' }, { status: 409 }));
    onlineManager.setOnline(false);
    const backend = new FakeBackend('ana@example.com');
    renderApp(backend, '/');
    await ranchButton('Mi rancho');
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(backend.signOut).toHaveBeenCalled());
  });

  it('opens with it when the API is down, or the token or the API hangs', async () => {
    await openedBefore();
    stubApi(() => Response.json({ detail: 'Service Unavailable' }, { status: 503 }));
    renderApp(new FakeBackend('ana@example.com'), '/');
    expect(await ranchButton('Mi rancho')).toBeInTheDocument();
    cleanup();

    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const hung = vi.fn(
      (request: Request) =>
        new Promise<Response>((_, reject) =>
          request.signal.addEventListener('abort', () => reject(new TypeError('aborted'))),
        ),
    );
    vi.stubGlobal('fetch', hung);
    renderApp(new FakeBackend('ana@example.com'), '/');
    await waitFor(() => expect(hung).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Mi rancho/ })).toBeNull();
    limit.abort();
    expect(await ranchButton('Mi rancho')).toBeInTheDocument();
    timeout.mockRestore();
    cleanup();

    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const backend = new FakeBackend('ana@example.com');
      backend.getToken = () => new Promise(() => {});
      renderApp(backend, '/');
      await act(() => vi.advanceTimersByTimeAsync(8000));
      expect(screen.getByRole('button', { name: /Mi rancho/ })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
