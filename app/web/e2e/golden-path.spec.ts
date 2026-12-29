import { expect, test, type Page } from '@playwright/test';

import { describeRanch, signUp } from './support/auth';

/**
 * The v1 golden path (docs/roadmap/golden-path-e2e.md): one new account takes one cow through a
 * whole cycle, sign-up → first cow → home → heat → pregnancy → calving, at a phone and a web width.
 *
 * Time is fixed, not real: the browser's clock (Playwright's page.clock) and the API's
 * (`X-Test-Today`, honoured only when the API runs with TEST_CLOCK_ENABLED=1, which ENV=prod
 * refuses) move together, day by day, so the windows and dates asserted below never drift.
 *
 * Needs the stack started with the test clock on: `TEST_CLOCK_ENABLED=1 scripts/dev.sh`.
 * CI runs it in the `e2e` job.
 */

test.use({
  timezoneId: 'America/Mexico_City',
  actionTimeout: 15_000,
  // The two widths v1 ships at: a small phone and a laptop.
  viewport: async ({ isMobile }, provide) =>
    provide(isMobile ? { width: 360, height: 780 } : { width: 1280, height: 800 }),
});

/** The ranch's date, as both the browser and the API see it. */
let today = '';

async function setToday(page: Page, iso: string) {
  today = iso;
  // Midday in Mexico, so the browser's date is the ranch's date whatever the machine's zone. The
  // clock keeps ticking from there (setSystemTime, not setFixedTime), so nothing in the page that
  // waits for time to pass can stall.
  await page.clock.setSystemTime(new Date(`${iso}T12:00:00-06:00`));
}

async function startClock(page: Page, iso: string) {
  await page.route('**/api/**', (route) =>
    route.continue({ headers: { ...route.request().headers(), 'x-test-today': today } }),
  );
  await setToday(page, iso);
}

async function openProfile(page: Page, controlId: string) {
  await page.goto(`/vacas?q=${controlId}`);
  await page.getByRole('link', { name: controlId, exact: true }).click();
  await expect(page.getByTestId('profile-banners')).toBeVisible();
}

async function launch(page: Page, event: string) {
  await page.getByRole('button', { name: 'Registrar: Reproducción' }).click();
  await page.getByRole('button', { name: event, exact: true }).click();
}

test('a new account takes its first cow from sign-up through heat, pregnancy, calving and milk', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const cow = `GP-${info.project.name}`;
  const banners = page.getByTestId('profile-banners');

  // 1 March 2027: sign up, answer for the ranch, register her (calved New Year's Day).
  await startClock(page, '2027-03-01');
  await signUp(page);
  await describeRanch(page);
  await expect(page.getByRole('heading', { name: 'Registra tu primera vaca' })).toBeVisible();
  // The SINIIGA question comes first; left unticked, it saves "no" and goes on to the form.
  await expect(
    page.getByRole('checkbox', { name: 'Tengo los números SINIIGA de mis vacas' }),
  ).not.toBeChecked();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Nombre o Número interno').fill(cow);
  await page.getByLabel('Fecha nacimiento').fill('15/01/2023');
  await page.getByRole('button', { name: 'Tengo más datos de mi animal' }).click();
  await page.getByLabel('Último parto').fill('01/01/2027');
  await page.getByLabel('Ciclo de lactancia').fill('1');
  await page.getByRole('button', { name: 'Registrar' }).click();

  // Felicidades with how far the herd is, then the one-time offer; skipping it ends at the home for good.
  const congrats = page.getByRole('dialog', { name: '¡Felicidades!' });
  await expect(congrats).toContainText('acabas de agregar tu primera vaca');
  await expect(congrats).toContainText('Llevas 1 de 80 vacas');
  await congrats.getByRole('button', { name: 'Ir a mi cuenta' }).click();
  await expect(page).toHaveURL(/\/oferta$/);
  await expect(page.getByRole('link', { name: '$99 mx Mensual' })).toBeVisible();
  const answered = page.waitForResponse('**/api/onboarding/offer/seen');
  await page.getByRole('button', { name: 'Omitir e ir a mi cuenta' }).click();
  await expect(page).toHaveURL(/:\d+\/$/);
  expect((await answered).status()).toBe(204);
  for (const path of ['/oferta', '/tu-rancho', '/primera-vaca']) {
    await page.goto(path);
    await expect(page).toHaveURL(/:\d+\/$/);
  }

  // Tareas lists today's onboarding tasks, her first event among them.
  await page.goto('/tareas');
  await expect(
    page.getByRole('button', { name: `Registrar primer evento de mi primer vaca - ${cow}` }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Contratar mi plan' })).toBeVisible();
  // The declared herd turns on the progress banner.
  await expect(page.getByRole('progressbar', { name: /de 80 declaradas/ })).toBeVisible();

  // Her first heat is due three cycles after calving, 2 to 8 March: not open yet.
  await openProfile(page, cow);
  await expect(banners).toContainText('Próximo celo entre los días 2 al 8 de marzo de 2027');
  await page.getByRole('button', { name: 'Registrar: Reproducción' }).click();
  await expect(page.getByRole('button', { name: 'Celo', exact: true })).toBeDisabled();
  await expect(page.getByText('Disponible a partir del 2 mar')).toBeVisible();

  // 5 March: in heat, clean, inseminated with a bull added on the spot. Her automatic heat task
  // keeps the day her window opened (2 March), so Tareas' Vencidas lists it; tapping it there
  // opens the heat form.
  await setToday(page, '2027-03-05');
  await page.goto('/tareas');
  await page.getByRole('button', { name: 'Vencidas' }).click();
  const heatTask = page.getByRole('button', { name: new RegExp(`Observar el celo .*${cow}`) });
  await heatTask.click();
  const heat = page.getByRole('dialog', { name: 'Registro de celo' });
  await heat.getByRole('button', { name: 'Confirmar' }).click();
  await heat.getByRole('button', { name: 'Sí' }).click(); // clean
  await heat.getByRole('button', { name: 'Sí' }).click(); // inseminated
  await expect(heat.getByTestId('heat-diagnosis')).toHaveText(
    'Se inseminó a la vaca correctamente',
  );
  await expect(heat.getByLabel('Fecha diagnóstico')).toHaveValue('05/03/2027');
  await heat.getByRole('button', { name: 'Agregar toro' }).click();
  await heat.getByLabel('Nombre').fill(`Toro ${cow}`);
  await heat.getByLabel('ID control interno').fill(`T-${cow}`);
  await heat.getByLabel('Fecha de nacimiento').fill('10/02/2022');
  await heat.getByRole('button', { name: 'Registrar toro' }).click();
  await heat.getByRole('radio', { name: 'Inseminación artificial' }).check();
  await heat.getByRole('button', { name: 'Registrar diagnóstico' }).click();
  await expect(page.getByText('Celo registrado')).toBeVisible();
  await expect(heat).toBeHidden();
  // Recording it closes the task: it leaves the list.
  await expect(heatTask).toHaveCount(0);
  // Served on 5 March: the check is due 35 to 45 days later.
  await openProfile(page, cow);
  await expect(banners).toContainText('Confirma preñez');

  // 12 April: the check finds her pregnant.
  await setToday(page, '2027-04-12');
  await openProfile(page, cow);
  await launch(page, 'Preñez');
  const check = page.getByRole('dialog', { name: 'Registro de preñez' });
  await check.getByRole('button', { name: 'Confirmar' }).click();
  await check.getByRole('button', { name: 'Tacto' }).click();
  await expect(check.getByTestId('pregnancy-diagnosis')).toHaveText('Concepción exitosa');
  await check.getByRole('button', { name: 'Registrar diagnóstico' }).click();
  await expect(page.getByText('Preñez registrada')).toBeVisible();
  await expect(check).toBeHidden();
  // 5 March + 283 days of gestation = 13 December, give or take three days.
  await expect(banners).toContainText(
    'Parto estimado entre los días 10 al 16 de diciembre de 2027',
  );

  // 13 December: she calves on time.
  await setToday(page, '2027-12-13');
  await openProfile(page, cow);
  await launch(page, 'Parto');
  const calving = page.getByRole('dialog', { name: 'Registro de parto' });
  await calving.getByRole('button', { name: 'Sí' }).click();
  await calving.getByRole('radio', { name: 'Sí', exact: true }).check(); // on time: ESPERADO
  await calving.getByRole('button', { name: 'Continuar' }).click();
  await expect(calving.getByLabel('Diagnóstico a registrar')).toHaveValue('Parto exitoso esperado');
  await expect(calving.getByLabel('Fecha de parto')).toHaveValue('13/12/2027');
  await calving.getByRole('button', { name: 'Continuar' }).click();

  // Her calf is registered from the same wizard: born today, of her and the service bull.
  const calf = `${cow}-C`;
  await expect(calving.getByLabel('Fecha nacimiento')).toHaveValue('13/12/2027');
  await expect(calving.getByRole('button', { name: `Padre: T-${cow}` })).toBeVisible();
  await expect(calving.getByRole('button', { name: `Madre: ${cow}` })).toBeVisible();
  await calving.getByLabel('Nombre o Número interno').fill(calf);
  await calving.getByRole('button', { name: 'Registrar vaquilla' }).click();
  // Saving the calf saves the calving too ("Guardar parto" is only there to retry a failed save).
  await expect(page.getByText('Parto registrado')).toBeVisible();
  await expect(calving).toBeHidden();
  // She starts a new lactation (DEL 0 today) and her calf joins the herd as a vaquilla.
  await expect(banners).not.toContainText('Parto estimado');
  await page.goto('/vacas');
  await expect(
    page.getByRole('row', { name: new RegExp(`${cow} .*Recién parida 0 `) }),
  ).toBeVisible();
  // "Vaquillas · 001" on the web, "Vaquillas 1" on a phone.
  const heifers = page.getByRole('tab', { name: /^Vaquillas\D+0*1$/ });
  await heifers.click();
  await expect(page.getByRole('link', { name: calf, exact: true })).toBeVisible();

  // 14 December: her first day in milk. The herd's litres go in from the milk count, which
  // opens the milk section, in three totals (milk-screens).
  await setToday(page, '2027-12-14');
  await page.goto('/');
  // Inicio's dashboard counts her, no longer pregnant, and her calf.
  const board = page.getByRole('region', { name: 'General', exact: true });
  await expect(board.getByRole('button', { name: 'Vacas: 001' })).toBeVisible();
  await expect(board.getByRole('button', { name: 'Vaquillas: 001' })).toBeVisible();
  await expect(board.getByRole('button', { name: /Seguimiento preñez/ })).toContainText('000');
  await page.getByRole('button', { name: /Producción de leche/ }).click();
  await expect(page).toHaveURL(/\/leche$/);
  await page.getByRole('textbox', { name: 'Tanque' }).fill('380');
  await page.getByRole('textbox', { name: 'Vaquillas' }).fill('20');
  await page.getByRole('button', { name: 'Registrar mi producción de hoy' }).click();
  await expect(page.getByText('Producción del hato registrada: 400 lts')).toBeVisible();
  // Her own litres, from her profile's Producción tab: they join her logs and her curve.
  await openProfile(page, cow);
  await page.goto(`${new URL(page.url()).pathname}/registros?tab=produccion`);
  await page.getByRole('textbox', { name: 'Litros' }).fill('24');
  await page.getByRole('button', { name: 'Registrar producción de la vaca' }).click();
  await expect(page.getByText('Producción del 14/12/2027 registrada')).toBeVisible();
  const logs = page.getByRole('table', { name: 'Registros de producción de la vaca' });
  await expect(logs.getByRole('row', { name: /14\/12\/2027 .*Tanque .*24/ })).toBeVisible();
});

// The rest of the v1 path, waiting on the cards that build it (docs/roadmap/golden-path-e2e.md).
// Each one joins the walk above, at its day, when its card ships.
test.describe('the rest of the golden path', () => {
  test.fixme('the same walk runs in the store builds (mobile-store-release)', () => {});
});
