import { expect, test, type Page } from '@playwright/test';

import { signInAsFixtureOwner } from './support/fixture';

// Cow 00006 of the fixture herd sits inside her pregnancy-check window only until a diagnosis is
// recorded, and seeding again changes nothing, so each run needs a freshly seeded herd:
//   docker compose down -v && scripts/dev.sh, then
//   (cd app/api && uv run python -m smartbell.seed.fixture_herd)
//   E2E_FIXTURE=1 AUTH_EMULATOR=127.0.0.1:<dev.sh's auth port> npx playwright test pregnancy \
//     --project desktop   (positive)   or   --project mobile   (negative)
// The herd has one cow for it, so run one project per seed.
test.skip(!process.env.E2E_FIXTURE, 'needs a freshly seeded fixture herd (see the top comment)');

async function openPregnancyCheck(page: Page) {
  await signInAsFixtureOwner(page);
  await page.goto('/vacas?q=00006');
  await page.getByRole('link', { name: /00006/ }).first().click();
  await expect(page.getByText(/Confirma preñez/)).toBeVisible();
  await page.getByRole('button', { name: 'Registrar: Reproducción' }).click();
  await page.getByRole('button', { name: /Preñez/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Registro de preñez' });
  await expect(dialog.getByText(/está dentro de los días estimados/)).toContainText('00006');
  return dialog;
}

test('cow 00006: a positive check makes her Gestante (web)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one cow per seed: the web records the positive');
  const dialog = await openPregnancyCheck(page);
  await dialog.getByRole('button', { name: 'Confirmar' }).click();
  await dialog.getByRole('button', { name: 'Tacto' }).click();
  await expect(dialog.getByTestId('pregnancy-diagnosis')).toHaveText('Concepción exitosa');
  await expect(dialog.getByLabel('Descripción')).toHaveValue(
    'Se diagnosticó por tacto que la concepción fue exitosa',
  );
  await dialog.getByRole('checkbox', { name: 'Dieta' }).click();
  await dialog.getByLabel(/Descripción nueva dieta/).fill('Gestación');
  await dialog.getByLabel('Tipo de dieta').fill('Materia Seca');
  await dialog.getByRole('button', { name: 'Registrar diagnóstico' }).click();

  await expect(page.getByText('Preñez registrada')).toBeVisible();
  await expect(dialog).toBeHidden();
  // The projection moves on: the banner now gives the calving window.
  await expect(page.getByText(/Parto estimado entre/)).toBeVisible();
  await expect(page.getByText(/Confirma preñez/)).toBeHidden();
});

test('cow 00006: a negative check needs a description, then gives her next heat (phone)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'mobile', 'one cow per seed: the phone records the negative');
  const dialog = await openPregnancyCheck(page);
  await dialog.getByRole('button', { name: 'No está preñada' }).click();
  await dialog.getByRole('button', { name: 'Ultrasonido' }).click();
  await expect(dialog.getByTestId('pregnancy-diagnosis')).toHaveText('Concepción no exitosa');
  // No diet or potrero changes for a negative result.
  await expect(dialog.getByRole('checkbox', { name: 'Dieta' })).toHaveCount(0);

  const description = dialog.getByLabel(/Descripción/);
  await expect(description).toHaveValue(
    'Se diagnosticó por ultrasonido que no se logró la concepción',
  );
  await description.fill('');
  const submit = dialog.getByRole('button', { name: 'Registrar diagnóstico' });
  await expect(submit).toBeDisabled();
  await expect(dialog.getByText('Describe cómo se diagnosticó que no quedó preñada')).toBeVisible();
  // Full screen on a phone, with nothing pushed off its sides.
  const box = await dialog.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box?.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );

  await description.fill('Sin embrión visible por ultrasonido');
  await submit.click();
  await expect(page.getByText('Preñez registrada')).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Próximo celo entre/)).toBeVisible();
  await expect(page.getByText(/Confirma preñez/)).toBeHidden();
});
