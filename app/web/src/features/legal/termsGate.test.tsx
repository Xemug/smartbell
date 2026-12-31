import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appRoutes } from '../../app/appRoutes';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { AuthProvider } from '../auth/AuthProvider';
import type { AuthBackend } from '../auth/backend';
import { termsVersion } from './documents';

vi.mock('../config/ranch/RanchMap', () => ({ default: () => null }));

const DAY = 24 * 60 * 60 * 1000;
const backend = {
  onChange(listener: (signedIn: boolean) => void) {
    queueMicrotask(() => listener(true));
    return () => {};
  },
  getToken: async () => 'token',
  uid: () => 'uid-1',
  hasPassword: () => true,
} as unknown as AuthBackend;

const ranch = (id: string, name: string, is_demo = false) => ({
  id,
  name,
  role: 'DUENO',
  permissions: ['ANIMALS_VIEW'],
  is_owner: true,
  is_demo,
});
const DEMO = ranch('demo', 'Rancho de ejemplo', true);

let terms: { status: string; due_at: string | null };
let ranches: ReturnType<typeof ranch>[];
let answers: unknown[];
let reached: string[]; // The ranches any screen read from.
let failing: boolean;
let closed: boolean; // The API refuses the real ranch.
let accountReads: number;

const profile = () => ({ id: 'u1', first_name: 'Ana', usage_recording: true, terms });

async function answer(request: Request): Promise<Response> {
  const { pathname: path } = new URL(request.url);
  const active = request.headers.get('X-Ranch-Id');
  if (path === '/api/users/me/terms') {
    const body = (await request.json()) as { accept: boolean };
    answers.push(body);
    if (failing) return Response.json({ detail: 'boom' }, { status: 500 });
    if (body.accept) terms = { status: 'ACCEPTED', due_at: null };
    return Response.json(profile());
  }
  const account = { user: profile(), ranches, ranch_creation: 'upsell', is_admin: false };
  if (path === '/api/auth/session') return Response.json({ ...account, created: false });
  if (path === '/api/auth/me') {
    accountReads += 1;
    return Response.json(account);
  }
  if (path === '/api/ranches/demo') {
    ranches = [...ranches, DEMO];
    return Response.json(DEMO, { status: 201 });
  }
  if (active) reached.push(active);
  if (closed && active === 'own') {
    terms = { ...terms, status: 'REQUIRED' };
    return Response.json({ detail: 'terms_required' }, { status: 403 });
  }
  return Response.json({}, { status: 404 });
}

function open(path = '/') {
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
  return { router, ...view };
}

const asked = () => screen.findByRole('heading', { name: 'Antes de entrar a tu rancho' });
const notAsked = () =>
  expect(
    screen.queryByRole('heading', { name: 'Antes de entrar a tu rancho' }),
  ).not.toBeInTheDocument();
const inApp = () => screen.findByRole('navigation', { name: 'Navegación principal' });
const press = async (name: string) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  localStorage.clear();
  terms = { status: 'REQUIRED', due_at: new Date(Date.now() - DAY).toISOString() };
  ranches = [ranch('own', 'Mi rancho')];
  answers = [];
  reached = [];
  failing = false;
  closed = false;
  accountReads = 0;
  vi.stubGlobal('fetch', vi.fn(answer));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

describe('a new account', () => {
  it('enters its ranch only after ticking the box, which saves which terms they were', async () => {
    open();
    await asked();
    expect(screen.getByText('Juan Bordes Ontiveros')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Términos y Condiciones' })).toHaveAttribute(
      'href',
      '/terminos',
    );
    expect(reached).toEqual([]); // Nothing of the ranch was read behind the question.

    await press('Continuar');
    expect(screen.getByText('Marca la casilla para continuar')).toBeInTheDocument();
    expect(answers).toEqual([]);

    await userEvent.click(screen.getByRole('checkbox'));
    await press('Continuar');
    await inApp();
    notAsked();
    expect(answers).toEqual([{ accept: true, version: termsVersion }]);
    expect(termsVersion).toMatch(/\d{4}$/);
  });

  it('says so when the answer could not be saved, and stays', async () => {
    failing = true;
    open();
    await asked();
    await userEvent.click(screen.getByRole('checkbox'));
    await press('Continuar');
    expect(await screen.findByText(/No pudimos guardar tu respuesta/)).toBeInTheDocument();
    await asked();
  });

  it('that says not now has the demo ranch, and is asked again at its own', async () => {
    const { router } = open('/tu-rancho');
    await asked();
    await press('Ahora no, ver el rancho de ejemplo');
    await inApp();
    notAsked();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(answers).toEqual([]);
    expect(reached).not.toContain('own');

    await userEvent.click(screen.getByRole('button', { name: 'Ir a mi rancho' }));
    await asked();
  });

  it.each(['/membresia', '/oferta', '/config/ranchos'])(
    'is asked at %s in the demo ranch too, and can go back',
    async (path) => {
      ranches = [ranch('own', 'Mi rancho'), DEMO];
      localStorage.setItem('smartbell.activeRanch.u1', 'demo');
      const { router } = open(path);
      await asked();
      await press('Ahora no, ver el rancho de ejemplo');
      await inApp();
      expect(router.state.location.pathname).toBe('/');
    },
  );
});

describe('someone who already had an account', () => {
  beforeEach(() => {
    terms = { status: 'PENDING', due_at: null };
  });

  it('can put it off, and is asked again after 7 days', async () => {
    const first = open();
    await asked();
    await press('Ahora no');
    await inApp();
    notAsked();
    expect(answers).toEqual([{ accept: false, version: termsVersion }]);
    first.unmount();

    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 6 * DAY);
    const second = open();
    await inApp();
    notAsked();
    second.unmount();

    clock.mockReturnValue(now + 7 * DAY + 1000);
    open();
    await asked();
    clock.mockRestore();
  });

  it('keeps the screen they are on when the 30 days end, and asks on leaving it', async () => {
    localStorage.setItem('smartbell.terms.putOff.u1', String(Date.now()));
    terms.due_at = new Date(Date.now() + DAY).toISOString();
    closed = true; // The API's clock is ahead of the phone's.
    const { router } = open();
    await inApp();
    await waitFor(() => expect(accountReads).toBeGreaterThan(0));
    notAsked();
    await act(() => router.navigate('/vacas'));
    await asked();
  });

  it('goes in without signal though the 30 days are up: they could not accept', async () => {
    terms.due_at = new Date(Date.now() - 1000).toISOString();
    const first = open();
    await asked(); // Leaves the account on the device.
    first.unmount();
    onlineManager.setOnline(false);
    open();
    await inApp();
    notAsked();
  });

  it('must accept once the 30 days are up, however lately they put it off', async () => {
    localStorage.setItem('smartbell.terms.putOff.u1', String(Date.now()));
    terms.due_at = new Date(Date.now() - 1000).toISOString();
    open();
    await asked();
    expect(screen.queryByRole('button', { name: 'Ahora no' })).not.toBeInTheDocument();
  });
});

it('someone who accepted is not asked', async () => {
  terms = { status: 'ACCEPTED', due_at: null };
  open();
  await inApp();
  notAsked();
});
