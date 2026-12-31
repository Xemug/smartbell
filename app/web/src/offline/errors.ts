/**
 * How a queued write's send failed. Only a `WriteRetryable` is sent again; anything else ends the
 * write, and a write the user already left becomes an item on the refused list.
 */

/** No answer, or one that says "try later": a network error, 401, 408, 429 or a 5xx. */
export class WriteRetryable extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? 'network_error' : `http_${status}`);
    this.name = 'WriteRetryable';
  }
}

/** The server judged the write and said no (any other 4xx). Final: sending it again can't help. */
export class WriteRefused extends Error {
  constructor(
    readonly status: number,
    /** What the API names the refusal: `animal_removed`, `before_birth`, `deleted`, … */
    readonly code: string,
    /** The API's own sentence for a field error, when it sent one (Spanish). */
    readonly detail: string | null = null,
  ) {
    super(code);
    this.name = 'WriteRefused';
  }
}

/** Taken off the queue by a sign-out, or made by someone else than who is signed in now: never sent. */
export class WriteDropped extends Error {
  constructor() {
    super('write_dropped');
    this.name = 'WriteDropped';
  }
}

/**
 * The identity provider gave no token to send a request with: no signal to renew it, or the session
 * was revoked (it then signs the user out). The server never saw the request, so it is no answer.
 */
export class NoToken extends Error {
  constructor(cause: unknown) {
    super('no_token', { cause });
    this.name = 'NoToken';
  }
}

const RETRYABLE = new Set([401, 408, 429]);
/** The person hasn't accepted the terms (features/legal/TermsGate): the write waits until they do. */
const TERMS_REQUIRED = 'terms_required';

/**
 * Reads a failed answer. The API's details come in three shapes: a code (`"animal_removed"`), a
 * conflict (`{code: "event_id_conflict", reason: "deleted"}`, named by its reason) and field
 * errors (`[{type: "before_birth", msg: "…"}]`).
 */
export function failure(status: number, error: unknown): WriteRetryable | WriteRefused {
  if (RETRYABLE.has(status) || status >= 500) return new WriteRetryable(status);
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  if (detail === TERMS_REQUIRED) return new WriteRetryable(status);
  if (typeof detail === 'string') return new WriteRefused(status, detail);
  if (Array.isArray(detail)) {
    const first = detail[0] as { type?: unknown; msg?: unknown } | undefined;
    return new WriteRefused(
      status,
      typeof first?.type === 'string' ? first.type : `http_${status}`,
      typeof first?.msg === 'string' ? first.msg : null,
    );
  }
  if (detail && typeof detail === 'object') {
    const { code, reason } = detail as { code?: unknown; reason?: unknown };
    if (typeof reason === 'string') return new WriteRefused(status, reason);
    if (typeof code === 'string') return new WriteRefused(status, code);
  }
  return new WriteRefused(status, `http_${status}`);
}

/**
 * Whether a failed read got no answer (no signal, a timeout, a 5xx, or "too many requests"), so what the device keeps is the
 * best there is. A refusal (403, 404) is an answer: saved data must not hide it. The reads name every
 * 5xx `http_5xx`, whatever its body says.
 */
export function noAnswer(error: unknown): boolean {
  if (isNetworkError(error)) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^(network|http_(5\d\d|408|429))$/.test(code);
}

/** Whether the server's last word on a query is no: what was read before must not stay on screen. */
export function isRefused(query: { isError: boolean; error: unknown }): boolean {
  return query.isError && !noAnswer(query.error);
}

function isNetworkError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    error instanceof NoToken ||
    (error instanceof DOMException &&
      (error.name === 'AbortError' || error.name === 'TimeoutError'))
  );
}

/** How long one request may hang before a write is queued and sent again, or a read given up. */
export const REQUEST_TIMEOUT = 20_000;

/**
 * Runs one request with a time limit. A fetch that rejects (no signal, DNS, a dropped socket), times
 * out or has no token to go with is retryable: the client ids make sending it again safe. Anything else thrown is a
 * bug, not the network, and is left to end the write.
 */
export async function attempt<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
  try {
    return await send(AbortSignal.timeout(REQUEST_TIMEOUT));
  } catch (error) {
    if (isNetworkError(error)) throw new WriteRetryable(null);
    throw error;
  }
}

/** A fresh client id. `crypto.randomUUID` needs a secure context, which a LAN dev URL is not. */
export function newId(): string {
  if (typeof crypto.randomUUID === 'function' && globalThis.isSecureContext !== false)
    return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
