// The ranch an email link names (`/vacas/<id>?rancho=<ranch id>`, the daily digest). A link
// opened while signed out is kept for the session, so the sign-in in between doesn't lose it.
const KEY = 'smartbell.linkedRanch';

export function rememberLinkedRanch(search: string) {
  const id = new URLSearchParams(search).get('rancho');
  if (!id) return;
  try {
    sessionStorage.setItem(KEY, id);
  } catch {
    // Storage refused (private mode): the link then opens the stored ranch.
  }
}

/** The linked ranch, from the address or one remembered before sign-in, read once. */
export function takeLinkedRanch(): string | null {
  let remembered: string | null = null;
  try {
    remembered = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    // As above.
  }
  if (typeof window === 'undefined') return remembered;
  return new URLSearchParams(window.location.search).get('rancho') ?? remembered;
}
