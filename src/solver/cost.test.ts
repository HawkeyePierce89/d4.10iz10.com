import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ctxWith, item, target } from '../rules/testUtil.ts';
import type { ItemState, Target } from '../rules/types.ts';
import { buildContext, toAbstract } from './abstract.ts';
import { evaluatePolicy, lexicographicSsp, planSafe, policyValues, policyValuesOf, safeOperationsFrom } from './cost.ts';
import { explore } from './explore.ts';
import { FAIL, type MdpAction } from './mdp.ts';
import { makeRng } from '../test/prng.ts';
import { isPrismAvailable } from '../rules/types.ts';
import { CASES } from './regressionCases.ts';
import { act, mdp, randomMdp } from './testMdp.ts';
import { referenceEvaluatePolicy, referenceLexicographicSsp } from './testReference.ts';
import { almostSureWinning, policyReachable, policyReachesGoalSurely } from './winning.ts';

const ALL_PRISMS = gameIndex.prisms.map((p) => p.id);

describe('lexicographic stochastic shortest path', () => {
  it('folds a self-loop into the expected cost', () => {
    const m = mdp([false, true], [[act([[0, 0.9], [1, 0.1]])], []]);
    const r = lexicographicSsp(m, [[0], []]);
    expect(r.operations[0]).toBeCloseTo(10, 9);
    expect(r.policy).toEqual([0, -1]);
    expect(r.operations[1]).toBe(0);
  });

  it('minimises operations first', () => {
    // a: one operation, one prism; b: two operations, no prism.
    const m = mdp([false, true, false], [[act([[1, 1]], { prisms: 1, materials: { cube: 1, p1: 1 } }), act([[2, 1]])], [], [act([[1, 1]])]]);
    const r = lexicographicSsp(m, [[0, 1], [], [0]]);
    expect(r.policy[0]).toBe(0);
    expect(r.operations[0]).toBe(1);
    expect(r.prisms[0]).toBe(1);
  });

  it('breaks ties on operations by prisms', () => {
    const m = mdp([false, true], [[act([[1, 1]], { prisms: 1, materials: { cube: 1, p1: 1 } }), act([[1, 1]])], []]);
    const r = lexicographicSsp(m, [[0, 1], []]);
    expect(r.policy[0]).toBe(1);
    expect(r.prisms[0]).toBe(0);
  });

  it('handles cycles between states', () => {
    // 0 -> goal with 0.5, else 1; 1 -> 0 with certainty.
    const m = mdp([false, false, true], [[act([[2, 0.5], [1, 0.5]])], [act([[0, 1]])], []]);
    const r = lexicographicSsp(m, [[0], [0], []]);
    // V0 = 1 + 0.5 V1, V1 = 1 + V0  =>  V0 = 3, V1 = 4.
    expect(r.operations[0]).toBeCloseTo(3, 8);
    expect(r.operations[1]).toBeCloseTo(4, 8);
  });

  it('leaves states without allowed actions out of reach', () => {
    const m = mdp([false, true, false], [[act([[1, 1]])], [], [act([[1, 1]])]]);
    const r = lexicographicSsp(m, [[0], [], []]);
    expect(r.policy[2]).toBe(-1);
    expect(r.operations[2]).toBe(Infinity);
  });

  it('refuses to cost an action that can fail', () => {
    const m = mdp([false, true], [[act([[1, 0.5], [FAIL, 0.5]])], []]);
    expect(() => lexicographicSsp(m, [[0], []])).toThrow(/can fail/);
  });
});

describe('policy evaluation', () => {
  it('counts each material along the policy, including each prism kind', () => {
    // 0: Cube craft with prism p1, success 0.5 (else self-loop) -> 1; 1: Occultist, 2.5 enchants -> goal.
    const m = mdp(
      [false, false, true],
      [
        [act([[0, 0.5], [1, 0.5]], { prisms: 1, materials: { cube: 1, p1: 1 } })],
        [act([[2, 1]], { operations: 2.5, materials: { occultist: 2.5 } })],
        [],
      ],
    );
    const use = evaluatePolicy(m, [0, 0, -1], 0);
    expect(use.operations).toBeCloseTo(4.5, 9);
    expect(use.prisms).toBeCloseTo(2, 9);
    expect(use.materials).toEqual({ cube: expect.closeTo(2, 9), occultist: expect.closeTo(2.5, 9), p1: expect.closeTo(2, 9) });
  });

  it('gives zero at the goal', () => {
    const use = evaluatePolicy(mdp([true], [[]]), [-1], 0);
    expect(use).toEqual({ operations: 0, prisms: 0, materials: {} });
  });
});

describe('safe plan', () => {
  it('prefers clean actions where a clean route exists and falls back to safe ones elsewhere', () => {
    // 0: a hits a ready row (cheap), b is clean (dearer); 3: only a ready-row action.
    const m = mdp(
      [false, true, false, false],
      [[act([[1, 1]], { hitsReady: true }), act([[2, 1]])], [], [act([[1, 1]])], [act([[1, 1]], { hitsReady: true })]],
    );
    const plan = planSafe(m);
    expect(plan.clean.win).toEqual([true, true, true, false]);
    expect(plan.win.win).toEqual([true, true, true, true]);
    expect(plan.ssp.policy[0]).toBe(1);
    expect(plan.ssp.policy[3]).toBe(0);
    expect(plan.allowed[0]).toEqual([1]);
  });

  it('prefers leaving the rows ready at the start alone where no clean route exists', () => {
    // 0: a hits a held row (cheap), b hits only a row obtained later (dearer); neither is clean.
    const m = mdp(
      [false, true, false],
      [[act([[1, 1]], { hitsReady: true, hitsHeld: true }), act([[2, 1]], { hitsReady: true })], [], [act([[1, 1]], { hitsReady: true })]],
    );
    const plan = planSafe(m);
    expect(plan.clean.win).toEqual([false, true, false]);
    expect(plan.held.win).toEqual([true, true, true]);
    expect(plan.allowed[0]).toEqual([1]);
    expect(plan.ssp.policy[0]).toBe(1);
  });

  it('falls back to a step that hits a held row when nothing else finishes', () => {
    const m = mdp([false, true], [[act([[1, 1]], { hitsReady: true, hitsHeld: true })], []]);
    const plan = planSafe(m);
    expect(plan.held.win[0]).toBe(false);
    expect(plan.ssp.policy[0]).toBe(0);
  });

  it('strips an item with nothing to keep even when another step is cheaper', () => {
    // 0: a cheap reroll straight to the goal, or a strip to 2 and then a step to the goal.
    const m = mdp([false, true, false], [[act([[1, 1]]), act([[2, 1]], { strip: true })], [], [act([[1, 1]])]]);
    const plan = planSafe(m);
    expect(plan.allowed[0]).toEqual([1]);
    expect(plan.ssp.policy[0]).toBe(1);
    expect(policyReachesGoalSurely(m, plan.ssp.policy, 0)).toBe(true);
  });

  it('does not strip when the strip would leave the winning set', () => {
    const m = mdp([false, true, false], [[act([[1, 1]]), act([[2, 1]], { strip: true })], [], []]);
    const plan = planSafe(m);
    expect(plan.allowed[0]).toEqual([0]);
    expect(plan.ssp.policy[0]).toBe(0);
  });

  it('breaks a cost tie by preference', () => {
    const m = mdp([false, true], [[act([[1, 1]], { preference: 3 }), act([[1, 1]], { preference: 0 }), act([[1, 1]], { preference: 0 })], []]);
    expect(lexicographicSsp(m, [[0, 1, 2], []]).policy[0]).toBe(1);
    // Preference never overrides cost.
    const dear = mdp([false, true], [[act([[1, 1]], { preference: 3 }), act([[1, 1]], { preference: 0, operations: 2 })], []]);
    expect(lexicographicSsp(dear, [[0, 1], []]).policy[0]).toBe(0);
  });

  it('never uses an unsafe action', () => {
    const m = mdp([false, true], [[act([[1, 1]], { safe: false })], []]);
    const plan = planSafe(m);
    expect(plan.win.win[0]).toBe(false);
    expect(plan.ssp.policy[0]).toBe(-1);
  });

  it('plans nothing at the goal', () => {
    const plan = planSafe(mdp([true], [[]]));
    expect(plan.win.win).toEqual([true]);
    expect(plan.ssp.policy).toEqual([-1]);
  });
});

describe('safe operations from a start', () => {
  it('gives the safe plan’s expected operations there, or null outside its winning set, on random MDPs', () => {
    const rng = makeRng(11);
    let compared = 0;
    for (let i = 0; i < 300; i++) {
      const m = randomMdp(rng, rng.int(2, 14));
      const plan = planSafe(m);
      for (let s = 0; s < m.goal.length; s++) {
        const ops = safeOperationsFrom(m, s);
        if (plan.win.win[s] !== true) {
          expect(ops).toBeNull();
          continue;
        }
        const expected = plan.ssp.operations[s] ?? Infinity;
        expect(ops).not.toBeNull();
        expect(Math.abs((ops ?? 0) - expected)).toBeLessThanOrEqual(1e-9 * Math.max(1, expected));
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(100);
  });

  it('gives the safe plan’s expected operations at the start of a real graph', () => {
    const c = CASES.junkBoots;
    const actx = buildContext(ctxWith(), c.state, c.target, ALL_PRISMS);
    const start = toAbstract(actx, c.state);
    if (start === null) throw new Error('no start');
    const g = explore(actx, start, undefined, (a) => a.safe);
    const expected = planSafe(g).ssp.operations[g.start] ?? Infinity;
    expect(safeOperationsFrom(g, g.start)).toBeCloseTo(expected, 6);
  });
});

describe('computed policy on real items', () => {
  const cases: [string, ItemState, Target][] = [
    ['Axe with a GA Strength', item('Axe', ['Strength+ga', 'Life On Hit']), target('Strength+ga', 'Weapon Damage', 'Maximum Life')],
    ['Boots with a GA Strength', item('Boots', ['Strength+ga', 'Maximum Life', 'Armor']), target('Strength+ga', 'Movement Speed', 'Maximum Life')],
    ['full Legendary Axe', item('Axe', ['Strength+ga', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill']), target('Strength+ga', 'Weapon Damage')],
  ];

  for (const [name, state, t] of cases) {
    it(`is proper and safe for the ${name}`, () => {
      const actx = buildContext(ctxWith(), state, t, ALL_PRISMS);
      const start = toAbstract(actx, state);
      if (start === null) throw new Error('no start');
      const g = explore(actx, start);
      const plan = planSafe(g);
      expect(plan.win.win[g.start]).toBe(true);
      const { policy } = plan.ssp;
      expect(policyReachesGoalSurely(g, policy, g.start)).toBe(true);
      for (const s of policyReachable(g, policy, g.start)) {
        if (g.goal[s] === true) continue;
        const a = g.actions[s]?.[policy[s] ?? -1];
        expect(a?.safe).toBe(true);
        if (plan.clean.win[s] === true && a?.strip !== true) expect(a?.hitsReady).toBe(false);
        if (plan.held.win[s] === true && a?.strip !== true) expect(a?.hitsHeld).toBe(false);
        expect(plan.win.win[s]).toBe(true);
      }
      const use = evaluatePolicy(g, policy, g.start);
      expect(use.operations).toBeCloseTo(plan.ssp.operations[g.start] ?? NaN, 6);
      expect(use.prisms).toBeCloseTo(plan.ssp.prisms[g.start] ?? NaN, 6);
      const prismSum = Object.entries(use.materials)
        .filter(([k]) => ALL_PRISMS.includes(k))
        .reduce((n, [, v]) => n + v, 0);
      expect(prismSum).toBeCloseTo(use.prisms, 6);
      expect((use.materials.cube ?? 0) + (use.materials.occultist ?? 0)).toBeCloseTo(use.operations, 6);
    });
  }
});

describe('value iteration against the v1 sweeps', () => {
  // The lazy sweeps skip only work that cannot change a value, so values,
  // policies and expected use equal v1's bit for bit, not just closely.
  it('gives the same search and evaluation on random MDPs, bit for bit', () => {
    const rng = makeRng(9001);
    let solved = 0;
    for (let n = 0; n < 300; n++) {
      const m = randomMdp(rng, rng.int(2, 40));
      const allowed = almostSureWinning(m, (_, a) => a.safe).actions;
      const ssp = lexicographicSsp(m, allowed);
      expect(ssp).toEqual(referenceLexicographicSsp(m, allowed));
      for (let start = 0; start < m.goal.length; start++) {
        if ((ssp.policy[start] ?? -1) < 0) continue;
        expect(evaluatePolicy(m, ssp.policy, start)).toEqual(referenceEvaluatePolicy(m, ssp.policy, start));
        solved++;
      }
    }
    expect(solved).toBeGreaterThan(500);
  });

  it('evaluates several costs in one pass as it evaluates each alone', () => {
    const rng = makeRng(77);
    for (let n = 0; n < 100; n++) {
      const m = randomMdp(rng, rng.int(2, 30));
      const { policy } = lexicographicSsp(m, almostSureWinning(m, (_, a) => a.safe).actions);
      const costs = [
        { name: 'operations', cost: (a: MdpAction) => a.operations },
        { name: 'prisms', cost: (a: MdpAction) => a.prisms },
        { name: 'cube', cost: (a: MdpAction) => a.materials.cube ?? 0 },
      ];
      const together = policyValuesOf(m, policy, costs);
      costs.forEach((c, i) => expect(together[i]).toEqual(policyValues(m, policy, c.cost, c.name)));
    }
  });

  it('refuses a negative cost', () => {
    const m = mdp([false, true], [[act([[1, 1]])], []]);
    expect(() => policyValues(m, [0, -1], () => -1)).toThrow(/negative/);
  });

  for (const c of [CASES.pants, CASES.junkBoots]) {
    it(`gives the v1 safe search on the ${c.name}, bit for bit`, () => {
      const available = ALL_PRISMS.filter((p) => isPrismAvailable(c.inventory, p));
      const actx = buildContext(ctxWith(), c.state, c.target, available);
      const start = toAbstract(actx, c.state);
      if (start === null) throw new Error('no start');
      const g = explore(actx, start);
      const plan = planSafe(g);
      expect(plan.ssp).toEqual(referenceLexicographicSsp(g, plan.allowed));
      expect(evaluatePolicy(g, plan.ssp.policy, g.start)).toEqual(referenceEvaluatePolicy(g, plan.ssp.policy, g.start));
    });
  }
});
