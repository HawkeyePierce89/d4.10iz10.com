import { describe, expect, it } from 'vitest';
import { FAIL, type MdpAction } from './mdp.ts';
import { makeRng } from '../test/prng.ts';
import { act, mdp, randomMdp } from './testMdp.ts';
import { referenceAlmostSureWinning } from './testReference.ts';
import { almostSureWinning, mdpEdges, policyReachable, policyReachesGoalSurely, reachesGoal, reachesGoalByAnyAction, type ActionFilter } from './winning.ts';

const safeOnly = (_: number, a: MdpAction): boolean => a.safe;

describe('almost-sure winning set', () => {
  it('excludes a trap and the actions that can fall into it', () => {
    // 0 --a--> 1 (goal) or 2 (trap, no actions); 0 --b--> 3 --> 1.
    const m = mdp(
      [false, true, false, false],
      [[act([[1, 0.5], [2, 0.5]]), act([[3, 1]])], [], [], [act([[1, 1]])]],
    );
    const w = almostSureWinning(m, safeOnly);
    expect(w.win).toEqual([true, true, false, true]);
    expect(w.actions[0]).toEqual([1]);
    expect(w.actions[2]).toEqual([]);
  });

  it('loses a state whose only way out may fall into a trap', () => {
    const m = mdp([false, true, false], [[act([[1, 0.99], [2, 0.01]])], [], [act([[2, 1]])]]);
    expect(almostSureWinning(m, safeOnly).win).toEqual([false, true, false]);
  });

  it('keeps a state with a self-loop that leaves it with positive probability', () => {
    const m = mdp([false, true], [[act([[0, 0.9], [1, 0.1]])], []]);
    const w = almostSureWinning(m, safeOnly);
    expect(w.win).toEqual([true, true]);
    expect(w.actions[0]).toEqual([0]);
  });

  it('drops a state that can only loop on itself', () => {
    const m = mdp([false, true], [[act([[0, 1]])], []]);
    expect(almostSureWinning(m, safeOnly).win).toEqual([false, true]);
  });

  it('accepts a state already at the goal', () => {
    const m = mdp([true], [[]]);
    const w = almostSureWinning(m, safeOnly);
    expect(w.win).toEqual([true]);
    expect(w.actions).toEqual([[]]);
  });

  it('treats a failure outcome as leaving the set, and respects the action filter', () => {
    const m = mdp([false, true], [[act([[1, 0.9], [FAIL, 0.1]]), act([[1, 1]], { safe: false })], []]);
    expect(almostSureWinning(m, safeOnly).win[0]).toBe(false);
    expect(almostSureWinning(m, () => true).actions[0]).toEqual([1]);
  });

  it('needs several rounds when losing one state makes another lose', () => {
    // 0 -> {1, 3}; 1 -> {2, 4}; 2 -> goal; 4 is a trap; 3 -> goal.
    const m = mdp(
      [false, false, false, false, false, true],
      [[act([[1, 0.5], [3, 0.5]])], [act([[2, 0.5], [4, 0.5]])], [act([[5, 1]])], [act([[5, 1]])], [act([[4, 1]])], []],
    );
    expect(almostSureWinning(m, safeOnly).win).toEqual([false, false, true, true, false, true]);
  });
});

describe('policy checks', () => {
  const m = mdp([false, false, true, false], [[act([[1, 0.5], [2, 0.5]]), act([[3, 1]])], [act([[0, 1]])], [], [act([[3, 1]])]]);

  it('accepts a proper policy', () => {
    expect(policyReachesGoalSurely(m, [0, 0, -1, -1], 0)).toBe(true);
    expect(policyReachable(m, [0, 0, -1, -1], 0)).toEqual([0, 1, 2]);
  });

  it('rejects a policy that can loop forever, fail or stop short', () => {
    expect(policyReachesGoalSurely(m, [1, 0, -1, 0], 0)).toBe(false);
    expect(policyReachesGoalSurely(m, [0, -1, -1, -1], 0)).toBe(false);
    const failing = mdp([false, true], [[act([[1, 0.5], [FAIL, 0.5]])], []]);
    expect(policyReachesGoalSurely(failing, [0, -1], 0)).toBe(false);
  });

  it('computes positive reachability through given actions', () => {
    expect(reachesGoal(m, [[1], [0], [], [0]])).toEqual([false, false, true, false]);
    expect(reachesGoal(m, [[0], [0], [], [0]])).toEqual([true, true, true, false]);
  });
});

describe('worklist fixpoint', () => {
  const filters: readonly [string, ActionFilter][] = [
    ['every action', () => true],
    ['safe', (_, a) => a.safe],
    ['safe, not hitting a held row', (_, a) => a.safe && !a.hitsHeld],
    ['safe, not hitting a ready row', (_, a) => a.safe && !a.hitsReady],
  ];

  it('equals the v1 fixpoint on random MDPs, with and without shared edges', () => {
    const rng = makeRng(4242);
    let lost = 0;
    for (let n = 0; n < 400; n++) {
      const m = randomMdp(rng, rng.int(1, 40));
      const edges = mdpEdges(m);
      for (const [, allowed] of filters) {
        const expected = referenceAlmostSureWinning(m, allowed);
        expect(almostSureWinning(m, allowed)).toEqual(expected);
        expect(almostSureWinning(m, allowed, edges)).toEqual(expected);
        lost += expected.win.filter((w) => !w).length;
      }
      expect(reachesGoalByAnyAction(m, edges)).toEqual(reachesGoal(m, m.actions.map((list) => list.map((_, i) => i))));
    }
    // The samples exercise states leaving the set, not only trivial wins.
    expect(lost).toBeGreaterThan(1000);
  });

  it('equals the v1 fixpoint on the hand-built MDPs above', () => {
    const cases = [
      mdp([false, true, false, false], [[act([[1, 0.5], [2, 0.5]]), act([[3, 1]])], [], [], [act([[1, 1]])]]),
      mdp([false, true, false], [[act([[1, 0.99], [2, 0.01]])], [], [act([[2, 1]])]]),
      mdp([false, true], [[act([[0, 1]])], []]),
      mdp([false, true], [[act([[1, 0.9], [FAIL, 0.1]]), act([[1, 1]], { safe: false })], []]),
      mdp(
        [false, false, false, false, false, true],
        [[act([[1, 0.5], [3, 0.5]])], [act([[2, 0.5], [4, 0.5]])], [act([[5, 1]])], [act([[5, 1]])], [act([[4, 1]])], []],
      ),
    ];
    for (const m of cases) for (const [, allowed] of filters) expect(almostSureWinning(m, allowed)).toEqual(referenceAlmostSureWinning(m, allowed));
  });
});
