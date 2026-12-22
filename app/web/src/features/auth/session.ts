import { api } from '../../api/client';
import type { components } from '../../api/schema';

export type Account = components['schemas']['AccountOut'];
export type SessionProfile = components['schemas']['SessionRequest'];

export type SessionResult =
  { ok: true; account: Account; created: boolean } | { ok: false; code: string };

/** The signed-in account, re-read after an edit. Throws when the API can't answer. */
export async function fetchAccount(): Promise<Account> {
  const { data } = await api.GET('/api/auth/me');
  if (!data) throw new Error('account failed');
  return data;
}

/** Ties the Firebase user to our account, creating it and "Mi rancho" the first time. */
export async function openSession(
  token: string,
  profile?: SessionProfile,
  signal?: AbortSignal,
): Promise<SessionResult> {
  try {
    const { data, error, response } = await api.POST('/api/auth/session', {
      headers: { Authorization: `Bearer ${token}` },
      body: profile ?? {},
      signal,
    });
    if (data) {
      const { created, ...account } = data;
      return { ok: true, account, created };
    }
    const detail = (error as { detail?: unknown } | undefined)?.detail;
    return {
      ok: false,
      code:
        typeof detail === 'string' && response.status < 500 ? detail : `http_${response.status}`,
    };
  } catch {
    return { ok: false, code: 'network' };
  }
}
