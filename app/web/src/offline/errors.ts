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

const RETRYABLE = new Set([401, 408, 429]);

/**
 * Reads a failed answer. The API's details come in three shapes: a code (`"animal_removed"`), a
 * conflict (`{code: "event_id_conflict", reason: "deleted"}`, named by its reason) and field
 * errors (`[{type: "before_birth", msg: "…"}]`).
 */
export function failure(status: number, error: unknown): WriteRetryable | WriteRefused {
  if (RETRYABLE.has(status) || status >= 500) return new WriteRetryable(status);
  const detail = (error as { detail?: unknown } | undefined)?.detail;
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

/** Runs one request. A fetch that throws (no signal, DNS, a dropped socket) is retryable. */
export async function attempt<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (error instanceof WriteRefused || error instanceof WriteRetryable) throw error;
    throw new WriteRetryable(null);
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
