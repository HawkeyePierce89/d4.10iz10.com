// Shared helpers for the following tests: seeded outcomes of a result's next
// step. Not imported by app code.

import type { Outcome } from '../rules/actions.ts';
import type { Rng } from '../test/prng.ts';
import type { SolveResult } from './types.ts';

/**
 * An outcome of the result's next step, drawn by its probability; null
 * without a next step. The Occultist's "not offered" outcomes are left out,
 * as the solver models the enchant as repeated until offered: the draw is
 * among the offered outcomes, by their share.
 */
export function drawOutcome(result: SolveResult, rng: Rng): Outcome | null {
  const outcomes = (result.next?.analysis.outcomes ?? []).filter((o) => o.offered !== false);
  if (outcomes.length === 0) return null;
  const total = outcomes.reduce((n, o) => n + o.probability, 0);
  let u = rng.next() * total;
  for (const o of outcomes) {
    u -= o.probability;
    if (u < 0) return o;
  }
  return outcomes[outcomes.length - 1] ?? null;
}

/** The Occultist "not offered" outcome of the result's next step, or null. */
export function notOfferedOutcome(result: SolveResult): Outcome | null {
  return result.next?.analysis.outcomes.find((o) => o.offered === false) ?? null;
}

/** The result's next action as a comparable string. */
export function nextActionKey(result: SolveResult | null): string {
  return JSON.stringify(result?.next?.action ?? null);
}
