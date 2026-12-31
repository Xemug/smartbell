import type { Language } from '../../i18n';

/** The two public pages and where they open. */
export const legalPaths = { privacy: '/privacidad', terms: '/terminos' } as const;
export type LegalPageName = keyof typeof legalPaths;
export type LegalDocument = LegalPageName | 'notice';

const languages: Language[] = ['es-MX', 'en'];
const documents: LegalDocument[] = ['privacy', 'terms', 'notice'];

// Each file is its own chunk, fetched when it is shown.
const files = import.meta.glob<string>('./text/*.*.md', { query: '?raw', import: 'default' });
const fileOf = (name: LegalDocument, language: string) =>
  `./text/${name}.${language === 'en' ? 'en' : 'es-MX'}.md`;

/** Whether the approved text is all here (text/README.md). Until then nothing links to the pages. */
export const legalReady = documents.every((name) =>
  languages.every((language) => fileOf(name, language) in files),
);

/** The terms' full address, for the card checkout. Undefined until there are any. */
export const termsUrl = legalReady
  ? new URL(legalPaths.terms, window.location.origin).href
  : undefined;

export async function legalText(name: LegalDocument, language: string): Promise<string> {
  const load = files[fileOf(name, language)];
  if (!load) throw new Error(`no legal text: ${fileOf(name, language)}`);
  return load();
}

/** The legal page at an address, if there is one to show. */
export function legalPageAt(pathname: string): LegalPageName | null {
  if (!legalReady) return null;
  const path = pathname.replace(/\/+$/, '');
  return (
    (Object.keys(legalPaths) as LegalPageName[]).find((name) => legalPaths[name] === path) ?? null
  );
}
