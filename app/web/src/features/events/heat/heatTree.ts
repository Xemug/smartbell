import type { components } from '../../../api/schema';
import type { Treatment } from '../treatment/treatment';

export type HeatOutcome = components['schemas']['HeatOutcome'];
export type ServiceMethod = components['schemas']['ServiceMethod'];
export type { Treatment };
type HeatPayload = components['schemas']['HeatPayload'];

/**
 * The heat decision tree (event-flows 1.13, mobile-core D8). Each question is one step; each leaf
 * is the diagnosis form of one outcome. ⑥ is not a heat outcome (it is the pregnancy check's).
 *
 *   prompt ─ No entró en celo ──────────────────────────────── form ① NOT_OBSERVED
 *     └ Confirmar → clean ─ Sí → inseminated ─ Sí ──────────── form ⑦ INSEMINATED
 *                     │                      └ No → vwp ─ Sí ── form ② VWP
 *                     │                                └ No ── missedHeat → form ③ NOT_INSEMINATED
 *                     └ No → treated ─ Sí → treatment ──────── form ④ DIRTY_MEDICATED
 *                                   └ No ───────────────────── form ⑤ DIRTY_NOT_MEDICATED
 */
export type Question = 'prompt' | 'clean' | 'inseminated' | 'vwp' | 'treated';
export type HeatNode =
  | { kind: 'question'; question: Question }
  | { kind: 'missedHeat' }
  | { kind: 'treatment' }
  | { kind: 'form'; outcome: HeatOutcome };

export const START: HeatNode = { kind: 'question', question: 'prompt' };

const form = (outcome: HeatOutcome): HeatNode => ({ kind: 'form', outcome });
const ask = (question: Question): HeatNode => ({ kind: 'question', question });

/** Where each answer of a question leads. */
export const ANSWERS: Record<Question, { yes: HeatNode; no: HeatNode }> = {
  prompt: { yes: ask('clean'), no: form('NOT_OBSERVED') },
  clean: { yes: ask('inseminated'), no: ask('treated') },
  inseminated: { yes: form('INSEMINATED'), no: ask('vwp') },
  vwp: { yes: form('VWP'), no: { kind: 'missedHeat' } },
  treated: { yes: { kind: 'treatment' }, no: form('DIRTY_NOT_MEDICATED') },
};

/** After the missed-heat warning (Entendido) and after the treatment step. */
export const AFTER_WARNING: HeatNode = form('NOT_INSEMINATED');
export const AFTER_TREATMENT: HeatNode = form('DIRTY_MEDICATED');

/** The steps of the whole path to each outcome, for the "Paso N de M" bar (designs: 1/2, 1/4, 1/5; the missed-heat warning adds one). */
const PATH_LENGTH: Record<HeatOutcome, number> = {
  NOT_OBSERVED: 2,
  INSEMINATED: 4,
  DIRTY_NOT_MEDICATED: 4,
  VWP: 5,
  NOT_INSEMINATED: 6, // The missed-heat warning is a step of its own.
  DIRTY_MEDICATED: 5,
};

/**
 * The bar's total while on `path` (the nodes walked so far, the current one last). Before the path
 * has settled on an outcome the total is the shortest one still reachable, so the bar never runs
 * backwards past the step the user is on.
 */
export function stepTotal(path: readonly HeatNode[]): number {
  const current = path.at(-1) ?? START;
  const reachable = outcomesFrom(current);
  return Math.max(path.length, Math.min(...reachable.map((outcome) => PATH_LENGTH[outcome])));
}

function outcomesFrom(node: HeatNode): HeatOutcome[] {
  switch (node.kind) {
    case 'form':
      return [node.outcome];
    case 'missedHeat':
      return ['NOT_INSEMINATED'];
    case 'treatment':
      return ['DIRTY_MEDICATED'];
    case 'question': {
      const { yes, no } = ANSWERS[node.question];
      // The prompt's "No entró" ends at once; once she is confirmed in heat, 4 steps is the least.
      if (node.question === 'prompt') return outcomesFrom(yes);
      return [...outcomesFrom(yes), ...outcomesFrom(no)];
    }
  }
}

export interface HeatAnswers {
  bullId?: string;
  method?: ServiceMethod;
  treatment?: Treatment;
}

/** The HEAT payload of one outcome: clean, bull + method and treatment only where they belong
 * (the API refuses them anywhere else). */
export function heatPayload(outcome: HeatOutcome, answers: HeatAnswers): HeatPayload {
  switch (outcome) {
    case 'NOT_OBSERVED':
      return { type: 'HEAT', outcome };
    case 'VWP':
    case 'NOT_INSEMINATED':
      return { type: 'HEAT', outcome, clean: true };
    case 'DIRTY_NOT_MEDICATED':
      return { type: 'HEAT', outcome, clean: false };
    case 'DIRTY_MEDICATED':
      if (!answers.treatment) throw new Error('DIRTY_MEDICATED needs a treatment');
      return { type: 'HEAT', outcome, clean: false, treatment: answers.treatment };
    case 'INSEMINATED':
      if (!answers.bullId || !answers.method)
        throw new Error('INSEMINATED needs a bull and method');
      return {
        type: 'HEAT',
        outcome,
        clean: true,
        bull_id: answers.bullId,
        method: answers.method,
      };
  }
}

/** A semen-only bull can only serve by IA: the API refuses a MONTA with him. */
export function methodsFor(availability: string | null | undefined): ServiceMethod[] {
  return availability === 'SEMEN' ? ['IA'] : ['IA', 'MONTA'];
}
