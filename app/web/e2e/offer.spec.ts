import { expect, test } from '@playwright/test';

import { describeRanch, signUp } from './support/auth';

test('without card payments, a plan on the offer opens WhatsApp with the plan, and the offer is over', async ({
  page,
  context,
}) => {
  // Never the real support number.
  await context.route(/wa\.me|whatsapp\.com/, (route) => route.fulfill({ body: 'stub' }));

  await signUp(page);
  await describeRanch(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Nombre o Número interno').fill('Lola');
  await page.getByLabel('Fecha nacimiento').fill('15/01/2022');
  await page.getByRole('button', { name: 'Registrar' }).click();
  await page.getByRole('button', { name: 'Ir a mi cuenta' }).click();

  const popup = context.waitForEvent('page');
  const answered = page.waitForResponse('**/api/onboarding/offer/seen');
  await page.getByRole('link', { name: 'Anual' }).click();
  const whatsapp = await popup;
  await whatsapp.waitForURL(/wa\.me/);
  expect(new URL(whatsapp.url()).searchParams.get('text')).toMatch(/Plan: Anual\.$/);

  await expect(page).toHaveURL(/:\d+\/$/);
  expect((await answered).status()).toBe(204);
  await page.goto('/oferta');
  await expect(page).toHaveURL(/:\d+\/$/);
});
