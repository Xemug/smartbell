import { expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * The fixture herd's owner (`uv run python -m smartbell.seed.fixture_herd`). The Auth emulator
 * forgets its accounts on restart, so the owner is (re)made there with a verified email on each
 * run. If the API then answers 409 `email_in_use`, the users row still holds an older emulator
 * uid: set `users.firebase_uid` to NULL for this email and run again.
 */
export const OWNER_EMAIL = 'dueno@fixture.smartbell.test';
export const OWNER_PASSWORD = 'secreto123';

/** dev.sh prints the emulator's port; E2E_AUTH_EMULATOR_URL overrides the default. */
const EMULATOR = process.env.E2E_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:9099';
const PROJECT = 'demo-smartbell';
const toolkit = `${EMULATOR}/identitytoolkit.googleapis.com/v1`;

interface EmulatorAuth {
  idToken: string;
  localId: string;
}

async function emulatorSignIn(request: APIRequestContext): Promise<EmulatorAuth | null> {
  const response = await request.post(`${toolkit}/accounts:signInWithPassword?key=fake`, {
    data: { email: OWNER_EMAIL, password: OWNER_PASSWORD, returnSecureToken: true },
  });
  return response.ok() ? ((await response.json()) as EmulatorAuth) : null;
}

/** The headers the API wants from the fixture owner: his token and the fixture ranch. */
export type OwnerHeaders = Record<string, string>;

/** The fixture owner's API headers, making the emulator account (verified) if it is missing. */
export async function fixtureOwnerHeaders(request: APIRequestContext): Promise<OwnerHeaders> {
  let auth = await emulatorSignIn(request);
  if (!auth) {
    const made = await request.post(`${toolkit}/accounts:signUp?key=fake`, {
      data: { email: OWNER_EMAIL, password: OWNER_PASSWORD, returnSecureToken: true },
    });
    expect(made.ok(), await made.text()).toBe(true);
    const { localId } = (await made.json()) as EmulatorAuth;
    const verified = await request.post(`${toolkit}/projects/${PROJECT}/accounts:update`, {
      headers: { Authorization: 'Bearer owner' },
      data: { localId, emailVerified: true },
    });
    expect(verified.ok(), await verified.text()).toBe(true);
    auth = await emulatorSignIn(request);
  }
  if (!auth) throw new Error('the fixture owner could not sign in on the emulator');
  const token = auth.idToken;
  // Links the emulator account to the seeded owner (the app does this on its first load).
  const session = await request.post('/api/auth/session', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(session.ok(), `POST /api/auth/session: ${await session.text()}`).toBe(true);
  const me = await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  const { ranches } = (await me.json()) as { ranches: { id: string; name: string }[] };
  const ranch = ranches.find((r) => r.name === 'Rancho Fixture');
  if (!ranch) throw new Error('the fixture owner has no Rancho Fixture: seed the fixture herd');
  return { Authorization: `Bearer ${token}`, 'x-ranch-id': ranch.id };
}

/** Signs the fixture owner in through the real form. */
export async function logInAsFixtureOwner(page: Page): Promise<OwnerHeaders> {
  const headers = await fixtureOwnerHeaders(page.request);
  await page.goto('/entrar');
  await page.getByLabel('Correo electrónico').fill(OWNER_EMAIL);
  await page.getByLabel('Contraseña', { exact: true }).fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).not.toHaveURL(/\/entrar$/);
  return headers;
}
