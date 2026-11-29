// Shared helpers for the following tests: seeded outcomes of a result's next
// step. Not imported by app code.

import type { Outcome } from '../rules/actions.ts';
import type { Rng } from '../test/prng.ts';
import type { SolveResult } from './types.ts';

/** An outcome of the result's next step, drawn by its probability; null without a next step. */
export function drawOutcome(result: SolveResult, rng: Rng): Outcome | null {
  const outcomes = result.next?.analysis.outcomes ?? [];
  if (outcomes.length === 0) return null;
  let u = rng.next();
  for (const o of outcomes) {
    u -= o.probability;
    if (u < 0) return o;
  }
  return outcomes[outcomes.length - 1] ?? null;
}

/** The result's next action as a comparable string. */
export function nextActionKey(result: SolveResult | null): string {
  return JSON.stringify(result?.next?.action ?? null);
}
