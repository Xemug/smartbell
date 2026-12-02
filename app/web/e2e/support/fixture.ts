import { expect, type Page } from '@playwright/test';

import { PASSWORD } from './auth';

/** The fixture herd's owner (smartbell.seed.fixture_herd). */
export const FIXTURE_OWNER = 'dueno@fixture.smartbell.test';

/**
 * Makes sure the Auth emulator knows the fixture owner, verified, then signs in through the real
 * form. The account is created on demand, so this works on a fresh seed. After a dev.sh restart
 * without reseeding, the owner's row still holds the old firebase_uid: clear it first.
 * AUTH_EMULATOR is the host:port dev.sh printed (it moves off 9099 when that is taken).
 */
export async function signInAsFixtureOwner(page: Page): Promise<void> {
  const host = process.env.AUTH_EMULATOR ?? '127.0.0.1:9099';
  const base = `http://${host}/identitytoolkit.googleapis.com/v1`;
  const signUp = await page.request.post(`${base}/accounts:signUp?key=fake`, {
    data: { email: FIXTURE_OWNER, password: PASSWORD, returnSecureToken: true },
  });
  if (signUp.ok()) {
    const { localId } = (await signUp.json()) as { localId: string };
    await page.request.post(`${base}/projects/demo-smartbell/accounts:update`, {
      headers: { Authorization: 'Bearer owner' },
      data: { localId, emailVerified: true },
    });
  }
  await page.goto('/entrar');
  await page.getByLabel('Correo electrónico').fill(FIXTURE_OWNER);
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).not.toHaveURL(/\/entrar$/);
}

/** The headers the API wants from the fixture owner: his token and the fixture ranch. */
export type OwnerHeaders = Record<string, string>;

/**
 * Signs the fixture owner in (signInAsFixtureOwner) and returns his API headers, for specs that
 * also call the API directly. The emulator account exists after the sign-in, so this only asks it
 * for a token, then links it the way the app does on its first load.
 */
export async function logInAsFixtureOwner(page: Page): Promise<OwnerHeaders> {
  await signInAsFixtureOwner(page);
  const host = process.env.AUTH_EMULATOR ?? '127.0.0.1:9099';
  const signIn = await page.request.post(
    `http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`,
    { data: { email: FIXTURE_OWNER, password: PASSWORD, returnSecureToken: true } },
  );
  expect(signIn.ok(), await signIn.text()).toBe(true);
  const { idToken } = (await signIn.json()) as { idToken: string };
  const auth = { Authorization: `Bearer ${idToken}` };
  const session = await page.request.post('/api/auth/session', { headers: auth });
  expect(session.ok(), `POST /api/auth/session: ${await session.text()}`).toBe(true);
  const me = await page.request.get('/api/auth/me', { headers: auth });
  const { ranches } = (await me.json()) as { ranches: { id: string; name: string }[] };
  const ranch = ranches.find((r) => r.name === 'Rancho Fixture');
  if (!ranch) throw new Error('the fixture owner has no Rancho Fixture: seed the fixture herd');
  return { ...auth, 'x-ranch-id': ranch.id };
}
