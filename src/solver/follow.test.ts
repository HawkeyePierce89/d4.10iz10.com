import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { isGoalMet } from '../rules/target.ts';
import { item, target } from '../rules/testUtil.ts';
import type { ItemState, PrismInventory, Target } from '../rules/types.ts';
import { makeRng } from '../test/prng.ts';
import { actionKey, buildContext, enumerateAbstractActions, stateKey, toAbstract, toConcreteAction } from './abstract.ts';
import { evaluatePolicy, planSafe } from './cost.ts';
import { GraphExplorer } from './explore.ts';
import { followPlan, type FollowedPlan } from './follow.ts';
import { toExpectedMaterials } from './steps.ts';
import { CASES, PRISM, type RegressionCase } from './regressionCases.ts';
import { buildSafeResult, solve, type SolveOptions } from './solve.ts';
import { drawOutcome, nextActionKey, notOfferedOutcome } from './testFollow.ts';
import type { ExpectedMaterials, RouteStep, SolveResult } from './types.ts';

const A = DEFAULT_ASSUMPTIONS;
/** A Legendary Axe with two kept rows and two to change: no route is safe. */
const TWO_KEPT = { state: item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary'), target: target('Strength', 'Life On Hit', 'Weapon Damage', 'Maximum Life'), inventory: {} };
/** Case 4's pants with three target affixes already on: safe, through the Occultist. */
const PANTS_THREE_KEPT: RegressionCase = {
  name: '4 legendary pants, three rows kept',
  state: item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash'], 'legendary'),
  target: CASES.pants.target,
  inventory: {},
};
/** Safe cases with routes of several steps, Cube and Occultist. */
const WALK_CASES: readonly RegressionCase[] = [CASES.boots, CASES.axeNoAdept, PANTS_THREE_KEPT, CASES.junkBoots];

/**
 * Case 1's boots without Adept's prisms: safe at hand, about 38 operations,
 * and Adept's alone makes the route cheaper. No real input reaches
 * `EXPENSIVE_ROUTE_OPERATIONS`, so the cost warning is tested with a lowered
 * threshold, passed to the solve and to `followPlan` alike.
 */
const BOOTS_NO_ADEPT: RegressionCase = { ...CASES.boots, name: '1 magic boots, no Adept’s', inventory: { [PRISM.adept]: 0 } };
const LOW_THRESHOLD = 5;
const lowSolve = (): SolveResult => fresh(BOOTS_NO_ADEPT, { expensiveRouteOperations: LOW_THRESHOLD });
const SEEDS = [1, 2, 3, 4, 5];
/** Steps per walk at most; a walk also ends at the goal. */
const MAX_STEPS = 12;
const TIMEOUT_MS = 600_000;

/**
 * A plain solve that prints π* itself (a selection budget of 1). π* is
 * optimal from every state it reaches, so following it gives what a fresh
 * solve of the new item gives. A route the selection prefers is chosen for
 * its start; chosen again from a later item it may differ from its own
 * continuation, and the page's confirming solve reports that as a change.
 */
function fresh(c: { state: ItemState; target: Target; inventory: PrismInventory }, options: SolveOptions = {}): SolveResult {
  return solve(c.state, c.target, A, c.inventory, { checkDependence: false, strategyBudget: 1, ...options });
}

const firstSolves = new Map<string, SolveResult>();
function firstSolve(c: RegressionCase): SolveResult {
  let r = firstSolves.get(c.name);
  if (r === undefined) {
    r = fresh(c);
    firstSolves.set(c.name, r);
  }
  return r;
}

/** The concrete action the policy names for the item's state, or null when it names none. */
function policyAction(prev: FollowedPlan, state: ItemState): string | null {
  const policy = prev.result.policy;
  if (policy === null) return null;
  const actx = buildContext({ index: gameIndex, assumptions: prev.assumptions }, policy.origin, prev.target, gameIndex.prisms.map((p) => p.id));
  const s = toAbstract(actx, state);
  const key = policy.entries[stateKey(s)];
  const a = enumerateAbstractActions(actx, s).find((x) => actionKey(x.action) === key);
  return a === undefined ? null : JSON.stringify(toConcreteAction(actx, state, a.action));
}

/**
 * Following the slow way: explore every legal action and keep the policy's,
 * then `planSafe` and a fresh evaluation of the policy from the new start.
 * Null when the subgraph is not winning.
 */
function slowFollow(prev: FollowedPlan, state: ItemState, inventory: PrismInventory): { result: SolveResult; materials: ExpectedMaterials } | null {
  const policy = prev.result.policy;
  if (policy === null) return null;
  const actx = buildContext({ index: gameIndex, assumptions: prev.assumptions }, policy.origin, prev.target, gameIndex.prisms.map((p) => p.id));
  const start = toAbstract(actx, state);
  const farm = new Set(prev.result.prismsToFarm);
  const g = new GraphExplorer(actx, start).graph(
    (a, key) => policy.entries[key] === actionKey(a.action) && (a.prism === null || farm.has(a.prism) || inventory[a.prism] !== 0),
  );
  const plan = planSafe(g);
  if (plan.win.win[g.start] !== true) return null;
  const use = evaluatePolicy(g, plan.ssp.policy, g.start);
  return { result: buildSafeResult(actx, state, inventory, g, plan.ssp.policy, policy), materials: toExpectedMaterials(use.operations, use.prisms, use.materials) };
}

function expectCloseMaterials(actual: ExpectedMaterials | null, expected: ExpectedMaterials): void {
  expect(actual).not.toBeNull();
  if (actual === null) return;
  const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b)));
  close(actual.operations, expected.operations);
  close(actual.prisms, expected.prisms);
  close(actual.cube, expected.cube);
  close(actual.occultist, expected.occultist);
  expect(Object.keys(actual.byPrism).sort()).toEqual(Object.keys(expected.byPrism).sort());
  for (const [k, v] of Object.entries(expected.byPrism)) close(actual.byPrism[k] ?? NaN, v);
}

describe('the plan policy', () => {
  it('is set for a safe verdict and names the next step at the start', () => {
    const r = firstSolve(CASES.boots);
    expect(r.verdict).toBe('safe');
    expect(r.policy).not.toBeNull();
    expect(r.policy?.origin).toEqual(CASES.boots.state);
    expect(policyAction({ target: CASES.boots.target, assumptions: A, result: r }, CASES.boots.state)).toBe(nextActionKey(r));
    expect(Object.keys(r.policy?.entries ?? {}).length).toBe(r.policySteps.length);
  });

  it('is null for every other verdict', () => {
    const risky = fresh(TWO_KEPT);
    expect(risky.verdict).toBe('risky');
    expect(risky.policy).toBeNull();
    expect(fresh(CASES.amulet).policy).toBeNull();
    const done = solve(item('Boots', ['Movement Speed']), target('Movement Speed'), A, {});
    expect(done.verdict).toBe('done');
    expect(done.policy).toBeNull();
  });

  it('lists the farmed prisms for a safe verdict that needs prisms', () => {
    const r = fresh(CASES.axeEnchantedNoAdept);
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm.length).toBeGreaterThan(0);
    for (const p of r.prismsToFarm) expect(r.policy?.prisms).toContain(p);
  });
});

describe('followPlan', () => {
  it.each(WALK_CASES.map((c) => [c.name, c] as const))('follows or rejects every outcome of the next step: %s', (_name, c) => {
    const result = firstSolve(c);
    const prev: FollowedPlan = { target: c.target, assumptions: A, result };
    let followedCount = 0;
    for (const o of result.next?.analysis.outcomes ?? []) {
      const followed = followPlan(prev, o.state, c.inventory);
      if (followed === null) {
        expect(isGoalMet(o.state, c.target) || policyAction(prev, o.state) === null).toBe(true);
        continue;
      }
      followedCount++;
      expect(followed.verdict).toBe(result.verdict);
      expect(followed.next?.analysis.safe).toBe(true);
      expect(nextActionKey(followed)).toBe(policyAction(prev, o.state));
      expect(followed.strategy).toBeNull();
      expect(followed.alternative).toBeNull();
      expect(followed.dependenceChecked).toBe(false);
      expect(followed.policy?.origin).toEqual(c.state);
    }
    expect(followedCount).toBeGreaterThan(0);
  }, TIMEOUT_MS);

  it('returns null for an outcome outside the policy', () => {
    const c = CASES.boots;
    const prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
    // Another item type.
    expect(followPlan(prev, item('Gloves', ['Attack Speed']), c.inventory)).toBeNull();
    // A state the policy never reaches: a fresh solve from it is safe, but the old plan does not cover it.
    const off = item('Boots', ['Movement Speed', 'Strength', 'Fury Regeneration', 'Armor']);
    expect(policyAction(prev, off)).toBeNull();
    expect(followPlan(prev, off, c.inventory)).toBeNull();
  });

  it('returns null when a prism the policy needs drops to zero', () => {
    const c = CASES.boots;
    const prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
    let checked = 0;
    for (const o of prev.result.next?.analysis.outcomes ?? []) {
      const followed = followPlan(prev, o.state, c.inventory);
      const action = followed?.next?.action;
      if (action?.kind !== 'cube' || action.prism === null) continue;
      expect(followPlan(prev, o.state, { ...c.inventory, [action.prism]: 3 })).not.toBeNull();
      expect(followPlan(prev, o.state, { ...c.inventory, [action.prism]: 0 })).toBeNull();
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('accepts a prism the safe-if-you-farm verdict names, even at zero', () => {
    const c = CASES.axeEnchantedNoAdept;
    const result = fresh(c);
    expect(result.verdict).toBe('safeNeedsPrisms');
    const prev: FollowedPlan = { target: c.target, assumptions: A, result };
    // Every outcome of its one step meets the target, so the plan is followed from its origin.
    const followed = followPlan(prev, c.state, c.inventory);
    expect(followed?.next?.action).toEqual(result.next?.action);
    expect(followed?.verdict).toBe('safeNeedsPrisms');
    expect(followed?.prismsToFarm).toEqual(result.prismsToFarm);
    expect(followed?.farmOptions).toEqual(result.farmOptions);
  });

  it('returns null for a risky verdict', () => {
    const c = TWO_KEPT;
    const result = fresh(c);
    expect(result.verdict).toBe('risky');
    const o = result.next?.analysis.outcomes[0];
    expect(o).toBeDefined();
    if (o === undefined) return;
    expect(followPlan({ target: c.target, assumptions: A, result }, o.state, c.inventory)).toBeNull();
  });

  it('chains: a followed result can be followed again, down to the goal', () => {
    const c = CASES.boots;
    const rng = makeRng(7);
    let prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
    let followed = 0;
    for (let step = 0; step < 40; step++) {
      const o = drawOutcome(prev.result, rng);
      expect(o).not.toBeNull();
      if (o === null) break;
      if (isGoalMet(o.state, c.target)) break;
      const next = followPlan(prev, o.state, c.inventory);
      expect(next).not.toBeNull();
      if (next === null) break;
      expect(next.policy).toBe(prev.result.policy);
      followed++;
      prev = { ...prev, result: next };
    }
    expect(followed).toBeGreaterThan(1);
  });

  it('gives a result that survives structuredClone', () => {
    const c = CASES.boots;
    const result = firstSolve(c);
    const o = result.next?.analysis.outcomes.find((x) => !isGoalMet(x.state, c.target));
    if (o === undefined) throw new Error('no outcome');
    const followed = followPlan({ target: c.target, assumptions: A, result }, o.state, c.inventory);
    expect(followed).not.toBeNull();
    expect(structuredClone(followed)).toEqual(followed);
    expect(structuredClone(result)).toEqual(result);
  });
});

describe('the cost warning of a followed step', () => {
  it(
    'carries the plan’s cheaper prisms still below the re-evaluated operations',
    () => {
      const c = BOOTS_NO_ADEPT;
      const result = lowSolve();
      expect(result.costWarning?.cheaperWith?.length ?? 0).toBeGreaterThan(0);
      const rng = makeRng(3);
      let prev: FollowedPlan = { target: c.target, assumptions: A, result };
      let warned = 0;
      for (let step = 0; step < 10; step++) {
        const o = drawOutcome(prev.result, rng);
        if (o === null || isGoalMet(o.state, c.target)) break;
        const followed = followPlan(prev, o.state, c.inventory, { expensiveRouteOperations: LOW_THRESHOLD });
        if (followed === null) break;
        const operations = followed.materials?.operations ?? 0;
        const carried = prev.result.costWarning;
        if (operations > LOW_THRESHOLD && carried !== null) {
          warned++;
          const cheaperWith = carried.cheaperWith?.filter((x) => x.operations < operations) ?? null;
          expect(followed.costWarning).toEqual({ operations, cheaperWith });
        } else {
          expect(followed.costWarning).toBeNull();
        }
        prev = { ...prev, result: followed };
      }
      expect(warned).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  it(
    'drops the cheaper prisms whose estimate is not below the followed route’s, and has none when the plan had none',
    () => {
      const c = BOOTS_NO_ADEPT;
      const options = { expensiveRouteOperations: LOW_THRESHOLD };
      const result = lowSolve();
      const o = result.next?.analysis.outcomes.find((x) => !isGoalMet(x.state, c.target));
      if (o === undefined || result.costWarning === null) throw new Error('no outcome or no warning');
      const plain = followPlan({ target: c.target, assumptions: A, result }, o.state, c.inventory, options);
      const operations = plain?.materials?.operations ?? 0;
      expect(operations).toBeGreaterThan(LOW_THRESHOLD);

      // A listed prism costed above the followed route is not shown as cheaper.
      const dearer = { prism: 'dearer', operations: operations + 1 };
      const listed = { ...result, costWarning: { ...result.costWarning, cheaperWith: [...(result.costWarning.cheaperWith ?? []), dearer] } };
      const followed = followPlan({ target: c.target, assumptions: A, result: listed }, o.state, c.inventory, options);
      expect(followed?.costWarning?.cheaperWith).toEqual(plain?.costWarning?.cheaperWith);
      expect(followed?.costWarning?.cheaperWith?.map((x) => x.prism)).not.toContain('dearer');

      // Prisms not evaluated for the plan (state cap) stay not evaluated.
      const unevaluated = { ...result, costWarning: { ...result.costWarning, cheaperWith: null } };
      const capped = followPlan({ target: c.target, assumptions: A, result: unevaluated }, o.state, c.inventory, options);
      expect(capped?.costWarning).toEqual({ operations, cheaperWith: null });

      // No prism was costed for a plan without a warning: no "no prism helps" claim.
      const unwarned = followPlan({ target: c.target, assumptions: A, result: { ...result, costWarning: null } }, o.state, c.inventory, options);
      expect(unwarned?.costWarning).toBeNull();
    },
    TIMEOUT_MS,
  );

  it('has none on a route below the threshold', () => {
    const c = CASES.boots;
    const result = firstSolve(c);
    const o = result.next?.analysis.outcomes.find((x) => !isGoalMet(x.state, c.target));
    if (o === undefined) throw new Error('no outcome');
    expect(followPlan({ target: c.target, assumptions: A, result }, o.state, c.inventory)?.costWarning).toBeNull();

    // A plan warned under a lowered threshold has none once the followed route is at or below the given one.
    const warned = lowSolve();
    const w = warned.next?.analysis.outcomes.find((x) => !isGoalMet(x.state, BOOTS_NO_ADEPT.target));
    if (w === undefined || warned.costWarning === null) throw new Error('no outcome or no warning');
    const prev = { target: BOOTS_NO_ADEPT.target, assumptions: A, result: warned };
    const operations = followPlan(prev, w.state, BOOTS_NO_ADEPT.inventory, { expensiveRouteOperations: LOW_THRESHOLD })?.materials?.operations ?? 0;
    expect(followPlan(prev, w.state, BOOTS_NO_ADEPT.inventory, { expensiveRouteOperations: operations })?.costWarning).toBeNull();
    expect(followPlan(prev, w.state, BOOTS_NO_ADEPT.inventory)?.costWarning).toBeNull();
  });
});

describe('the Occultist "not offered" outcome', () => {
  it(
    'is off the plan on every Occultist step of seeded walks of the safe walk cases, so the page solves again',
    () => {
      const lines: string[] = [];
      let total = 0;
      for (const c of WALK_CASES) {
        let checked = 0;
        for (const seed of SEEDS) {
          const rng = makeRng(seed);
          let current = c.state;
          let prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
          for (let step = 0; step < MAX_STEPS; step++) {
            const missed = notOfferedOutcome(prev.result);
            const action = prev.result.next?.action;
            if (missed !== null) {
              if (action?.kind !== 'occultist') throw new Error('a "not offered" outcome on a Cube step');
              // The row keeps its affix and takes the slot; nothing else changes.
              const row = current.rows[action.row];
              expect(missed.state.rows).toEqual(current.rows.map((r, i) => (i === action.row ? { ...r, enchanted: true } : r)));
              // On a row that already holds the slot, nothing changes and the same step comes again.
              if (row?.enchanted === true) expect(nextActionKey(followPlan(prev, missed.state, c.inventory))).toBe(nextActionKey(prev.result));
              else {
                expect(followPlan(prev, missed.state, c.inventory)).toBeNull();
                checked++;
              }
            }
            const o = drawOutcome(prev.result, rng);
            if (o === null || isGoalMet(o.state, c.target)) break;
            current = o.state;
            const followed = followPlan(prev, o.state, c.inventory);
            prev = { ...prev, result: followed ?? fresh({ state: o.state, target: c.target, inventory: c.inventory }) };
          }
        }
        lines.push(`${c.name}: ${checked}`);
        total += checked;
      }
      console.log(['"not offered" checked on Occultist steps of the walks:', ...lines].join('\n'));
      expect(total).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );
});

describe('followPlan shortcuts', () => {
  it.each([CASES.boots, PANTS_THREE_KEPT, CASES.junkBoots].map((c) => [c.name, c] as const))(
    'give the result of planSafe and a fresh evaluation along seeded walks: %s',
    (_name, c) => {
      let compared = 0;
      for (const seed of SEEDS) {
        const rng = makeRng(seed);
        let prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
        for (let step = 0; step < MAX_STEPS; step++) {
          const o = drawOutcome(prev.result, rng);
          if (o === null || isGoalMet(o.state, c.target)) break;
          const followed = followPlan(prev, o.state, c.inventory);
          const slow = slowFollow(prev, o.state, c.inventory);
          expect(followed === null).toBe(slow === null);
          if (followed === null || slow === null) break;
          expect(followed.next).toEqual(slow.result.next);
          expect(followed.steps).toEqual(slow.result.steps);
          expect(followed.policySteps).toEqual(slow.result.policySteps);
          expectCloseMaterials(followed.materials, slow.materials);
          compared++;
          prev = { ...prev, result: followed };
        }
      }
      expect(compared).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  it('reject what planSafe rejects when a prism is gone', () => {
    const c = CASES.boots;
    const prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
    for (const o of prev.result.next?.analysis.outcomes ?? []) {
      for (const p of prev.result.policy?.prisms ?? []) {
        const inventory = { ...c.inventory, [p]: 0 };
        expect(followPlan(prev, o.state, inventory) === null).toBe(slowFollow(prev, o.state, inventory) === null);
      }
    }
  });
});

/** Route steps in a canonical order, for comparing step sets whose order follows exploration. */
function sortedSteps(steps: readonly RouteStep[]): string[] {
  return steps.map((step) => JSON.stringify(step)).sort();
}

/** Rows of the item whose affix is in the target. */
function keptCount(state: ItemState, t: Target): number {
  return state.rows.filter((r) => t.affixes.includes(r.affix)).length;
}

describe('following and solving agree', () => {
  it(
    'a followed result equals a plain solve of the new item, on every step of seeded walks of the safe walk cases',
    () => {
      const lines: string[] = [];
      let steps = 0;
      for (const c of WALK_CASES) {
        let caseSteps = 0;
        for (const seed of SEEDS) {
          const rng = makeRng(seed);
          let prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
          for (let step = 0; step < MAX_STEPS; step++) {
            const o = drawOutcome(prev.result, rng);
            if (o === null || isGoalMet(o.state, c.target)) break;
            const input = { state: o.state, target: c.target, inventory: c.inventory };
            const followed = followPlan(prev, o.state, c.inventory);
            const plain = fresh(input);
            if (followed !== null) {
              steps++;
              caseSteps++;
              const where = `${c.name} seed ${seed} step ${step}`;
              expect(followed.verdict, where).toBe(plain.verdict);
              expect(followed.next, where).toEqual(plain.next);
              expect(followed.steps, where).toEqual(plain.steps);
              // The next step first, then the rest in the order the exploration met their states.
              expect(followed.policySteps[0], where).toEqual(plain.policySteps[0]);
              expect(sortedSteps(followed.policySteps), where).toEqual(sortedSteps(plain.policySteps));
              expect(followed.prismsToFarm, where).toEqual(plain.prismsToFarm);
              expect(followed.successChance, where).toBe(plain.successChance);
              expect(followed.prismShortfalls, where).toEqual(plain.prismShortfalls);
              expect(followed.costWarning, where).toEqual(plain.costWarning);
              if (plain.materials === null) throw new Error(`${where}: a safe solve without materials`);
              expectCloseMaterials(followed.materials, plain.materials);
              // The plain solve's policy is the plan's own, on the states it can still reach.
              for (const [key, action] of Object.entries(plain.policy?.entries ?? {})) expect(followed.policy?.entries[key], where).toBe(action);
              expect(plain.policy?.origin).toEqual(o.state);
            }
            // The page shows the plain solve once it answers, and follows that plan next.
            prev = { ...prev, result: plain };
          }
        }
        lines.push(`${c.name.padEnd(40)} ${String(caseSteps).padStart(4)} followed steps`);
      }
      console.log(['a followed result against a plain solve, seeded walks:', ...lines, `${steps} followed steps, all equal`].join('\n'));
      expect(steps).toBeGreaterThanOrEqual(SEEDS.length);
    },
    TIMEOUT_MS,
  );
});

describe('a newly kept row', () => {
  it(
    'never makes the plan fall back: an outcome that adds a target affix is followed, and its next step cannot change a kept row',
    () => {
      let checked = 0;
      for (const c of WALK_CASES) {
        for (const seed of SEEDS) {
          const rng = makeRng(seed);
          let prev: FollowedPlan = { target: c.target, assumptions: A, result: firstSolve(c) };
          let current = c.state;
          for (let step = 0; step < MAX_STEPS; step++) {
            for (const o of prev.result.next?.analysis.outcomes ?? []) {
              if (isGoalMet(o.state, c.target) || keptCount(o.state, c.target) <= keptCount(current, c.target)) continue;
              const followed = followPlan(prev, o.state, c.inventory);
              expect(followed).not.toBeNull();
              expect(followed?.next?.analysis.keptHits).toEqual([]);
              expect(followed?.steps[0]?.keptHits).toEqual([]);
              checked++;
            }
            const o = drawOutcome(prev.result, rng);
            if (o === null || isGoalMet(o.state, c.target)) break;
            current = o.state;
            prev = { ...prev, result: followPlan(prev, o.state, c.inventory) ?? fresh({ state: o.state, target: c.target, inventory: c.inventory }) };
          }
        }
      }
      expect(checked).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

});
