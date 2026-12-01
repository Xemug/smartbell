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
