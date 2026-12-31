import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openedFrom } from '../../analytics/events';
import {
  ActiveRanchContext,
  type ActiveRanchApi,
  type Ranch,
  type Role,
} from '../../app/useActiveRanch';
import { AuthContext, type AuthApi } from '../auth/useAuth';
import { MembershipPage } from '../onboarding/MembershipPage';
import { OfferPage } from '../onboarding/OfferPage';
import { settling } from './billing';
import { activation, doubt } from './useCheckout';

const tracked = vi.hoisted(() => vi.fn());
vi.mock('../../analytics/mixpanel', async (actual) => ({
  ...(await actual<object>()),
  track: tracked,
}));

const env = vi.hoisted(() => ({ key: 'rcb_test' }));

vi.mock('../../app/config', async (original) => ({
  ...(await original<object>()),
  get revenueCatWebKey() {
    return env.key;
  },
}));

/** RevenueCat, as its SDK shows it. */
const rc = vi.hoisted(() => {
  class PurchasesError extends Error {
    constructor(readonly errorCode: number) {
      super(`rc ${errorCode}`);
    }
  }
  return {
    PurchasesError,
    loads: 0,
    configured: null as string | null,
    config: null as Record<string, unknown> | null,
    pro: null as { isSandbox: boolean } | null,
    sandbox: true,
    manageUrl: null as string | null,
    currency: 'MXN',
    prices: null as [number, number] | null,
    recordFails: false,
    pricesFail: false,
    recordReads: 0,
    purchases: [] as Record<string, unknown>[],
    purchase: async (): Promise<void> => {},
  };
});

vi.mock('@revenuecat/purchases-js', () => {
  rc.loads += 1;
  const pkg = (id: string, amount: number) => ({
    identifier: id,
    product: { price: { amountMicros: amount * 1_000_000, currency: rc.currency } },
  });
  const instance = {
    getAppUserId: () => rc.configured,
    changeUser: async (uid: string) => {
      rc.configured = uid;
    },
    isSandbox: () => rc.sandbox,
    getCustomerInfo: async () => {
      rc.recordReads += 1;
      if (rc.recordFails) throw new rc.PurchasesError(10);
      return {
        entitlements: { active: rc.pro ? { Pro: rc.pro } : {} },
        managementURL: rc.manageUrl,
      };
    },
    getOfferings: async () => {
      if (rc.pricesFail) throw new rc.PurchasesError(10);
      return {
        all: rc.prices
          ? {
              default: {
                monthly: pkg('$rc_monthly', rc.prices[0]),
                annual: pkg('$rc_annual', rc.prices[1]),
              },
            }
          : {},
      };
    },
    purchase: async (params: Record<string, unknown>) => {
      rc.purchases.push(params);
      await rc.purchase();
    },
  };
  return {
    PurchasesError: rc.PurchasesError,
    ErrorCode: {
      UserCancelledError: 1,
      StoreProblemError: 2,
      ProductAlreadyPurchasedError: 6,
      NetworkError: 10,
      PaymentPendingError: 20,
    },
    Purchases: {
      isConfigured: () => rc.configured !== null,
      getSharedInstance: () => instance,
      configure: (config: Record<string, unknown>) => {
        rc.config = config;
        rc.configured = config.appUserId as string;
        return instance;
      },
    },
  };
});

let apiPro: boolean;
let planFails: boolean;
let planReads: number;
let step: string;
let offerAnswers: number;
let uid: string;
const refreshAccount = vi.fn(async () => {});

const user = userEvent.setup();

const setActiveRanch = vi.fn();

function renderPage(
  at: string | { pathname: string; state: unknown } = '/membresia',
  role: Role = 'DUENO',
  others: Ranch[] = [],
) {
  const ranch = { id: 'r-1', name: 'La Esperanza', role };
  const ranches: ActiveRanchApi = {
    ranches: [ranch, ...others],
    activeRanch: ranch,
    setActiveRanch,
    can: () => true,
    unreadCount: 0,
    userName: 'Ana',
  };
  const auth = {
    refreshAccount,
    uid: () => uid,
    state: { status: 'signedIn', account: { user: { email: 'ana@example.com' } } },
  } as unknown as AuthApi;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AuthContext.Provider value={auth}>
        <ActiveRanchContext.Provider value={ranches}>
          <MemoryRouter initialEntries={[at]}>
            <Routes>
              <Route path="/" element={<p>inicio</p>} />
              <Route path="/oferta" element={<OfferPage />} />
              <Route path="/membresia" element={<MembershipPage />} />
            </Routes>
          </MemoryRouter>
        </ActiveRanchContext.Provider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

const priceButton = (name: string) => screen.findByRole('button', { name });
const pay = async () => user.click(await priceButton('$99 MXN Mensual'));

const timing = { activation: { ...activation }, settling: { ...settling }, doubt: { ...doubt } };

beforeEach(() => {
  Object.assign(rc, {
    configured: null,
    config: null,
    pro: null,
    sandbox: true,
    manageUrl: null,
    currency: 'MXN',
    prices: [99, 999],
    recordFails: false,
    pricesFail: false,
    purchases: [],
    purchase: async () => {
      rc.pro = { isSandbox: true };
      rc.manageUrl = 'https://pay.rev.cat/portal';
    },
  });
  env.key = 'rcb_test';
  apiPro = false;
  planFails = false;
  planReads = 0;
  step = 'OFFER';
  offerAnswers = 0;
  uid = 'firebase-uid';
  refreshAccount.mockClear();
  localStorage.clear();
  tracked.mockClear();
  setActiveRanch.mockClear();
  Object.assign(activation, { every: 20, slowAfter: 5000, everyWhenSlow: 20 });
  Object.assign(settling, { wait: 60, every: 10, answer: 60 });
  Object.assign(doubt, { every: 20, lasts: 5000 });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (request: Request) => {
    const path = new URL(request.url).pathname;
    if (path === '/api/ranch/plan') {
      planReads += 1;
      return planFails
        ? Response.json({ detail: 'boom' }, { status: 500 })
        : Response.json({ has_pro: apiPro });
    }
    if (path === '/api/onboarding/status')
      return Response.json({
        step: apiPro ? 'DONE' : step,
        registered_cows: 1,
        declared_cows: 80,
      });
    if (path === '/api/onboarding/offer/seen') {
      offerAnswers += 1;
      step = 'DONE';
      return new Response(null, { status: 204 });
    }
    return Response.json({}, { status: 500 });
  });
});

afterEach(async () => {
  // A checkout left open goes on writing its marker, which would hold back the next test's.
  await waitFor(() => expect(document.getElementById('rcb-ui-root')).toBeNull());
  Object.assign(activation, timing.activation);
  Object.assign(settling, timing.settling);
  Object.assign(doubt, timing.doubt);
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
});

describe('the prices', () => {
  it('come from RevenueCat, with the saving worked out from them', async () => {
    renderPage();

    expect(await priceButton('$99 MXN Mensual')).toBeEnabled();
    expect(screen.getByRole('button', { name: '$999 MXN Anual' })).toBeEnabled();
    expect(screen.getByText('Ahorra $189 MXN pagando anualmente')).toBeInTheDocument();
    expect(screen.getByText(/Se renueva de forma automática.*cancelar/)).toBeInTheDocument();
    // The other way to pay stays.
    expect(screen.getByRole('link', { name: 'Escríbenos por WhatsApp' })).toBeInTheDocument();
  });

  it('are in dollars when RevenueCat says so', async () => {
    rc.currency = 'USD';
    rc.prices = [4.99, 49.99];
    renderPage();

    expect(await priceButton('$4.99 USD Mensual')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '$49.99 USD Anual' })).toBeInTheDocument();
    expect(screen.getByText('Ahorra $9.89 USD pagando anualmente')).toBeInTheDocument();
  });

  it.each([
    ['the offering has no web products', () => (rc.prices = null)],
    ['RevenueCat does not answer', () => (rc.recordFails = true)],
    ['the build has no key', () => (env.key = '')],
    ['the plan cannot be read', () => (planFails = true)],
    ['there is no signal', () => onlineManager.setOnline(false)],
    [
      'it is the iPhone or Android build',
      () => vi.stubGlobal('Capacitor', { isNativePlatform: () => true }),
    ],
  ])('give way to WhatsApp, with no price, when %s', async (_, arrange) => {
    arrange();
    renderPage();

    const yearly = await screen.findByRole('link', { name: 'Anual' });
    expect(yearly).toHaveAttribute('href', expect.stringContaining('wa.me'));
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });
});

describe('paying', () => {
  it('is done as the Firebase uid, and shows Pro only once the API says so', async () => {
    renderPage();
    await pay();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
    expect(screen.queryByText(/está activa/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
    expect(rc.config).toMatchObject({ apiKey: 'rcb_test', appUserId: 'firebase-uid' });
    expect(rc.purchases).toEqual([
      expect.objectContaining({
        rcPackage: expect.objectContaining({ identifier: '$rc_monthly' }),
        customerEmail: 'ana@example.com',
        selectedLocale: 'es-MX',
      }),
    ]);

    apiPro = true;
    expect(await screen.findByText('¡Listo! Tu membresía está activa.')).toBeInTheDocument();
    // The account says who may add ranches, so it is read again without a reload.
    expect(refreshAccount).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole('button', { name: 'Administrar o cancelar mi membresía' }),
    ).toBeInTheDocument();
  });

  it('buys the yearly package for the yearly plan', async () => {
    renderPage();
    await user.click(await priceButton('$999 MXN Anual'));

    await waitFor(() => expect(rc.purchases).toHaveLength(1));
    expect(rc.purchases[0]).toMatchObject({ rcPackage: { identifier: '$rc_annual' } });
  });

  it('switches RevenueCat to whoever is signed in now', async () => {
    rc.configured = 'someone-else';
    renderPage();
    await priceButton('$99 MXN Mensual');

    expect(rc.configured).toBe('firebase-uid');
  });

  it('says a slow activation is coming, and not to pay again', async () => {
    activation.slowAfter = 40;
    renderPage();
    await pay();

    expect(await screen.findByText(/tardando más.*No pagues otra vez/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
    apiPro = true;
    expect(await screen.findByText('¡Listo! Tu membresía está activa.')).toBeInTheDocument();
  });

  it('after a reload, waits for the payment RevenueCat already has', async () => {
    rc.pro = { isSandbox: true };
    renderPage();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
  });

  it('after a reload, does not offer WhatsApp to someone who paid when the plan is unreadable', async () => {
    rc.pro = { isSandbox: true };
    planFails = true;
    renderPage();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
  });

  it('says the checkout was closed, and lets them try again', async () => {
    rc.purchase = async () => {
      throw new rc.PurchasesError(1);
    };
    renderPage();
    await pay();

    expect(await screen.findByText(/Cerraste el pago.*no pagues otra vez/)).toBeInTheDocument();
    // Closing doesn't prove that nothing was charged, so it isn't said.
    expect(screen.queryByText(/ningún cargo/)).not.toBeInTheDocument();
    await pay();
    await waitFor(() => expect(rc.purchases).toHaveLength(2));
  });

  it.each([
    ['closed', 1],
    ['cut off', 10],
    ['reported as failed', 20],
  ])('finds a payment that lands just after the checkout was %s', async (_, code) => {
    Object.assign(settling, { wait: 5000 });
    rc.purchase = async () => {
      throw new rc.PurchasesError(code);
    };
    renderPage();
    await pay();

    expect(await screen.findByText(/Revisando tu pago/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
    rc.pro = { isSandbox: true };
    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
  });

  it.each([
    ['the charge failed', 20],
    ['the payment could not be set up', 2],
  ])('says the payment was not completed when %s', async (_, code) => {
    rc.purchase = async () => {
      throw new rc.PurchasesError(code);
    };
    renderPage();
    await pay();

    expect(await screen.findByRole('alert')).toHaveTextContent('El pago no se completó');
    expect(await priceButton('$99 MXN Mensual')).toBeEnabled();
  });

  it('takes a plan RevenueCat says they already have as paid', async () => {
    rc.purchase = async () => {
      throw new rc.PurchasesError(6);
    };
    renderPage();
    await pay();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
  });

  it.each([
    ['holds the payment', true, 'Recibimos tu pago'],
    ['does not', false, /No pudimos confirmar si tu pago/],
  ])(
    'does not wait forever for an SDK that closed and never answered, when RevenueCat %s',
    async (_, landed, said) => {
      rc.purchase = async () => {
        const root = document.getElementById('rcb-ui-root');
        root?.append(document.createElement('form'));
        setTimeout(() => {
          root?.replaceChildren();
          if (landed) rc.pro = { isSandbox: true };
        }, 100);
        await new Promise(() => {});
      };
      renderPage();
      await pay();

      expect(await screen.findByText(said, {}, { timeout: 3000 })).toBeInTheDocument();
      expect(document.getElementById('rcb-ui-root')).toBeNull();
    },
  );

  it('leaves an open checkout alone however long the card takes', async () => {
    Object.assign(settling, { answer: 20 });
    let finish = () => {};
    rc.purchase = async () => {
      document.getElementById('rcb-ui-root')?.append(document.createElement('form'));
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    };
    renderPage();
    await pay();
    await waitFor(() => expect(rc.purchases).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(document.querySelector('#rcb-ui-root form')).toBeInTheDocument();
    expect(screen.queryByText(/Revisando|No pudimos/)).not.toBeInTheDocument();
    finish();
    await waitFor(() => expect(document.getElementById('rcb-ui-root')).toBeNull());
  });

  describe('that could not be confirmed', () => {
    beforeEach(() => {
      rc.purchase = async () => {
        throw new rc.PurchasesError(10);
      };
    });
    const doubted = () => screen.findByText(/No pudimos confirmar si tu pago/);

    it('keeps the prices back until RevenueCat holds it', async () => {
      renderPage();
      await pay();
      await doubted();
      const reads = rc.recordReads;
      // Several clean "not yet" answers don't bring the prices back.
      await waitFor(() => expect(rc.recordReads).toBeGreaterThan(reads + 2));
      expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();

      rc.pro = { isSandbox: true };
      expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
      expect(rc.purchases).toHaveLength(1);
    });

    it('is still in doubt after a reload', async () => {
      const page = renderPage();
      await pay();
      await doubted();
      page.unmount();
      renderPage();

      expect(await doubted()).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
    });

    it('says so when none is found in the end', async () => {
      Object.assign(doubt, { lasts: 200 });
      renderPage();
      await pay();
      await doubted();

      expect(await screen.findByText(/No encontramos ningún pago/)).toBeInTheDocument();
      expect(await priceButton('$99 MXN Mensual')).toBeEnabled();
    });

    it('waits on, when RevenueCat cannot be asked', async () => {
      Object.assign(doubt, { lasts: 50 });
      rc.purchase = async () => {
        rc.recordFails = true;
        throw new rc.PurchasesError(1);
      };
      renderPage();
      await pay();
      await doubted();
      const reads = rc.recordReads;
      await waitFor(() => expect(rc.recordReads).toBeGreaterThan(reads + 4));

      expect(await doubted()).toBeInTheDocument();
    });
  });

  it('is remembered from the moment the checkout opens, however long it stays open', async () => {
    Object.assign(doubt, { lasts: 400 });
    let finish = () => {};
    rc.purchase = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const page = renderPage();
    await pay();
    await waitFor(() => expect(rc.purchases).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 600));
    // Reloaded, or opened in another tab, in mid-payment.
    page.unmount();
    renderPage();

    expect(await screen.findByText(/No pudimos confirmar si tu pago/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
    finish(); // Or it would go on being remembered in the next test.
    await waitFor(() => expect(localStorage).toHaveLength(0));
  });

  it('holds the prices back for as long as another tab has its checkout open', async () => {
    Object.assign(doubt, { lasts: 200 });
    const otherTab = () =>
      localStorage.setItem('smartbell.payment.firebase-uid', String(Date.now()));
    otherTab();
    const stillOpen = setInterval(otherTab, 20);
    try {
      renderPage();
      await screen.findByText(/No pudimos confirmar si tu pago/);
      await new Promise((resolve) => setTimeout(resolve, 600));

      expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
      expect(localStorage.getItem('smartbell.payment.firebase-uid')).not.toBeNull();
    } finally {
      clearInterval(stillOpen);
    }
    // Closed over there: the prices come back here.
    expect(await priceButton('$99 MXN Mensual')).toBeEnabled();
  });

  it('counts for real with the live key', async () => {
    rc.sandbox = false;
    rc.pro = { isSandbox: false };
    renderPage();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
  });

  it('is found after a reload even when the prices cannot be read', async () => {
    rc.pricesFail = true;
    rc.pro = { isSandbox: true };
    renderPage();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
  });

  it('stops asking the API once it says Pro', async () => {
    renderPage();
    await pay();
    apiPro = true;
    await screen.findByText('¡Listo! Tu membresía está activa.');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const reads = planReads;
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(planReads).toBe(reads);
  });

  it('does not open a second checkout while another tab has one', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    localStorage.setItem('smartbell.payment.firebase-uid', String(Date.now()));
    await pay();

    expect(await screen.findByText(/No pudimos confirmar si tu pago/)).toBeInTheDocument();
    expect(rc.purchases).toEqual([]);
  });

  it('opens one checkout however many times a price is tapped', async () => {
    let finish = () => {};
    rc.purchase = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    renderPage();
    const monthly = await priceButton('$99 MXN Mensual');
    const yearly = await priceButton('$999 MXN Anual');
    act(() => {
      monthly.click();
      yearly.click();
      monthly.click();
    });

    await waitFor(() => expect(rc.purchases).toHaveLength(1));
    expect(yearly).toBeDisabled();
    act(() => finish());
    await waitFor(() => expect(rc.purchases).toHaveLength(1));
  });
});

describe('what Mixpanel is told', () => {
  const monthly = { plan: 'monthly', place: 'membership', currency: 'MXN' };
  const sale = ['Membership purchased', { ...monthly, amount: 99 }];
  const seen = [
    'Membership page viewed',
    { pay_by: 'card', currency: 'MXN', opened_from: 'other' },
  ];
  const tapped = ['View > Monthly Membership', { place: 'membership', pay_by: 'card' }];
  const opened = ['Checkout opened', monthly];
  const without = (result: string) => ['Checkout not completed', { ...monthly, result }];

  it('is each step of a sale, once', async () => {
    renderPage();
    await pay();
    apiPro = true;
    await screen.findByText('¡Listo! Tu membresía está activa.');

    expect(tracked.mock.calls).toEqual([seen, tapped, opened, sale]);
  });

  it('is the sale from the offer, by the year', async () => {
    renderPage('/oferta');
    await user.click(await priceButton('$999 MXN Anual'));
    await screen.findByText('Recibimos tu pago');

    const yearly = { plan: 'yearly', place: 'offer', currency: 'MXN' };
    expect(tracked.mock.calls).toEqual([
      ['onboarding_paywall_loaded', { pay_by: 'card', currency: 'MXN' }],
      ['View > Annual Membership', { place: 'offer', pay_by: 'card' }],
      ['Checkout opened', yearly],
      ['Membership purchased', { ...yearly, amount: 999 }],
    ]);
  });

  it.each([
    ['closed', 1],
    ['failed', 20],
  ])('is a checkout that was %s, and no sale', async (result, code) => {
    rc.purchase = async () => {
      throw new rc.PurchasesError(code);
    };
    renderPage();
    await pay();
    await waitFor(() =>
      expect(tracked.mock.calls).toEqual([seen, tapped, opened, without(result)]),
    );
    await priceButton('$99 MXN Mensual');
  });

  it('is no sale for someone who already had it', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    rc.pro = { isSandbox: true };
    await pay();
    await screen.findByText('Recibimos tu pago');

    expect(tracked.mock.calls).toEqual([seen, tapped]);
  });

  it('is a try that never opened', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    planFails = true;
    await pay();
    await screen.findByRole('alert');

    expect(tracked.mock.calls).toEqual([seen, tapped, without('not_started')]);
  });

  it('is one sale for a payment in doubt that is found later, even after a reload', async () => {
    rc.purchase = async () => {
      throw new rc.PurchasesError(10);
    };
    const page = renderPage();
    await pay();
    await screen.findByText(/No pudimos confirmar si tu pago/);
    expect(tracked.mock.calls).toEqual([seen, tapped, opened, without('unconfirmed')]);
    page.unmount();
    tracked.mockClear();
    renderPage();
    rc.pro = { isSandbox: true };
    await screen.findByText('Recibimos tu pago');

    expect(tracked.mock.calls).toEqual([sale]);
    expect(localStorage).toHaveLength(0);
  });

  it('is no sale for a payment in doubt that never came', async () => {
    Object.assign(doubt, { lasts: 200 });
    rc.purchase = async () => {
      throw new rc.PurchasesError(10);
    };
    renderPage();
    await pay();
    await screen.findByText(/No encontramos ningún pago/);

    expect(tracked.mock.calls.map(([event]) => event)).not.toContain('Membership purchased');
  });

  it('is a try that never opened, while another tab has one', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    localStorage.setItem('smartbell.payment.firebase-uid', String(Date.now()));
    await pay();
    await screen.findByText(/No pudimos confirmar si tu pago/);

    expect(tracked.mock.calls).toEqual([seen, tapped, without('not_started')]);
  });

  it('is a sale even when the device refuses to remember it', async () => {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('refused');
    });
    renderPage();
    await pay();
    await screen.findByText('Recibimos tu pago');
    refuse.mockRestore();

    expect(tracked.mock.calls).toEqual([seen, tapped, opened, sale]);
  });

  it('is no second sale when another tab found the payment first', async () => {
    rc.purchase = async () => {
      rc.pro = { isSandbox: true };
      localStorage.removeItem('smartbell.payment.sale.firebase-uid');
    };
    renderPage();
    await pay();
    await screen.findByText('Recibimos tu pago');

    expect(tracked.mock.calls).toEqual([seen, tapped, opened]);
  });

  it('is no visit to the plans by someone who has Pro, before that is known', async () => {
    env.key = '';
    apiPro = true;
    renderPage();
    await screen.findByText('Tu membresía está activa.');

    expect(tracked).not.toHaveBeenCalled();
  });

  it('is which locked feature led to the plans', async () => {
    renderPage({ pathname: '/membresia', state: openedFrom('users') });
    await priceButton('$99 MXN Mensual');

    expect(tracked.mock.calls).toEqual([
      ['Membership page viewed', { pay_by: 'card', currency: 'MXN', opened_from: 'users' }],
    ]);
  });

  it('is asking to pay another way', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    await user.click(screen.getByRole('link', { name: 'Escríbenos por WhatsApp' }));

    expect(tracked).toHaveBeenLastCalledWith('WhatsApp payment tapped', { place: 'membership' });
  });

  it('is nothing about plans to a member who cannot buy', async () => {
    renderPage('/membresia', 'ADMINISTRADOR');
    await screen.findByText(/Solo el dueño de La Esperanza puede/);

    expect(tracked).not.toHaveBeenCalled();
  });
});

describe('who can buy', () => {
  it('not an owner who already has Pro, who can cancel instead', async () => {
    apiPro = true;
    rc.pro = { isSandbox: true };
    rc.manageUrl = 'https://apps.apple.com/account/subscriptions';
    renderPage();

    expect(await screen.findByText('Tu membresía está activa.')).toBeInTheDocument();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    // A button: Clarity would record a link's address.
    await userEvent.click(
      await screen.findByRole('button', { name: 'Administrar o cancelar mi membresía' }),
    );
    expect(open).toHaveBeenCalledWith(rc.manageUrl, '_blank', 'noopener,noreferrer');
    open.mockRestore();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
  });

  it('not an owner who got Pro elsewhere since the prices were read', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    apiPro = true;
    await pay();

    expect(await screen.findByText('Tu membresía está activa.')).toBeInTheDocument();
    expect(rc.purchases).toEqual([]);
  });

  it('not an owner who just paid in another tab, before the API knows', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    rc.pro = { isSandbox: true };
    await pay();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
    expect(rc.purchases).toEqual([]);
  });

  it('nobody, while the plan cannot be read again', async () => {
    renderPage();
    await priceButton('$99 MXN Mensual');
    planFails = true;
    await pay();

    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos abrir el pago');
    expect(rc.purchases).toEqual([]);
  });

  it('not a member who is not the owner', async () => {
    renderPage('/membresia', 'ADMINISTRADOR');

    expect(await screen.findByText(/Solo el dueño de La Esperanza puede/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /MXN/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Anual' })).not.toBeInTheDocument();
    expect(rc.configured).toBeNull();
  });

  it('an owner looking at someone else’s ranch, from their own', async () => {
    renderPage('/membresia', 'ADMINISTRADOR', [{ id: 'r-2', name: 'Mi rancho', role: 'DUENO' }]);
    await user.click(await screen.findByRole('button', { name: 'Cambiar a Mi rancho' }));

    expect(setActiveRanch).toHaveBeenCalledWith('r-2');
  });

  it('nobody else, when the ranch already has it', async () => {
    apiPro = true;
    renderPage('/membresia', 'ADMINISTRADOR');

    expect(
      await screen.findByText('La membresía de La Esperanza ya está activa.'),
    ).toBeInTheDocument();
  });

  it('a tester with a test purchase, for real, with the live key', async () => {
    rc.sandbox = false;
    rc.pro = { isSandbox: true };
    renderPage();

    expect(await priceButton('$99 MXN Mensual')).toBeEnabled();
  });
});

describe('the one-time offer', () => {
  it('stays open after a closed checkout', async () => {
    rc.purchase = async () => {
      throw new rc.PurchasesError(1);
    };
    renderPage('/oferta');
    await pay();

    expect(await screen.findByText(/Cerraste el pago/)).toBeInTheDocument();
    expect(await priceButton('$999 MXN Anual')).toBeEnabled();
    expect(offerAnswers).toBe(0);
  });

  it('ends when they pay, and stays to say it worked', async () => {
    renderPage('/oferta');
    await pay();

    expect(await screen.findByText('Recibimos tu pago')).toBeInTheDocument();
    await waitFor(() => expect(offerAnswers).toBe(1));
    apiPro = true;
    expect(await screen.findByText('¡Listo! Tu membresía está activa.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Ir a mi cuenta' }));
    expect(await screen.findByText('inicio')).toBeInTheDocument();
  });

  it('does not send them home while the checkout is open, even if the API knows first', async () => {
    let finish = () => {};
    rc.purchase = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    renderPage('/oferta');
    await pay();
    await waitFor(() => expect(rc.purchases).toHaveLength(1));
    apiPro = true;
    // Back from the bank's app: everything on screen is read again.
    act(() => void window.dispatchEvent(new Event('visibilitychange')));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText('inicio')).not.toBeInTheDocument();

    rc.pro = { isSandbox: true };
    act(() => finish());
    expect(await screen.findByText('¡Listo! Tu membresía está activa.')).toBeInTheDocument();
    expect(refreshAccount).toHaveBeenCalledTimes(1);
  });

  it('ends for whoever asks to pay another way', async () => {
    renderPage('/oferta');
    const other = await screen.findByRole('link', { name: /otro método de pago/ });
    expect(other).toHaveAttribute('href', expect.stringContaining('wa.me'));
    await user.click(other);

    expect(await screen.findByText('inicio')).toBeInTheDocument();
    await waitFor(() => expect(offerAnswers).toBe(1));
    expect(tracked.mock.calls.slice(1)).toEqual([['WhatsApp payment tapped', { place: 'offer' }]]);
  });
});
