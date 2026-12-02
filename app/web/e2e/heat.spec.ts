import { expect, test, type APIRequestContext } from '@playwright/test';

import { logInAsFixtureOwner, type OwnerHeaders } from './support/fixture';

/**
 * ID04 on the fixture herd: cow 00004 sits inside her heat window, goes through the heat flow to
 * ⑦ (clean, inseminated by IA with the ranch's bull) and comes out SERVIDA with the
 * pregnancy-check banner.
 *
 * Needs the stack (scripts/dev.sh) and a database freshly seeded with the fixture herd:
 *   uv run python -m smartbell.seed.fixture_herd
 * The API never deletes a repro event, so 00004 cannot be put back: the spec walks her once per
 * seeded database, in the desktop project, and skips (saying so) once she is past her heat.
 */
const MARK = 'e2e heat-flow';
/** The profile's heat banner, before and after pregnancy-check's "Próximo celo" wording. */
const HEAT_BANNER = /Celo estimado|Próximo celo/;

interface Listed {
  items: { id: string; control_id: string; repro_state: string | null }[];
}

async function fixtureCow(request: APIRequestContext, headers: OwnerHeaders) {
  const response = await request.get('/api/animals', {
    headers,
    params: { q: '00004', kind: 'VACA' },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const cow = ((await response.json()) as Listed).items.find((a) => a.control_id === '00004');
  if (!cow) throw new Error('no fixture cow 00004: seed the fixture herd first');
  return cow;
}

test.skip(({ isMobile }) => isMobile, 'one fixture cow: the desktop project walks her');

test('fixture cow 00004 goes through a full heat cycle to SERVIDA', async ({ page }) => {
  test.setTimeout(60_000);
  const headers = await logInAsFixtureOwner(page);
  const cow = await fixtureCow(page.request, headers);
  test.skip(
    cow.repro_state === 'SERVIDA',
    '00004 already went through the cycle in this database: reseed a fresh one to run it again',
  );

  await page.goto(`/vacas/${cow.id}`);
  const banners = page.getByTestId('profile-banners');
  await expect(banners).toContainText(HEAT_BANNER);

  await page.getByRole('button', { name: 'Registrar: Reproducción' }).click();
  await page.getByRole('button', { name: 'Celo', exact: true }).click();
  const wizard = page.getByRole('dialog', { name: 'Registro de celo' });
  await expect(wizard.getByText('¿Quieres confirmar celo?')).toBeVisible();
  await expect(wizard.getByText(/Próximo celo/)).toBeVisible();

  await wizard.getByRole('button', { name: 'Confirmar' }).click();
  await wizard.getByRole('button', { name: 'Sí' }).click(); // clean
  await wizard.getByRole('button', { name: 'Sí' }).click(); // inseminated
  await expect(wizard.getByTestId('heat-diagnosis')).toHaveText(
    'Se inseminó a la vaca correctamente',
  );
  await wizard.getByLabel('Descripción').fill(MARK);
  await wizard.getByRole('combobox', { name: /Toro utilizado/ }).click();
  await page.getByRole('option').first().click();
  await wizard.getByRole('radio', { name: 'Inseminación artificial' }).check();
  await wizard.getByRole('button', { name: 'Registrar diagnóstico' }).click();

  await expect(page.getByText('Celo registrado')).toBeVisible();
  await expect(wizard).toBeHidden();
  // ⑦ makes her SERVIDA: the next thing to confirm is the pregnancy.
  await expect(banners).toContainText('Confirma preñez');
  await expect(banners).not.toContainText(HEAT_BANNER);
});
