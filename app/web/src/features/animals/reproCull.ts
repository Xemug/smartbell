import type { RemovalReason } from './list/listState';

/** "¿Fue por problemas reproductivos?" as answered in the Baja; '' is not answered yet. */
export type ReproCullAnswer = '' | 'SI' | 'NO' | 'NO_SE';

/** What a Baja sends. `repro_cull` left out means nobody could say, which the KPI skips. */
export interface Removal {
  reason: RemovalReason;
  repro_cull?: boolean;
}

/** The culls: the API refuses `repro_cull` with any other reason. */
export function asksReproCull(reason: RemovalReason | ''): boolean {
  return reason === 'VENTA_RASTRO' || reason === 'MUERTE';
}

/** The Baja to send, or null while a reason or its reproductive answer is missing. */
export function toRemoval(reason: RemovalReason | '', answer: ReproCullAnswer): Removal | null {
  if (!reason) return null;
  if (!asksReproCull(reason)) return { reason };
  if (!answer) return null;
  return answer === 'NO_SE' ? { reason } : { reason, repro_cull: answer === 'SI' };
}
