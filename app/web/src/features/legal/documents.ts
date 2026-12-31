import officialTerms from './text/terms.es-MX.md?raw';

/** The two public pages and where they open. */
export const legalPaths = { privacy: '/privacidad', terms: '/terminos' } as const;
export type LegalPageName = keyof typeof legalPaths;

// The two long texts are fetched when shown. The notice comes with the app: nobody may sign up
// without it because a download failed.
const pages = import.meta.glob<string>('./text/{privacy,terms}.*.md', {
  query: '?raw',
  import: 'default',
});
const notices = import.meta.glob<string>('./text/notice.*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const fileOf = (name: LegalPageName | 'notice', language: string) =>
  `./text/${name}.${language === 'en' ? 'en' : 'es-MX'}.md`;

/** The date on the official terms, saved with each acceptance: which text they accepted. */
export const termsVersion =
  /Última actualización: \*\*(.+?)\*\*/.exec(officialTerms)?.[1] ?? 'unknown';

/** The terms' full address, for the card checkout. */
export const termsUrl = new URL(legalPaths.terms, window.location.origin).href;

/** The short privacy notice for sign-up. */
export const noticeText = (language: string) => notices[fileOf('notice', language)] ?? '';

export async function legalText(name: LegalPageName, language: string): Promise<string> {
  const load = pages[fileOf(name, language)];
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
