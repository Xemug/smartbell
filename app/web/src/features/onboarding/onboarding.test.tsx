import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { shellRoute } from '../../app/routes';
import { ActiveRanchContext, type ActiveRanchApi } from '../../app/useActiveRanch';
import { AuthContext, type AuthApi } from '../auth/useAuth';
import { SnackbarProvider } from '../../ui/SnackbarProvider';
import { FirstCowPage } from './FirstCowPage';
import { MembershipPage } from './MembershipPage';
import { OfferPage } from './OfferPage';
import { RanchPage } from './RanchPage';

const tracked = vi.hoisted(() => vi.fn());
vi.mock('../../analytics/mixpanel', async (actual) => ({
  ...(await actual<object>()),
  track: tracked,
}));

const QUESTION = 'Tengo los números SINIIGA de mis vacas';

let saved: { has_siniiga_numbers: boolean | null; can_edit: boolean };
let current: string;
let patches: unknown[];
let answers: unknown[];
let statusReads: number;
let refuse: boolean;
let unreadable: boolean;
let onboarding: { step: string; registered_cows: number; declared_cows: number | null };
let statusFails: boolean;
let bornKind: string;
let offerAnswers: number;
let answerFails: number;
let held: Promise<void> | null;
let paymentMessage: string | null;
let allowed: boolean;

const refreshAccount = vi.fn(async () => {});

const activeRanch = (id: string): ActiveRanchApi => ({
  ranches: [{ id, name: 'Mi rancho', role: 'DUENO' }],
  activeRanch: { id, name: 'Mi rancho', role: 'DUENO' },
  setActiveRanch: vi.fn(),
  can: () => allowed,
  unreadCount: 0,
  userName: 'Ana',
});

function renderPage(at = '/primera-vaca') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (id: string) => (
    <QueryClientProvider client={client}>
      <AuthContext.Provider
        value={
          { refreshAccount, uid: () => null, state: { status: 'loading' } } as unknown as AuthApi
        }
      >
        <ActiveRanchContext.Provider value={activeRanch(id)}>
          <SnackbarProvider>
            <MemoryRouter initialEntries={[at]}>
              <Routes>
                <Route path="/" element={<p>inicio</p>} />
                <Route path="/tu-rancho" element={<RanchPage />} />
                <Route path="/primera-vaca" element={<FirstCowPage />} />
                <Route path="/oferta" element={<OfferPage />} />
                <Route path="/membresia" element={<MembershipPage />} />
              </Routes>
            </MemoryRouter>
          </SnackbarProvider>
        </ActiveRanchContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
  const view = render(page('r-1'));
  return {
    switchRanch: (id: string) => {
      current = id;
      view.rerender(page(id));
    },
  };
}

const next = async () => userEvent.click(await screen.findByRole('button', { name: 'Continuar' }));

beforeEach(() => {
  saved = { has_siniiga_numbers: null, can_edit: true };
  tracked.mockClear();
  current = 'r-1';
  patches = [];
  answers = [];
  refreshAccount.mockClear();
  statusReads = 0;
  refuse = false;
  unreadable = false;
  onboarding = { step: 'FIRST_COW', registered_cows: 0, declared_cows: 80 };
  statusFails = false;
  bornKind = 'VACA';
  offerAnswers = 0;
  answerFails = 0;
  held = null;
  paymentMessage = null;
  allowed = true;
  vi.stubGlobal('fetch', async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/onboarding/status') {
      statusReads += 1;
      await held;
      return statusFails
        ? Response.json({ detail: 'boom' }, { status: 500 })
        : Response.json(onboarding);
    }
    if (path === '/api/onboarding/ranch') {
      if (refuse) return Response.json({ detail: 'boom' }, { status: 500 });
      const body = await request.json();
      answers.push(body);
      onboarding = { step: 'FIRST_COW', registered_cows: 0, declared_cows: body.cows };
      return new Response(null, { status: 204 });
    }
    if (path === '/api/onboarding/offer/seen') {
      offerAnswers += 1;
      if (offerAnswers <= answerFails) return Response.json({ detail: 'boom' }, { status: 500 });
      onboarding = { ...onboarding, step: 'DONE' };
      return new Response(null, { status: 204 });
    }
    if (path === '/api/ranch/plan') return Response.json({ has_pro: false });
    if (path === '/api/groups') return Response.json([]);
    if (path === '/api/support/config') {
      return paymentMessage
        ? Response.json({ whatsapp_number: '5211111111', payment_message: paymentMessage })
        : Response.json({}, { status: 500 });
    }
    if (path === '/api/animals' && request.method === 'POST') {
      const cows = bornKind === 'VACA' ? 1 : 0;
      onboarding = { step: 'OFFER', registered_cows: cows, declared_cows: 80 };
      const { control_id } = await request.json();
      return Response.json({ id: 'a-1', control_id, kind: bornKind }, { status: 201 });
    }
    if (request.method === 'PATCH') {
      const body = await request.json();
      patches.push(body);
      if (refuse) return Response.json({ detail: 'boom' }, { status: 500 });
      Object.assign(saved, body);
    }
    if (unreadable) return Response.json({ detail: 'boom' }, { status: 500 });
    const id = request.headers.get('X-Ranch-Id') ?? current;
    return Response.json({ id, name: 'Mi rancho', ...saved });
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('the questions about the ranch', () => {
  beforeEach(() => {
    onboarding = { step: 'RANCH', registered_cows: 0, declared_cows: null };
  });

  async function answer(cows: string, liters: string, price = '10.5') {
    const fill = async (label: RegExp, text: string) => {
      const field = await screen.findByLabelText(label);
      await userEvent.clear(field);
      await userEvent.type(field, text);
    };
    await fill(/Nombre de tu rancho/, 'La Esperanza');
    await fill(/Vacas en producción/, cows);
    await fill(/Litros de leche al día/, liters);
    await fill(/Precio al que vendes/, price);
    await userEvent.click(screen.getByRole('button', { name: 'Ver mi rancho' }));
    return screen.findByRole('heading', { name: 'Así se ve tu rancho hoy' });
  }

  it('saves the answers, shows what the next level is worth, and goes on to the cow', async () => {
    renderPage('/tu-rancho');
    // The name every new ranch gets isn't the farmer's own.
    expect(await screen.findByLabelText(/Nombre de tu rancho/)).toHaveValue('');
    await answer('80', '1,440');

    expect(answers).toEqual([
      { name: 'La Esperanza', cows: 80, liters_per_day: 1440, price_per_liter: 10.5 },
    ]);
    expect(refreshAccount).toHaveBeenCalled(); // The header shows the new name.
    expect(screen.getAllByText('18 L')).toHaveLength(2);
    expect(screen.getByText(/llega a 23 L al día/)).toHaveTextContent('podrías estar vendiendo');
    expect(screen.getByText('$126,000')).toBeInTheDocument(); // (23 - 18) x 10.5 x 30 x 80
    expect(document.body).not.toHaveTextContent(/pérdida|Danone/i);
    await userEvent.click(screen.getByRole('button', { name: 'Registrar mi primera vaca' }));

    expect(await screen.findByRole('checkbox', { name: QUESTION })).toBeInTheDocument();
    // The herd only as a range; the name, the litres and the price not at all.
    expect(tracked.mock.calls).toEqual([
      ['Welcome >  Herd size', {}],
      ['Welcome >  Herd size captured', { herd_size: '80-150' }],
      ['Insights > Insight 1 loaded', { numbers_look_right: true }],
      ['Insights > Insight 1 finished'],
      ['Create cow onboarding > start', {}],
    ]);
  });

  it('encourages a high performer, with no money missing', async () => {
    renderPage('/tu-rancho');
    await answer('10', '310');

    expect(screen.getByText('¡Tu rancho ya es de alto rendimiento!')).toBeInTheDocument();
    expect(screen.getByText(/mantén tus estándares/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('$');
  });

  it("asks to check one cow's litres given as the herd's, and keeps the rest", async () => {
    renderPage('/tu-rancho');
    await answer('80', '20');
    expect(screen.getByRole('alert')).toHaveTextContent('0.3 L por vaca');
    expect(tracked).toHaveBeenLastCalledWith('Insights > Insight 1 loaded', {
      numbers_look_right: false,
    });
    expect(document.body).not.toHaveTextContent('$');
    await userEvent.click(screen.getByRole('button', { name: 'Corregir mis datos' }));

    expect(await screen.findByLabelText(/Vacas en producción/)).toHaveValue('80');
    await answer('80', '1600');
    expect(screen.getAllByText('20 L')).toHaveLength(2);
    expect(answers).toHaveLength(2);
  });

  it.each([
    ['180.5', '180.5', 180.5],
    ['1440', '1,440', 1440],
    ['1,440.5', '1,440.5', 1440.5],
  ])('shows %s litres as %s and saves that amount', async (typed, shown, liters) => {
    renderPage('/tu-rancho');
    const field = await screen.findByLabelText(/Litros de leche al día/);
    await userEvent.type(field, typed);
    expect(field).toHaveValue(shown);
    await answer('40', typed);

    expect(answers).toEqual([expect.objectContaining({ liters_per_day: liters })]);
  });

  it('takes no half cow', async () => {
    renderPage('/tu-rancho');
    await expect(answer('80.5', '1440')).rejects.toThrow();

    expect(screen.getByText('Escribe un número entero de vacas')).toBeInTheDocument();
    expect(answers).toEqual([]);
  });

  it('stays on the form when a save went through but its reply was lost', async () => {
    refuse = true;
    renderPage('/tu-rancho');
    await expect(answer('80', '1440')).rejects.toThrow();
    // The server has the answers: the step it gives from now on is the next one.
    onboarding = { step: 'FIRST_COW', registered_cows: 0, declared_cows: 80 };
    refuse = false;
    const reads = statusReads;
    act(() => onlineManager.setOnline(false));
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(statusReads).toBeGreaterThan(reads));

    await userEvent.click(screen.getByRole('button', { name: 'Ver mi rancho' }));
    expect(
      await screen.findByRole('heading', { name: 'Así se ve tu rancho hoy' }),
    ).toBeInTheDocument();
  });

  it('asks for every answer, above zero', async () => {
    renderPage('/tu-rancho');
    await userEvent.type(await screen.findByLabelText(/Vacas en producción/), '0');
    await userEvent.click(screen.getByRole('button', { name: 'Ver mi rancho' }));

    expect(await screen.findByText('Escribe un número mayor que 0')).toBeInTheDocument();
    expect(screen.getAllByText('Este campo es obligatorio')).toHaveLength(3);
    expect(answers).toEqual([]);
  });

  it('stays, and says so, when the answers could not be saved', async () => {
    refuse = true;
    renderPage('/tu-rancho');
    await expect(answer('80', '1440')).rejects.toThrow();

    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos guardar tus datos');
    expect(screen.getByLabelText(/Vacas en producción/)).toHaveValue('80');
  });

  it('can be left for later, going on to the first cow', async () => {
    renderPage('/tu-rancho');
    await userEvent.click(await screen.findByRole('link', { name: 'Omitir por ahora' }));

    expect(await screen.findByRole('checkbox', { name: QUESTION })).toBeInTheDocument();
    expect(tracked.mock.calls.filter(([event]) => event === 'Ranch questions skipped')).toEqual([
      ['Ranch questions skipped'],
    ]);
  });

  it('is not asked again once answered', async () => {
    onboarding = { step: 'FIRST_COW', registered_cows: 0, declared_cows: 80 };
    renderPage('/tu-rancho');

    expect(await screen.findByRole('checkbox', { name: QUESTION })).toBeInTheDocument();
    // Nor counted as asked.
    expect(tracked.mock.calls).toEqual([['Create cow onboarding > start', {}]]);
  });

  it('still asks when the step cannot be read', async () => {
    statusFails = true;
    renderPage('/tu-rancho');

    expect(await screen.findByLabelText(/Nombre de tu rancho/)).toBeInTheDocument();
  });
});

describe('the first-cow step', () => {
  it('saves yes, then opens the registration form', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('checkbox', { name: QUESTION }));
    await next();

    expect(await screen.findByLabelText(/Nombre o Número interno/)).toBeInTheDocument();
    expect(patches).toEqual([{ has_siniiga_numbers: true }]);
  });

  it('saves no when the box is left alone', async () => {
    renderPage();
    await next();

    expect(await screen.findByLabelText(/Nombre o Número interno/)).toBeInTheDocument();
    expect(patches).toEqual([{ has_siniiga_numbers: false }]);
  });

  it('keeps a yes saved before', async () => {
    saved.has_siniiga_numbers = true;
    renderPage();
    expect(await screen.findByRole('checkbox', { name: QUESTION })).toBeChecked();
    await next();

    expect(await screen.findByLabelText(/Nombre o Número interno/)).toBeInTheDocument();
    expect(patches).toEqual([]);
  });

  it('saves nothing when the saved answer could not be read', async () => {
    saved.has_siniiga_numbers = true;
    unreadable = true;
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No pudimos cargar los datos del rancho.',
    );
    expect(screen.queryByRole('checkbox', { name: QUESTION })).not.toBeInTheDocument();
    await next();

    expect(await screen.findByLabelText(/Nombre o Número interno/)).toBeInTheDocument();
    expect(patches).toEqual([]);
  });

  it('does not carry a tick over to another ranch', async () => {
    const { switchRanch } = renderPage();
    await userEvent.click(await screen.findByRole('checkbox', { name: QUESTION }));
    expect(screen.getByRole('checkbox', { name: QUESTION })).toBeChecked();

    switchRanch('r-2');

    await waitFor(() => expect(screen.getByRole('checkbox', { name: QUESTION })).not.toBeChecked());
  });

  it('stays, and says so, when the answer could not be saved', async () => {
    refuse = true;
    renderPage();
    await next();

    expect(
      await screen.findByText('No pudimos guardar tu respuesta. Intenta de nuevo.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Nombre o Número interno/)).not.toBeInTheDocument();
  });

  it('asks nothing of someone who may not edit the ranch', async () => {
    saved.can_edit = false;
    renderPage();
    expect(await screen.findByRole('button', { name: 'Continuar' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: QUESTION })).not.toBeInTheDocument();
    await next();

    expect(await screen.findByLabelText(/Nombre o Número interno/)).toBeInTheDocument();
    expect(patches).toEqual([]);
  });
});

/** The question, then the quick form with its two required fields. */
async function registerFirst() {
  await next();
  await userEvent.type(await screen.findByLabelText(/Nombre o Número interno/), '123');
  await userEvent.type(screen.getByLabelText(/Fecha nacimiento/), '15/01/2020');
  await userEvent.click(screen.getByRole('button', { name: 'Registrar' }));
}

const OFFER = /comienza a mejorar la rentabilidad/;

describe('the flow after the first cow', () => {
  it('goes Felicidades, offer, home when the offer is skipped', async () => {
    renderPage();
    await registerFirst();

    const congrats = await screen.findByRole('dialog', { name: '¡Felicidades!' });
    expect(congrats).toHaveTextContent('Ana, acabas de agregar tu primera vaca');
    expect(await screen.findByText('Llevas 1 de 80 vacas')).toBeInTheDocument();
    expect(congrats).not.toHaveTextContent('$');
    await userEvent.click(screen.getByRole('button', { name: 'Ir a mi cuenta' }));

    expect(await screen.findByText(OFFER)).toBeInTheDocument();
    // No card payments in this build: the plans open WhatsApp, with no price typed into the app.
    expect(screen.getByRole('link', { name: 'Mensual' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Anual' })).toBeInTheDocument();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/50|descuento/)).not.toBeInTheDocument();
    expect(offerAnswers).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Omitir e ir a mi cuenta' }));

    expect(await screen.findByText('inicio')).toBeInTheDocument();
    await waitFor(() => expect(offerAnswers).toBe(1));
    expect(tracked.mock.calls).toEqual([
      ['Create cow onboarding > start', {}],
      ['Create cow onboarding > end', { animal_kind: 'VACA', when: 'onboarding' }],
      ['onboarding_paywall_loaded', { pay_by: 'whatsapp' }],
    ]);
  });

  it('names a first heifer, with no progress: only cows count', async () => {
    bornKind = 'VAQUILLA';
    renderPage();
    await registerFirst();

    const congrats = await screen.findByRole('dialog', { name: '¡Felicidades!' });
    expect(congrats).toHaveTextContent('tu primera vaquilla');
    expect(congrats).not.toHaveTextContent('Llevas');
  });

  it('goes on to the offer when Felicidades is closed', async () => {
    renderPage();
    await registerFirst();
    await screen.findByRole('dialog', { name: '¡Felicidades!' });
    await userEvent.keyboard('{Escape}');

    expect(await screen.findByText(OFFER)).toBeInTheDocument();
  });

  it('lets the first cow wait', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Omitir por ahora' }));
    expect(screen.getByRole('button', { name: 'Ver un rancho de ejemplo' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Ir a mi rancho vacío' }));
    expect(tracked).toHaveBeenLastCalledWith('Create cow onboarding > skipped', {
      went_to: 'home',
    });

    expect(screen.getByText('inicio')).toBeInTheDocument();
    expect(offerAnswers).toBe(0);
  });

  it('goes back to the first cow from the choice, with what was typed', async () => {
    renderPage();
    await next();
    await userEvent.type(await screen.findByLabelText(/Nombre o Número interno/), '123');
    await userEvent.click(screen.getByRole('button', { name: 'Omitir por ahora' }));
    expect(screen.queryByRole('button', { name: 'Registrar' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Registrar mi primera vaca' }));

    expect(screen.getByRole('button', { name: 'Registrar' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Nombre o Número interno/)).toHaveValue('123');
  });

  it('resumes at the offer an account that left before answering it', async () => {
    onboarding = { step: 'OFFER', registered_cows: 1, declared_cows: 80 };
    renderPage();

    expect(await screen.findByText(OFFER)).toBeInTheDocument();
  });

  it.each(['/primera-vaca', '/oferta'])('never shows an answered offer again at %s', async (at) => {
    onboarding = { step: 'DONE', registered_cows: 1, declared_cows: 80 };
    renderPage(at);

    expect(await screen.findByText('inicio')).toBeInTheDocument();
    expect(screen.queryByText(OFFER)).not.toBeInTheDocument();
    expect(tracked).not.toHaveBeenCalled();
  });

  it('keeps the offer read during Felicidades if the next read fails', async () => {
    renderPage();
    await registerFirst();
    await screen.findByRole('dialog', { name: '¡Felicidades!' });
    statusFails = true;
    await userEvent.click(screen.getByRole('button', { name: 'Ir a mi cuenta' }));
    // The step was read while Felicidades was open, so the offer still shows.
    expect(await screen.findByText(OFFER)).toBeInTheDocument();
  });

  it('waits for a slow answer instead of trusting the one from before the first cow', async () => {
    renderPage();
    await next();
    let release = () => {};
    held = new Promise((resolve) => {
      release = resolve;
    });
    await userEvent.type(await screen.findByLabelText(/Nombre o Número interno/), '123');
    await userEvent.type(screen.getByLabelText(/Fecha nacimiento/), '15/01/2020');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Ir a mi cuenta' }));
    expect(screen.queryByText('inicio')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    act(() => release());
    expect(await screen.findByText(OFFER)).toBeInTheDocument();
  });

  it('saves a skip again when the first try fails', async () => {
    onboarding = { step: 'OFFER', registered_cows: 1, declared_cows: 80 };
    answerFails = 1;
    renderPage('/oferta');
    await userEvent.click(await screen.findByRole('button', { name: 'Omitir e ir a mi cuenta' }));

    expect(await screen.findByText('inicio')).toBeInTheDocument();
    await waitFor(() => expect(offerAnswers).toBe(2), { timeout: 3000 });
    expect(onboarding.step).toBe('DONE');
  });

  it('never takes an unread step for "no offer"', async () => {
    onboarding = { step: 'OFFER', registered_cows: 1, declared_cows: 80 };
    statusFails = true;
    renderPage('/oferta');
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar los planes');
    expect(screen.getByRole('link', { name: 'Ir a mi cuenta' })).toHaveAttribute('href', '/');

    statusFails = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText(OFFER)).toBeInTheDocument();
    expect(offerAnswers).toBe(0);
  });

  it('waits for the signal, and then opens the offer', async () => {
    onboarding = { step: 'OFFER', registered_cows: 1, declared_cows: 80 };
    onlineManager.setOnline(false);
    try {
      renderPage('/oferta');
      expect(await screen.findByText(/en cuanto vuelva la señal/)).toBeInTheDocument();
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    expect(await screen.findByText(OFFER)).toBeInTheDocument();
  });

  it('still registers when the step cannot be read', async () => {
    statusFails = true;
    renderPage();
    await next();

    expect(await screen.findByLabelText(/Nombre o Número interno/)).toBeInTheDocument();
  });

  it('sends home whoever may not register animals', async () => {
    allowed = false;
    renderPage();

    expect(await screen.findByText('inicio')).toBeInTheDocument();
  });
});

describe('the membership screen', () => {
  const messageOf = (name: RegExp) =>
    new URL(screen.getByRole<HTMLAnchorElement>('link', { name }).href).searchParams.get('text');

  it('opens WhatsApp with the plan from the offer, which ends', async () => {
    onboarding = { step: 'OFFER', registered_cows: 1, declared_cows: 80 };
    renderPage('/oferta');
    const yearly = await screen.findByRole('link', { name: /Anual/ });
    expect(messageOf(/Anual/)).toMatch(/membresía.*Plan: Anual\.$/);
    expect(yearly).toHaveAttribute('target', '_blank');
    await userEvent.click(yearly);

    expect(await screen.findByText('inicio')).toBeInTheDocument();
    await waitFor(() => expect(offerAnswers).toBe(1));
    expect(tracked.mock.calls).toEqual([
      ['onboarding_paywall_loaded', { pay_by: 'whatsapp' }],
      ['View > Annual Membership', { place: 'offer', pay_by: 'whatsapp' }],
    ]);
  });

  it("adds the plan to support's own message", async () => {
    paymentMessage = 'Quiero pagar de otra forma.';
    renderPage('/membresia');

    await waitFor(() =>
      expect(messageOf(/Anual/)).toBe('Quiero pagar de otra forma. Plan: Anual.'),
    );
  });

  it.each(['/oferta', '/membresia'])('lists what is included, and a demo, at %s', async (at) => {
    onboarding = { step: 'OFFER', registered_cows: 1, declared_cows: 80 };
    renderPage(at);

    expect(await screen.findByText('Agrega los colaboradores que necesites')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    const demo = screen.getByRole('link', { name: 'Agenda un demo' });
    expect(demo).toHaveAttribute('href', expect.stringContaining('calendar.app.google'));
    expect(demo).toHaveAttribute('target', '_blank');
  });

  it('keeps the offer open for whoever books a demo', async () => {
    onboarding = { step: 'OFFER', registered_cows: 1, declared_cows: 80 };
    renderPage('/oferta');
    await userEvent.click(await screen.findByRole('link', { name: 'Agenda un demo' }));

    expect(screen.getByRole('link', { name: 'Mensual' })).toBeInTheDocument();
    expect(offerAnswers).toBe(0);
    expect(tracked).toHaveBeenLastCalledWith('Schedule call membership onboarding', {
      place: 'offer',
    });
  });

  it('tells Mixpanel the same steps apart in the membership', async () => {
    renderPage('/membresia');
    await waitFor(() => expect(tracked).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('link', { name: 'Mensual' }));
    await userEvent.click(screen.getByRole('link', { name: 'Agenda un demo' }));

    expect(tracked.mock.calls).toEqual([
      ['Membership page viewed', { pay_by: 'whatsapp', opened_from: 'other' }],
      ['View > Monthly Membership', { place: 'membership', pay_by: 'whatsapp' }],
      ['Schedule call membership onboarding', { place: 'membership' }],
    ]);
  });

  it.each(['/oferta', '/membresia', '/tu-rancho', '/primera-vaca'])(
    'is a page of the app at %s',
    (path) => {
      expect(shellRoute.children?.map((route) => route.path)).toContain(path);
    },
  );

  it('types the monthly plan into the message', () => {
    renderPage('/membresia');

    expect(messageOf(/Mensual/)).toMatch(/Plan: Mensual\.$/);
  });
});
