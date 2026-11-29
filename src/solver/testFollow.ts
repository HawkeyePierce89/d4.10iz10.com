// Shared helpers for the following tests: seeded outcomes of a result's next
// step, and a concrete walk of a safe plan checked with the rules layer. Not
// imported by app code.

import { expect } from 'vitest';
import { analyzeAction, type Action, type Outcome, type RulesContext } from '../rules/actions.ts';
import { isGoalMet } from '../rules/target.ts';
import type { ItemState, PrismInventory, Target } from '../rules/types.ts';
import type { Rng } from '../test/prng.ts';
import { followPlan, type FollowedPlan } from './follow.ts';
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

/**
 * The outcome changes a row whose affix is in the target: it rerolls,
 * removes or enchants such a row (a reroll that returns the same affix still
 * changes it; an Occultist "keep" on it does not), or the affix is no longer
 * on the item. Read from the target directly, not from the rules layer's or
 * the solver's classification.
 */
export function changesKeptRow(before: ItemState, action: Action, o: Outcome, target: Target): boolean {
  const wanted = new Set(target.affixes);
  const source = o.sourceRow === null ? undefined : before.rows[o.sourceRow];
  if (source !== undefined && wanted.has(source.affix)) {
    const keep = action.kind === 'occultist' && action.affix === source.affix;
    if (!keep) return true;
  }
  return before.rows.some((row) => wanted.has(row.affix) && !o.state.rows.some((r) => r.affix === row.affix));
}

/** What a concrete walk of a safe plan checked. */
export interface PlanWalk {
  /** States whose step was analysed. */
  steps: number;
  /** Of those, states holding a target affix the start did not have: a row obtained mid-route, now kept. */
  obtainedKept: number;
  /** The walk reached the goal. */
  done: boolean;
}

/**
 * Walk a safe (or safe-if-you-farm) plan concretely from `start`: at every
 * state, analyse the step the plan names with the rules layer
 * (`analyzeAction`; for an Occultist step into a class, every member it
 * accepts) and check that no outcome with positive probability changes a row
 * whose affix is in the target; then draw an offered outcome and follow the
 * plan with `followPlan`, which must not fall back before the goal.
 */
export function walkSafePlan(
  ctx: RulesContext,
  start: ItemState,
  target: Target,
  inventory: PrismInventory,
  result: SolveResult,
  rng: Rng,
  maxSteps: number,
  where = '',
): PlanWalk {
  const onStart = new Set(start.rows.map((r) => r.affix));
  let prev: FollowedPlan = { target, assumptions: ctx.assumptions, result };
  let state = start;
  const walk: PlanWalk = { steps: 0, obtainedKept: 0, done: false };
  for (let step = 0; step < maxSteps; step++) {
    const next = prev.result.next;
    expect(next, where).not.toBeNull();
    if (next === null) break;
    for (const s of prev.result.policySteps) expect(s.keptHits, where).toEqual([]);
    const action = next.action;
    const actions: Action[] =
      action.kind === 'occultist' && next.anyOf !== undefined ? next.anyOf.map((affix) => ({ ...action, affix })) : [action];
    for (const a of actions) {
      const analysis = analyzeAction(ctx, state, target, a);
      expect(analysis, where).not.toBeNull();
      if (analysis === null) continue;
      expect(analysis.keptHits, where).toEqual([]);
      for (const o of analysis.outcomes) if (o.probability > 0) expect(changesKeptRow(state, a, o, target), `${where} step ${step}`).toBe(false);
    }
    walk.steps++;
    if (state.rows.some((r) => target.affixes.includes(r.affix) && !onStart.has(r.affix))) walk.obtainedKept++;

    const o = drawOutcome(prev.result, rng);
    expect(o, where).not.toBeNull();
    if (o === null) break;
    state = o.state;
    if (isGoalMet(state, target)) {
      walk.done = true;
      break;
    }
    const followed = followPlan(prev, state, inventory);
    expect(followed, `${where} step ${step}: the plan must be followed`).not.toBeNull();
    if (followed === null) break;
    prev = { ...prev, result: followed };
  }
  return walk;
}
