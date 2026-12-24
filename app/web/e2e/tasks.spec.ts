/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { signUp } from './support/auth';

/**
 * The Tareas tab on a new account: the onboarding tasks are listed today, and a manual task can be
 * created, opened, completed and deleted. Needs the stack (scripts/dev.sh).
 */
test('a manual task is created, completed and deleted from Tareas', async ({ page }) => {
  await signUp(page);
  await page.goto('/tareas');

  await expect(page.getByRole('button', { name: 'Contratar mi plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Hoy' })).toHaveAttribute('aria-pressed', 'true');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);

  for (const title of ['Hacer inventario de farmacia', 'Preparar dieta para vacas frescas']) {
    await page.getByRole('button', { name: 'Nueva tarea' }).click();
    await page.getByRole('textbox', { name: /Nombre de la tarea/ }).fill(title);
    await page.getByRole('button', { name: 'Guardar tarea' }).click();
    await expect(page).toHaveURL(/\/tareas$/);
    await expect(page.getByRole('button', { name: title })).toBeVisible();
  }

  await page.getByRole('button', { name: 'Hacer inventario de farmacia' }).click();
  await page.getByRole('button', { name: 'Completada' }).click();
  await expect(page).toHaveURL(/\/tareas$/);
  await expect(page.getByRole('button', { name: 'Hacer inventario de farmacia' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Preparar dieta para vacas frescas' }).click();
  await page.getByRole('button', { name: 'Eliminar' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar' }).click();
  await expect(page).toHaveURL(/\/tareas$/);
  await expect(page.getByRole('button', { name: 'Preparar dieta para vacas frescas' })).toHaveCount(
    0,
  );

  await page.getByRole('button', { name: 'Vencidas' }).click();
  await expect(page.getByText('No tienes tareas vencidas')).toBeVisible();
});
