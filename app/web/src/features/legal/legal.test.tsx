/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../App';
import i18n, { setLanguage } from '../../i18n';
import { LegalPage } from './LegalPage';
import { LegalNotice } from './LegalText';

// The app itself, which needs Firebase, is not what these look at.
vi.mock('../auth/AuthProvider', () => ({ AuthProvider: () => <p>the app</p> }));
vi.mock('./documents', async (actual) => ({
  ...(await actual<typeof import('./documents')>()),
  legalText: async (name: string, language: string) =>
    `# ${name} ${language}\n\nEscribe a **ana@example.com**.\n\n## 1. Datos\n- Uno\n- Dos: [los términos](/terminos)\n\nVer https://example.com/aviso.`,
}));

/** What must never be published: a note or an empty placeholder in brackets, or a draft's words. */
const unfinished = (text: string) =>
  /[[\]]/.test(text.replace(/\[[^\]]+\]\([^)]+\)/g, '')) ||
  /\b(abogado|lawyer|borrador|draft)\b/i.test(text);

afterEach(() => setLanguage('es-MX'));

describe('the legal texts in the repository', () => {
  const folder = 'src/features/legal/text';
  const files = readdirSync(folder).filter((file) => file !== 'README.md');

  it('are all six, and hold no note or placeholder', () => {
    expect(files).toHaveLength(6);
    for (const file of files) {
      expect(file).toMatch(/^(privacy|terms|notice)\.(es-MX|en)\.md$/);
      expect(unfinished(readFileSync(`${folder}/${file}`, 'utf8')), file).toBe(false);
    }
  });

  it('the check knows a note from a link', () => {
    expect(unfinished('Última actualización: [fecha de publicación]')).toBe(true);
    expect(unfinished('Lawyer: confirm')).toBe(true);
    expect(unfinished('Lee [los términos](/terminos).')).toBe(false);
  });
});

describe('the sign-up notice', () => {
  it('opens and closes in place, with nothing to download, and links in a new tab', async () => {
    render(<LegalNotice />);
    const notice = screen.getByText('Juan Bordes Ontiveros');
    const toggle = screen.getByText('Ver aviso de privacidad simplificado');
    expect(notice).not.toBeVisible();
    await userEvent.click(toggle);
    expect(notice).toBeVisible();
    expect(screen.getByRole('link', { name: 'Aviso de Privacidad' })).toHaveAttribute(
      'target',
      '_blank',
    );
    await userEvent.click(toggle);
    expect(notice).not.toBeVisible();
  });
});

describe('a legal page', () => {
  it('shows the text with its headings, lists and links', async () => {
    render(<LegalPage name="privacy" />);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('privacy es-MX');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('1. Datos');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('ana@example.com')).toBe('mailto:ana@example.com');
    expect(href('los términos')).toBe('/terminos');
    expect(href('https://example.com/aviso')).toBe('https://example.com/aviso');
    expect(document.title).toBe('Aviso de Privacidad · Smartbell');
  });

  it('changes language', async () => {
    render(<LegalPage name="terms" />);
    await userEvent.click(await screen.findByRole('button', { name: 'English' }));
    expect(await screen.findByText('terms en')).toBeInTheDocument();
    expect(i18n.language).toBe('en');
  });
});

describe('the app at /privacidad', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/privacidad');
  });
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('is only the page, so a second tab can show it', async () => {
    render(<App />);
    expect(await screen.findByText('privacy es-MX')).toBeInTheDocument();
  });

  it('leaves every other address to the app', async () => {
    window.history.replaceState(null, '', '/registro');
    render(<App />);
    expect(await screen.findByText('the app')).toBeInTheDocument();
  });
});
