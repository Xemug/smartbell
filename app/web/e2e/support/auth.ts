import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'secreto123';

/** A fresh address per call, so specs never share an account on the emulator. */
export function freshEmail(): string {
  return `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/** Signs up through the real form, against the Auth emulator, and waits for the questions about the ranch. */
export async function signUp(page: Page, email = freshEmail()): Promise<string> {
  await page.goto('/registro');
  await page.getByLabel('Nombre').fill('Ana Pérez');
  await page.getByRole('textbox', { name: 'Teléfono' }).fill('3334567890');
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirmar contraseña').fill(PASSWORD);
  await page.getByRole('button', { name: /^(Crear Cuenta|Registrarme)$/ }).click();
  await expect(page).toHaveURL(/\/tu-rancho$/);
  await page.getByRole('checkbox', { name: /^Acepto los Términos/ }).click();
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByLabel('Nombre de tu rancho')).toBeVisible();
  return email;
}

/** The questions about the ranch, 18 litres a cow, and on to the first cow. */
export async function describeRanch(page: Page): Promise<void> {
  await page.getByLabel('Nombre de tu rancho').fill('La Esperanza');
  await page.getByLabel('Vacas en producción').fill('80');
  await page.getByLabel('Litros de leche al día').fill('1440');
  await page.getByLabel('Precio al que vendes el litro').fill('10.50');
  await page.getByRole('button', { name: 'Ver mi rancho' }).click();
  await expect(page.getByRole('heading', { name: 'Así se ve tu rancho hoy' })).toBeVisible();
  await expect(page.getByText('$126,000')).toBeVisible();
  await page.getByRole('button', { name: 'Registrar mi primera vaca' }).click();
  await expect(page).toHaveURL(/\/primera-vaca$/);
}
