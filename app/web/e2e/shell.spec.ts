/// <reference lib="dom" />
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { signUp } from './support/auth';

// Needs the whole stack (`scripts/dev.sh`): each test signs up a fresh account on the emulator.
test.beforeEach(async ({ page }) => {
  await signUp(page);
});
const nav = (page: Page) => page.getByRole('navigation', { name: 'Navegación principal' });

const TABS = ['Inicio', 'Tareas', 'Vacas', 'Grupos', 'Reportes'];

/** The board's unbuilt views ask on WhatsApp. */
async function openFakeDoor(page: Page) {
  await page.getByRole('button', { name: 'Expandido' }).click();
  const dialog = page.getByRole('dialog', { name: 'Funcionalidad en construcción' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function expectBuiltTabs(page: Page) {
  await nav(page).getByRole('link', { name: 'Vacas' }).click();
  await expect(page).toHaveURL(/\/vacas$/);
  await expect(page.getByRole('heading', { name: 'Vacas' })).toBeVisible();
  await nav(page).getByRole('link', { name: 'Grupos' }).click();
  await expect(page).toHaveURL(/\/grupos$/);
  // Reportes has the milk KPI above the herd's report; the KPI opens the milk section.
  await nav(page).getByRole('link', { name: 'Reportes' }).click();
  await expect(page).toHaveURL(/\/reportes$/);
  await page.getByRole('button', { name: /Producción de leche/ }).click();
  await expect(page).toHaveURL(/\/leche$/);
  await expect(nav(page).getByRole('link', { name: 'Reportes' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await nav(page).getByRole('link', { name: 'Tareas' }).click();
  await expect(page).toHaveURL(/\/tareas$/);
  await nav(page).getByRole('link', { name: 'Inicio' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('region', { name: 'General', exact: true })).toBeVisible();
}

test.describe('at 360px', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('the bottom bar has the five tabs and each one works', async ({ page }) => {
    await page.goto('/');
    await expect(nav(page).locator('a, button')).toHaveText(TABS);
    await expectBuiltTabs(page);
    const dialog = await openFakeDoor(page);
    const href = await dialog
      .getByRole('link', { name: 'Contactar en WhatsApp' })
      .getAttribute('href');
    expect(new URL(href ?? '').searchParams.get('text')).toBe(
      'Me interesa la funcionalidad Reporte Expandido, quisiera conocer más acerca de la misma',
    );
  });

  test('Soporte in the avatar menu opens WhatsApp with the message', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Menú de cuenta/ }).click();
    const href = await page.getByRole('menuitem', { name: 'Soporte' }).getAttribute('href');
    expect(href).toBe(
      'https://wa.me/523334056398?text=Necesito%20que%20me%20ayuden%20a%20usar%20Smartbell.',
    );
  });

  test('has no horizontal scroll and no axe violations', async ({ page }) => {
    await page.goto('/vacas');
    await expect(page.getByRole('heading', { name: 'Vacas' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
});

test.describe('at 1280px', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the web nav has the same five tabs and each one works', async ({ page }) => {
    await page.goto('/');
    await expect(nav(page).locator('a, button')).toHaveText(TABS);
    await expectBuiltTabs(page);
  });

  test('has no axe violations on the page', async ({ page }) => {
    await page.goto('/vacas');
    await expect(page.getByRole('heading', { name: 'Vacas' })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });

  test('has no axe violations with the fake door open', async ({ page }) => {
    await page.goto('/');
    await openFakeDoor(page);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
});
