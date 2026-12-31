/** The two public pages and where they open. */
export const legalPaths = { privacy: '/privacidad', terms: '/terminos' } as const;
export type LegalPageName = keyof typeof legalPaths;
export type LegalDocument = LegalPageName | 'notice';

// Each file is its own chunk, fetched when it is shown.
const files = import.meta.glob<string>('./text/*.*.md', { query: '?raw', import: 'default' });
const fileOf = (name: LegalDocument, language: string) =>
  `./text/${name}.${language === 'en' ? 'en' : 'es-MX'}.md`;

/** The terms' full address, for the card checkout. */
export const termsUrl = new URL(legalPaths.terms, window.location.origin).href;

export async function legalText(name: LegalDocument, language: string): Promise<string> {
  const load = files[fileOf(name, language)];
  if (!load) throw new Error(`no legal text: ${fileOf(name, language)}`);
  return load();
}

/** The legal page at an address. */
export function legalPageAt(pathname: string): LegalPageName | null {
  const path = pathname.replace(/\/+$/, '');
  return (
    (Object.keys(legalPaths) as LegalPageName[]).find((name) => legalPaths[name] === path) ?? null
  );
}
