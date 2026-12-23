import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { SnackbarProvider } from '../ui/SnackbarProvider';
import { shellRoute } from './routes';
import { whatsappUrl } from './whatsapp';

interface ShellOptions {
  desktop: boolean;
  path?: string;
  media?: object;
  supportConfig?: object;
}

const defaultConfig = {
  whatsapp_number: '523334056398',
  support_message: null,
  payment_message: null,
  feature_message: null,
  community_url: null,
};

function renderShell({ desktop, path = '/', media, supportConfig = defaultConfig }: ShellOptions) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(
      () =>
        media ?? {
          matches: desktop,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
    ),
  );
  vi.stubGlobal('scrollTo', vi.fn());
  const fetch = vi.fn(async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/support/config') return Response.json(supportConfig);
    if (pathname === '/api/support/fake-door-taps') return new Response(null, { status: 204 });
    if (pathname === '/api/groups') return Response.json([]);
    // Reportes and the milk section: this suite only checks the navigation.
    if (/^\/api\/(milk|reports|dashboard)/.test(pathname))
      return Response.json({}, { status: 404 });
    if (pathname === '/api/animals')
      return Response.json({ items: [], total: 0, page: 1, page_size: 10 });
    if (pathname === '/api/tasks') return Response.json({ items: [], next_cursor: null });
    return Response.json({ status: 'ok' });
  });
  vi.stubGlobal('fetch', fetch);
  const router = createMemoryRouter([shellRoute], { initialEntries: [path] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SnackbarProvider>
        <RouterProvider router={router} />
      </SnackbarProvider>
    </QueryClientProvider>,
  );
  return { router, fetch };
}

const prefilled = (href: string | null) => new URL(href ?? '').searchParams.get('text');

describe('AppShell', () => {
  it('shows the five mobile tabs, with Tareas first and no Alertas or Historial', () => {
    renderShell({ desktop: false });
    const nav = screen.getByRole('navigation');
    const names = [...nav.querySelectorAll('a, button')].map((el) => el.textContent);
    expect(names).toEqual(['Tareas', 'Vacas', 'Grupos', 'Reportes', 'Ranchos']);
  });

  it('shows the six web items', () => {
    renderShell({ desktop: true });
    const nav = screen.getByRole('navigation');
    const names = [...nav.querySelectorAll('a, button')].map((el) => el.textContent);
    expect(names).toEqual(['Tareas', 'Vacas', 'Grupos', 'Reportes', 'Usuarios', 'Ranchos']);
  });

  it.each([false, true])(
    'shows the offline ribbon under the top bar only while offline (desktop: %s)',
    (desktop) => {
      const ribbon = 'Sin conexión. Lo que registres se enviará al recuperar la señal.';
      renderShell({ desktop });
      expect(screen.queryByText(ribbon)).toBeNull();
      try {
        act(() => onlineManager.setOnline(false));
        const shown = screen.getByRole('status');
        expect(shown).toHaveTextContent(ribbon);
        // Right after the bar, inside the same sticky block.
        expect(screen.getByRole('banner').nextElementSibling).toBe(shown);
      } finally {
        act(() => onlineManager.setOnline(true));
      }
      expect(screen.queryByText(ribbon)).toBeNull();
    },
  );

  it('goes to built tabs and marks the active one', async () => {
    const { router } = renderShell({ desktop: false });
    await userEvent.click(screen.getByRole('link', { name: 'Vacas' }));
    expect(router.state.location.pathname).toBe('/vacas');
    expect(screen.getByRole('link', { name: 'Vacas' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Tareas' })).not.toHaveAttribute('aria-current');
  });

  it.each([
    [false, 'Ranchos'],
    [true, 'Usuarios'],
  ])('fake door (desktop %s): %s opens the modal and stays put', async (desktop, tab) => {
    const { router } = renderShell({ desktop });
    await userEvent.click(screen.getByRole('button', { name: tab }));
    const dialog = await screen.findByRole('dialog', { name: 'Funcionalidad en construcción' });
    const link = within(dialog).getByRole('link', { name: 'Contactar en WhatsApp' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(prefilled(link.getAttribute('href'))).toBe(
      `Me interesa la funcionalidad ${tab}, quisiera conocer más acerca de la misma`,
    );
    expect(router.state.location.pathname).toBe('/');
  });

  it('avatar menu has the §1.13 items and Soporte opens WhatsApp prefilled', async () => {
    renderShell({ desktop: false });
    await userEvent.click(screen.getByRole('button', { name: /Menú de cuenta/ }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((el) => el.textContent)).toEqual([
      'Mi perfil',
      'Mis ranchos',
      'Mensajes recibidos',
      'Administrar usuarios',
      'English',
      'Soporte',
      'Cerrar sesión',
    ]);
    const soporte = screen.getByRole('menuitem', { name: 'Soporte' });
    expect(new URL(soporte.getAttribute('href') ?? '').host).toBe('wa.me');
    expect(prefilled(soporte.getAttribute('href'))).toBe(
      'Necesito que me ayuden a usar Smartbell.',
    );
  });

  it('counts each fake-door tap by feature', async () => {
    const { fetch } = renderShell({ desktop: true });
    await userEvent.click(screen.getByRole('button', { name: 'Ranchos' }));
    await screen.findByRole('dialog');
    await vi.waitFor(() => {
      const taps = fetch.mock.calls
        .map(([request]) => request)
        .filter((request) => new URL(request.url).pathname === '/api/support/fake-door-taps');
      expect(taps).toHaveLength(1);
      expect(taps[0]?.method).toBe('POST');
    });
    const tap = fetch.mock.calls
      .map(([request]) => request)
      .find((request) => new URL(request.url).pathname === '/api/support/fake-door-taps');
    expect(await tap?.json()).toEqual({ feature: 'RANCHOS' });
  });

  it('uses the number and copy the api serves', async () => {
    renderShell({
      desktop: false,
      supportConfig: {
        ...defaultConfig,
        whatsapp_number: '5213312345678',
        support_message: 'Ayuda, por favor.',
        feature_message: 'Quiero {nombre} ya.',
      },
    });
    await userEvent.click(screen.getByRole('button', { name: /Menú de cuenta/ }));
    const soporte = await screen.findByRole('menuitem', { name: 'Soporte' });
    await vi.waitFor(() =>
      expect(new URL(soporte.getAttribute('href') ?? '').pathname).toBe('/5213312345678'),
    );
    expect(prefilled(soporte.getAttribute('href'))).toBe('Ayuda, por favor.');
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Ranchos' }));
    const dialog = await screen.findByRole('dialog');
    const link = within(dialog).getByRole('link', { name: 'Contactar en WhatsApp' });
    expect(prefilled(link.getAttribute('href'))).toBe('Quiero Ranchos ya.');
  });

  it('avatar items route to their config pages', async () => {
    const { router } = renderShell({ desktop: true });
    await userEvent.click(screen.getByRole('button', { name: /Menú de cuenta/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mi perfil' }));
    expect(router.state.location.pathname).toBe('/config/perfil');
    await userEvent.click(screen.getByRole('button', { name: /Menú de cuenta/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mensajes recibidos' }));
    expect(router.state.location.pathname).toBe('/config/mensajes');
    expect(await screen.findByRole('heading', { name: 'Mensajes recibidos' })).toBeInTheDocument();
  });

  it('switches ranch from the stub context', async () => {
    renderShell({ desktop: false });
    await userEvent.click(screen.getByRole('button', { name: /Rancho San José/ }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Rancho El Mezquite' }));
    expect(screen.getByRole('button', { name: /Rancho El Mezquite/ })).toBeInTheDocument();
  });

  it('reads the bell count from the context', () => {
    renderShell({ desktop: true });
    expect(screen.getByRole('link', { name: 'Notificaciones: 4' })).toHaveAttribute(
      'href',
      '/config/mensajes',
    );
  });

  it('keeps the page mounted when the layout crosses the breakpoint', async () => {
    const listeners: (() => void)[] = [];
    const media = {
      matches: false,
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      removeEventListener: vi.fn(),
    };
    renderShell({ desktop: false, path: '/vacas', media });
    const heading = screen.getByRole('heading', { name: 'Administra tus vacas' });
    expect(screen.queryByRole('link', { name: 'Usuarios' })).toBeNull();

    media.matches = true;
    act(() => listeners.forEach((fn) => fn()));

    expect(await screen.findByRole('button', { name: 'Usuarios' })).toBeInTheDocument();
    expect(heading).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Administra tus vacas' })).toBe(heading);
  });

  it('lifts snackbars over the tab bar only while it is on screen', () => {
    renderShell({ desktop: false });
    const lift = () => document.documentElement.style.getPropertyValue('--snackbar-lift');
    expect(lift()).toBe('4rem');
    cleanup();
    expect(lift()).toBe('');
  });

  it('switches to the app’s own English from the account menu, and back', async () => {
    renderShell({ desktop: true });
    await userEvent.click(screen.getByRole('button', { name: /Menú de cuenta/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'English' }));
    expect(await screen.findByRole('link', { name: 'Reports' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem('smartbell.language')).toBe('en');
    await userEvent.click(screen.getByRole('button', { name: /Account menu/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Español' }));
    expect(await screen.findByRole('link', { name: 'Reportes' })).toBeInTheDocument();
    expect(localStorage.getItem('smartbell.language')).toBe('es-MX');
  });

  it('sends unknown paths home, inside the shell', () => {
    const { router } = renderShell({ desktop: true, path: '/reportes/12' });
    expect(router.state.location.pathname).toBe('/');
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });

  it('holds deep links to unbuilt features on a placeholder page', () => {
    renderShell({ desktop: true, path: '/ranchos' });
    expect(screen.getByRole('heading', { name: 'Ranchos' })).toBeInTheDocument();
  });

  it('opens Reportes, and keeps it lit in the milk section its KPI opens', async () => {
    const { router } = renderShell({ desktop: true });
    await userEvent.click(screen.getByRole('link', { name: 'Reportes' }));
    expect(router.state.location.pathname).toBe('/reportes');
    expect(await screen.findByRole('heading', { name: 'Reportes' })).toBeInTheDocument();
    cleanup();
    renderShell({ desktop: true, path: '/leche/registros' });
    expect(screen.getByRole('link', { name: 'Reportes' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Vacas' })).not.toHaveAttribute('aria-current');
  });
});

describe('whatsappUrl', () => {
  it('encodes the message', () => {
    expect(whatsappUrl('¿Hola & adiós?')).toBe(
      'https://wa.me/523334056398?text=%C2%BFHola%20%26%20adi%C3%B3s%3F',
    );
  });

  it('takes the number from the config when given', () => {
    expect(whatsappUrl('Hola', '5213312345678')).toBe('https://wa.me/5213312345678?text=Hola');
  });
});
