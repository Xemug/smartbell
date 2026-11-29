import { expect, test } from '@playwright/test';

import { signInAsFixtureOwner } from './support/fixture';

// Cow 00006 of the fixture herd sits inside her pregnancy-check window only until a diagnosis is
// recorded, and seeding again changes nothing, so this needs a freshly seeded herd:
//   docker compose down -v && scripts/dev.sh, then
//   (cd app/api && uv run python -m smartbell.seed.fixture_herd)
//   E2E_FIXTURE=1 AUTH_EMULATOR=127.0.0.1:<dev.sh's auth port> npx playwright test pregnancy
// One project records her diagnosis; the herd has one cow for it.
test.skip(!process.env.E2E_FIXTURE, 'needs a freshly seeded fixture herd (see the top comment)');

test('cow 00006: a positive pregnancy check makes her Gestante', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one cow, one diagnosis');
  await signInAsFixtureOwner(page);
  await page.goto('/vacas?q=00006');
  await page.getByRole('link', { name: /00006/ }).first().click();
  await expect(page.getByText(/Confirma preñez/)).toBeVisible();

  await page.getByRole('button', { name: 'Registrar: Reproducción' }).click();
  await page.getByRole('button', { name: /Preñez/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Registro de preñez' });
  await expect(dialog.getByText(/está dentro de los días estimados/)).toContainText('00006');
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await dialog.getByRole('button', { name: 'Tacto' }).click();
  await expect(dialog.getByTestId('pregnancy-diagnosis')).toHaveText('Concepción exitosa');
  await expect(dialog.getByLabel('Descripción')).toHaveValue(
    'Se diagnosticó por tacto que la concepción fue exitosa',
  );
  await dialog.getByRole('checkbox', { name: 'Dieta' }).click();
  await dialog.getByRole('textbox', { name: 'Nueva dieta' }).fill('Gestación');
  await dialog.getByRole('button', { name: 'Registrar diagnóstico' }).click();

  await expect(page.getByText('Preñez registrada')).toBeVisible();
  await expect(dialog).toBeHidden();
  // The projection moves on: the banner now gives the calving window.
  await expect(page.getByText(/Parto estimado/)).toBeVisible();
  await expect(page.getByText(/Confirma preñez/)).toBeHidden();
});
