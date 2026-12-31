import { expect, test, type Page, type Request } from '@playwright/test';

import { describeRanch, signUp } from './support/auth';

/**
 * What really leaves the browser for Mixpanel, with its own library and a stand-in for its server.
 * Needs the stack started with any token, which is never a real project's:
 * `VITE_MIXPANEL_TOKEN=e2e-token scripts/dev.sh`, and the same variable here. Not run in CI.
 */
test.skip(!process.env.VITE_MIXPANEL_TOKEN, 'needs a stack started with VITE_MIXPANEL_TOKEN');

// Playwright doesn't see what a page sends as it closes, so it can't stand in for Mixpanel then:
// the real address must lead nowhere, and tests wait for `sent` before they leave a page.
test.use({
  launchOptions: { args: ['--host-resolver-rules=MAP *.mixpanel.com 127.0.0.1:9'] },
});

interface Sent {
  event: string;
  properties: Record<string, unknown>;
}

/** Answers for Mixpanel (or refuses), and keeps every request made to it. */
async function standIn(page: Page, { blocked = false } = {}) {
  const requests: Request[] = [];
  await page.context().route(/mixpanel\.com|mxpnl\.com/, (route) => {
    requests.push(route.request());
    return blocked
      ? route.abort('blockedbyclient')
      : route.fulfill({ json: { status: 1 }, headers: { 'access-control-allow-origin': '*' } });
  });
  // Never the real support number.
  await page.context().route(/wa\.me|whatsapp\.com/, (route) => route.fulfill({ body: 'stub' }));
  const text = (request: Request) => {
    const data = new URLSearchParams(request.postData() ?? '').get('data') ?? '';
    return data.startsWith('[') || data.startsWith('{') ? data : atob(data);
  };
  const events = () =>
    requests
      .filter((request) => new URL(request.url()).pathname.startsWith('/track'))
      .flatMap((request) => JSON.parse(text(request)) as Sent[]);
  const names = () => events().map(({ event }) => event);
  return {
    requests,
    events,
    names,
    /** Waits for it: Mixpanel sends every five seconds. */
    sent: (event: string) => expect.poll(names, { timeout: 20_000 }).toContain(event),
    everything: () => requests.map((request) => request.url() + text(request)).join('\n'),
  };
}

async function registerFirstCow(page: Page) {
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Nombre o Número interno').fill('Lola');
  await page.getByLabel('Fecha nacimiento').fill('15/01/2022');
  await page.getByRole('button', { name: 'Registrar' }).click();
  await page.getByRole('button', { name: 'Ir a mi cuenta' }).click();
  await expect(page).toHaveURL(/\/oferta$/);
}

const ONBOARDING = [
  'Onboarding > Slides start',
  'Signup start',
  'User > Sign Up General',
  'User > Sign Up Regular',
  'Welcome >  Herd size',
  'Welcome >  Herd size captured',
  'Insights > Insight 1 loaded',
  'Insights > Insight 1 finished',
  'Create cow onboarding > start',
  'Create cow onboarding > end',
  'onboarding_paywall_loaded',
];

test('a new farmer’s steps go out once each, as one person, with nothing personal', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const mixpanel = await standIn(page);
  await page.goto('/?utm_source=facebook&utm_campaign=leche&fbclid=clickid', {
    referer: 'https://l.facebook.com/secret-referrer',
  });
  await mixpanel.sent('Onboarding > Slides start');
  const email = await signUp(page);
  await describeRanch(page);
  await registerFirstCow(page);
  await mixpanel.sent('onboarding_paywall_loaded');
  // An address with something typed in it.
  await page.goto('/vacas?q=busqueda-secreta');

  await mixpanel.sent('Viewed > Animal list');
  const steps = [...ONBOARDING, 'Viewed > Animal list'];
  const sent = mixpanel.events().filter(({ event }) => event !== '$identify');
  expect(sent.map(({ event }) => event).sort()).toEqual([...steps].sort());
  // A batch comes in any order: Mixpanel goes by the time of each.
  const time = (step: string) => Number(sent.find(({ event }) => event === step)?.properties.time);
  sent.sort((one, other) => time(one.event) - time(other.event));
  const times = steps.map(time);
  expect(times).toEqual([...times].sort((one, other) => one - other));

  const signedUp = sent.findIndex(({ event }) => event === 'User > Sign Up General');
  const people = new Set(sent.slice(signedUp).map(({ properties }) => properties.$user_id));
  expect(people.size).toBe(1);
  expect([...people][0]).toBeTruthy();
  // The steps before the account belong to the same device, so Mixpanel joins them to it.
  expect(new Set(sent.map(({ properties }) => properties.$device_id)).size).toBe(1);
  for (const { properties } of sent) {
    expect(properties).toMatchObject({
      platform: 'web',
      is_demo: false,
      utm_source: 'facebook',
      utm_campaign: 'leche',
    });
    expect(properties.app_version).toBeTruthy();
  }
  expect(sent.find(({ event }) => event.endsWith('captured'))?.properties.herd_size).toBe('80-150');

  const everything = mixpanel.everything();
  for (const secret of [
    email,
    'Ana',
    '3334567890',
    'La Esperanza',
    'Lola',
    '1440',
    '10.5',
    'busqueda-secreta',
    'clickid',
    'secret-referrer',
    'facebook.com',
    'localhost',
  ]) {
    expect(everything, secret).not.toContain(secret);
  }
  // Only events: no profiles, recordings or flags.
  expect([...new Set(mixpanel.requests.map((r) => new URL(r.url()).pathname))]).toEqual([
    '/track/',
  ]);
});

test('an invitation’s address never goes out', async ({ page }) => {
  const mixpanel = await standIn(page);
  await page.goto('/invitacion/token-secreto');
  await page.goto('/registro');

  await mixpanel.sent('Signup start');
  expect(mixpanel.everything()).not.toContain('token-secreto');
});

test('switched off, nothing goes out, then or after', async ({ page }) => {
  const mixpanel = await standIn(page);
  await signUp(page);
  await mixpanel.sent('User > Sign Up General');
  await page.goto('/config/perfil');
  const reloaded = page.waitForEvent('load');
  await page.getByRole('switch', { name: /registrar cómo uso la app/ }).click();
  await reloaded;
  await expect(page.getByRole('switch', { name: /registrar cómo uso la app/ })).not.toBeChecked();
  const before = mixpanel.requests.length;

  for (const path of ['/vacas', '/tareas', '/leche', '/membresia']) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
  }
  await page.waitForTimeout(8_000); // Mixpanel sends every five seconds.
  expect(mixpanel.requests).toHaveLength(before);
});

test('the app goes on as always with Mixpanel blocked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await standIn(page, { blocked: true });
  await signUp(page);
  await describeRanch(page);
  await registerFirstCow(page);
  expect(errors).toEqual([]);
});
