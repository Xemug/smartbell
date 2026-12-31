import createClient from 'openapi-fetch';

import { NoToken, REQUEST_TIMEOUT } from '../offline/errors';
import type { paths } from './schema';

// Same-origin by default: the Vite dev server proxies /api to the FastAPI app.
const baseUrl = import.meta.env.VITE_API_BASE_URL ?? window.location.origin;

export const api = createClient<paths>({
  baseUrl,
  // Resolve fetch per call so tests can stub it. A read is given up in time: with one bar of signal
  // it can hang for minutes, and what the device keeps would wait behind it.
  fetch: (request) =>
    request.method === 'GET'
      ? globalThis.fetch(request, { signal: AbortSignal.timeout(REQUEST_TIMEOUT) })
      : globalThis.fetch(request),
});

let getToken: (() => Promise<string | null>) | null = null;
let activeRanchId: string | null = null;

/** The AuthProvider registers where the current ID token comes from. */
export function setTokenGetter(getter: (() => Promise<string | null>) | null) {
  getToken = getter;
}

/** The ActiveRanchProvider sets the ranch every ranch-scoped call acts on. */
export function setActiveRanchId(id: string | null) {
  activeRanchId = id;
}

/** The ranch calls act on now. A queued write keeps the one it was made in (see src/offline). */
export function getActiveRanchId(): string | null {
  return activeRanchId;
}

// Every call carries the active ranch, and the API's guard checks the user belongs to it.
api.use({
  onRequest({ request }) {
    if (activeRanchId && !request.headers.has('X-Ranch-Id')) {
      request.headers.set('X-Ranch-Id', activeRanchId);
    }
    return request;
  },
});

// Every call carries the signed-in user's Firebase ID token, refreshed by the SDK as it expires.
api.use({
  async onRequest({ request }) {
    if (request.headers.has('Authorization') || !getToken) return request;
    let token: string | null;
    try {
      token = await getToken();
    } catch (error) {
      throw new NoToken(error);
    }
    if (token) request.headers.set('Authorization', `Bearer ${token}`);
    return request;
  },
});

let onTermsRequired: (() => void) | null = null;

/** The TermsGate hears when the API closes the ranch until the terms are accepted. */
export function setTermsRequiredListener(listener: (() => void) | null) {
  onTermsRequired = listener;
}

api.use({
  async onResponse({ response }) {
    if (response.status !== 403 || !onTermsRequired) return;
    const body = (await response
      .clone()
      .json()
      .catch(() => null)) as { detail?: unknown } | null;
    if (body?.detail === 'terms_required') onTermsRequired?.();
  },
});

/** Our own media paths are relative to the API; Google or Apple pictures are already absolute. */
export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  // Joined as strings, as openapi-fetch does, so a blank or prefixed base still works.
  return path.startsWith('/') ? `${baseUrl.replace(/\/+$/, '')}${path}` : path;
}
