import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ctxWith, item, target } from '../rules/testUtil.ts';
import type { ItemState, Target } from '../rules/types.ts';
import { buildContext, toAbstract } from './abstract.ts';
import { explore, restrictGraph, type ExploredGraph } from './explore.ts';
import { FAIL } from './mdp.ts';
import { maxSuccessProbability, planRisky } from './risky.ts';
import { riskyPolicyUse } from './testRisky.ts';
import { act, mdp } from './testMdp.ts';
import { planSafe } from './cost.ts';
import { policyReachable } from './winning.ts';

const ALL_PRISMS = gameIndex.prisms.map((p) => p.id);

function graph(state: ItemState, t: Target, prisms: readonly string[] = ALL_PRISMS): ExploredGraph {
  const actx = buildContext(ctxWith(), state, t, prisms);
  const start = toAbstract(actx, state);
  return explore(actx, start);
}

describe('maximal success probability', () => {
  it('is exact at the goal, for certain routes and for traps', () => {
    // 0 -> goal surely; 1 -> trap 3 (no actions); 2 -> FAIL surely.
    const m = mdp([false, false, false, false, true], [[act([[4, 1]])], [act([[3, 1]])], [act([[FAIL, 1]])], [], []]);
    expect([...maxSuccessProbability(m)]).toEqual([1, 0, 0, 0, 1]);
  });

  it('takes the more successful action', () => {
    // a: 0.5 fail, 0.5 goal; b: 0.1 fail, 0.9 goal.
    const m = mdp([false, true], [[act([[FAIL, 0.5], [1, 0.5]]), act([[FAIL, 0.1], [1, 0.9]], { operations: 5 })], []]);
    expect(maxSuccessProbability(m)[0]).toBeCloseTo(0.9, 12);
    const plan = planRisky(m);
    expect(plan.policy[0]).toBe(1);
    expect(plan.optimal[0]).toEqual([1]);
  });

  it('folds a self-loop: repeating until the state changes', () => {
    // 0.5 self, 0.25 fail, 0.25 goal: success 0.5.
    const m = mdp([false, true], [[act([[0, 0.5], [FAIL, 0.25], [1, 0.25]])], []]);
    expect(maxSuccessProbability(m)[0]).toBeCloseTo(0.5, 12);
  });

  it('chains probabilities through intermediate states', () => {
    // 0 -> 1 with 0.8 else FAIL; 1 -> goal with 0.5 else FAIL.
    const m = mdp([false, false, true], [[act([[1, 0.8], [FAIL, 0.2]])], [act([[2, 0.5], [FAIL, 0.5]])], []]);
    const v = maxSuccessProbability(m);
    expect(v[0]).toBeCloseTo(0.4, 12);
    expect(v[1]).toBeCloseTo(0.5, 12);
  });
});

describe('a risky policy evaluated from a start', () => {
  // 0: a (0.5 fail, 0.5 goal, 3 operations) or b (0.2 fail, 0.8 to 1, a prism);
  // 1: c (0.5 goal, 0.5 back to 1) or d (only repeats 1).
  const m = mdp(
    [false, false, true],
    [
      [act([[FAIL, 0.5], [2, 0.5]], { operations: 3 }), act([[FAIL, 0.2], [1, 0.8]], { prisms: 1, materials: { cube: 1, P: 1 } })],
      [act([[2, 0.5], [1, 0.5]]), act([[1, 1]])],
      [],
    ],
  );
  const plan = planRisky(m);

  it('gives the plan’s own chance and cost for its own policy', () => {
    const use = riskyPolicyUse(plan, plan.policy, 0);
    expect(use.successChance).toBeCloseTo(plan.success[0] as number, 12);
    expect(use.successChance).toBeCloseTo(0.8, 12);
    expect(use.operations).toBeCloseTo(plan.ssp.operations[0] as number, 9);
    // b once, then c twice on average.
    expect(use.operations).toBeCloseTo(1 + 0.8 * 2, 9);
    expect(use.prisms).toBeCloseTo(1, 9);
    expect(Object.keys(use.materials).sort()).toEqual(['P', 'cube']);
    expect(use.materials['cube']).toBeCloseTo(2.6, 9);
    expect(use.materials['P']).toBeCloseTo(1, 9);
  });

  it('evaluates any other policy, and one that never ends has no chance', () => {
    const other = riskyPolicyUse(plan, [0, -1, -1, -1], 0);
    expect(other.successChance).toBeCloseTo(0.5, 12);
    expect(other.operations).toBeCloseTo(3, 12);
    const stuck = riskyPolicyUse(plan, [1, 1, -1, -1], 0);
    expect(stuck.operations).toBe(Infinity);
    expect(stuck.successChance).toBe(0);
  });
});

describe('risky plan', () => {
  it('breaks ties on success by cost', () => {
    // Both reach the goal with 0.5; a costs 3 operations, b costs 1.
    const m = mdp([false, true], [[act([[FAIL, 0.5], [1, 0.5]], { operations: 3 }), act([[FAIL, 0.5], [1, 0.5]])], []]);
    const plan = planRisky(m);
    expect(plan.optimal[0]).toEqual([0, 1]);
    expect(plan.policy[0]).toBe(1);
  });

  it('never stays in a loop of probability-optimal actions', () => {
    // 0 <-> 1 is a loop that keeps success 1 but never ends; 1 also goes to the goal.
    const m = mdp([false, false, true], [[act([[1, 1]])], [act([[0, 1]]), act([[2, 1]], { operations: 4 })], []]);
    const plan = planRisky(m);
    expect(plan.policy[1]).toBe(1);
    expect(plan.ssp.operations[0]).toBeCloseTo(5, 9);
  });

  it('ends the route at a lost state', () => {
    // 0: a reaches the goal with 0.5 and the lost state 2 with 0.5.
    const m = mdp([false, true, false], [[act([[1, 0.5], [2, 0.5]])], [], [act([[2, 1]])]]);
    const plan = planRisky(m);
    expect(plan.lost).toEqual([false, false, true]);
    expect(plan.costMdp.goal[2]).toBe(true);
    expect(plan.costMdp.actions[0]?.[0]?.loss).toBeCloseTo(0.5, 12);
    expect(plan.ssp.operations[0]).toBeCloseTo(1, 12);
  });

  it('maps failure to an absorbing sink', () => {
    const m = mdp([false, true], [[act([[FAIL, 0.5], [1, 0.5]])], []]);
    const plan = planRisky(m);
    expect(plan.sink).toBe(2);
    expect(plan.costMdp.goal[plan.sink]).toBe(true);
    expect(plan.costMdp.actions[0]?.[0]?.outcomes).toEqual([
      { to: 2, probability: 0.5 },
      { to: 1, probability: 0.5 },
    ]);
  });
});

describe('other first actions, evaluated as policies', () => {
  it('repeats the first action whenever the route comes back to the start', () => {
    // a0: 0.9 goal, 0.1 fail (the policy's). a1: 0.5 to state 2, 0.5 fail.
    // State 2: 0.5 goal, 0.5 back to the start, where a1 is taken again.
    const m = mdp(
      [false, true, false],
      [[act([[1, 0.9], [FAIL, 0.1]]), act([[2, 0.5], [FAIL, 0.5]])], [], [act([[1, 0.5], [0, 0.5]])]],
    );
    const plan = planRisky(m);
    expect(plan.policy[0]).toBe(0);
    const second = riskyPolicyUse(plan, [1, -1, 0, -1], 0);
    // x = 0.5 (0.5 + 0.5 x): success 1/3; E = 1 + 0.5 (1 + 0.5 E): 2 operations.
    expect(second.successChance).toBeCloseTo(1 / 3, 9);
    expect(second.operations).toBeCloseTo(2, 9);
  });

  it('on a real item: the plan is optimal, no first action beats it, and its policy ends', () => {
    // Two kept rows and two rows to change on a Legendary Axe: no safe route.
    const state = item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary');
    const t = target('Strength', 'Life On Hit', 'Weapon Damage', 'Maximum Life');
    const g = graph(state, t);
    expect(planSafe(g).win.win[g.start]).toBe(false);
    const plan = planRisky(g);
    const best = plan.success[g.start] ?? 0;
    expect(best).toBeGreaterThan(0);
    expect(best).toBeLessThan(1);
    expect(riskyPolicyUse(plan, plan.policy, g.start).successChance).toBeCloseTo(best, 9);
    (plan.costMdp.actions[g.start] ?? []).forEach((_, first) => {
      const p = [...plan.policy];
      p[g.start] = first;
      const r = riskyPolicyUse(plan, p, g.start);
      expect(r.successChance).toBeLessThanOrEqual(best + 1e-9);
    });
    // The policy has an action at every live state it can reach.
    for (const s of policyReachable(plan.costMdp, plan.policy, g.start)) {
      if (plan.costMdp.goal[s] === true) continue;
      expect(plan.policy[s]).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('restricting a graph to fewer prisms', () => {
  it('gives the same states and verdict as exploring with those prisms', () => {
    const state = item('Axe', ['Strength', 'Life On Hit+ench', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary');
    const t = target('Strength', 'Life On Hit', 'Weapon Damage');
    const full = graph(state, t);
    for (const prisms of [[], [ALL_PRISMS[1] ?? ''], ALL_PRISMS.slice(0, 3)]) {
      const set = new Set(prisms);
      const restricted = restrictGraph(full, (a) => a.prism === null || set.has(a.prism));
      const direct = graph(state, t, prisms);
      expect(new Set(restricted.keys)).toEqual(new Set(direct.keys));
      expect(restricted.keys[restricted.start]).toBe(direct.keys[direct.start]);
      expect(planSafe(restricted).win.win[restricted.start]).toBe(planSafe(direct).win.win[direct.start]);
      expect(planRisky(restricted).success[restricted.start]).toBeCloseTo(planRisky(direct).success[direct.start] ?? NaN, 9);
      restricted.analyses.forEach((list) => {
        for (const a of list) expect(a.prism === null || set.has(a.prism)).toBe(true);
      });
    }
  });
});
