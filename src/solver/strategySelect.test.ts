import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { target } from '../rules/testUtil.ts';
import type { ItemState } from '../rules/types.ts';
import { actionKey, buildContext, toAbstract, type AbstractState } from './abstract.ts';
import { planSafe, policyUse } from './cost.ts';
import { GraphExplorer, type ExploredGraph } from './explore.ts';
import { createProgressReporter, type SolveProgress } from './progress.ts';
import { ALL_CASES, ALL_PROBES, CASES } from './regressionCases.ts';
import { riskyPolicyUse } from './risky.ts';
import {
  abstractItem,
  compileStrategy,
  listAction,
  policyWalk,
  resolveAbstractAction,
  selectStrategy,
  STATABLE_COST_MARGIN,
  STRATEGY_SEARCH_BUDGET,
  truncateStrategy,
  type SelectionInput,
  type SelectionOptions,
  type StrategySelection,
} from './strategy.ts';
import { recipe, syntheticIndex, THING } from './testData.ts';
import { RANDOM_SETS, randomInput } from './testExactness.ts';
import { optimalPolicy, type OptimalPolicy } from './testPolicy.ts';
import type { Strategy } from './types.ts';
import { policyReachable, policyReachesGoalSurely } from './winning.ts';

const close = (x: number, y: number, tolerance = 1e-6): boolean => Math.abs(x - y) <= tolerance * Math.max(1, Math.abs(x), Math.abs(y));

function selectionInput(p: OptimalPolicy): SelectionInput {
  return {
    g: p.g,
    policy: p.policy,
    plan: p.risky === null ? { kind: 'safe', plan: planSafe(p.g) } : { kind: 'risky', plan: p.risky },
    concreteStart: p.state,
  };
}

/** The selection, with a progress sink, checked to be the same as without one; the reports are one pass per evaluation in the `strategy` stage. */
function select(input: SelectionInput, options: Omit<SelectionOptions, 'reporter'> = {}): StrategySelection {
  const plain = selectStrategy(input, options);
  const reports: SolveProgress[] = [];
  const watched = selectStrategy(input, { ...options, reporter: createProgressReporter((r) => reports.push(r)) });
  expect(watched).toEqual(plain);
  expect(reports.every((r) => r.stage === 'strategy')).toBe(true);
  expect(reports[0]?.pass).toBeNull();
  expect(reports.slice(1).map((r) => r.pass)).toEqual(Array.from({ length: plain.evaluations }, (_, i) => i + 1));
  return plain;
}

/** π* (or any policy) from the start: its own operations and success chance. */
function figures(input: SelectionInput, policy: readonly number[]): { operations: number; successChance: number } {
  if (input.plan.kind === 'risky') return riskyPolicyUse(input.plan.plan, policy, input.g.start);
  return { operations: policyUse(input.g, policy, input.g.start).at(input.g.start).operations, successChance: 1 };
}

/** The list induces the policy at every state the policy reaches and acts on. */
function expectInduces(g: ExploredGraph, policy: readonly number[], list: Strategy): void {
  for (const s of policyWalk(g, policy, g.start)) {
    const a = g.goal[s] === true ? undefined : g.analyses[s]?.[policy[s] ?? -1];
    const state = g.states[s] as AbstractState;
    const r = listAction(list, abstractItem(g.context, state));
    if (a === undefined) {
      if (g.goal[s] === true) expect(r).toBeNull();
      continue;
    }
    expect(r?.kind).toBe('do');
    if (r?.kind === 'do') expect(resolveAbstractAction(g.context, state, r.action)).toBe(actionKey(a.action));
  }
}

/** The policy's actions at the states it reaches from the start. */
function reached(g: ExploredGraph, policy: readonly number[]): string[] {
  return policyReachable(g, policy, g.start).map((s) => `${s}:${policy[s] ?? -1}`);
}

const exceptionCases = (list: Strategy): number => list.items.reduce((m, it) => m + it.cases.filter((c) => c.exception).length, 0);

/** The invariants of a selection against its π*. */
function expectSelection(input: SelectionInput, sel: StrategySelection, budget = STRATEGY_SEARCH_BUDGET, margin = STATABLE_COST_MARGIN): void {
  const { g } = input;
  const star = figures(input, input.policy);
  expect(sel.evaluations).toBeGreaterThanOrEqual(1);
  expect(sel.evaluations).toBeLessThanOrEqual(budget);
  expectInduces(g, sel.policy, sel.strategy);
  expect(sel.truncated).toEqual(truncateStrategy(sel.strategy));
  expect(structuredClone(sel.strategy)).toEqual(sel.strategy);

  // The figures are the printed route's own, and the list's items add up to them.
  const own = figures(input, sel.policy);
  expect(close(sel.operations, own.operations)).toBe(true);
  expect(close(sel.successChance, own.successChance)).toBe(true);
  expect(close(sel.strategy.items.reduce((m, i) => m + i.expectedOperations, 0), sel.operations)).toBe(true);
  expect(close(sel.strategy.items.reduce((m, i) => m + (i.risk?.lossChance ?? 0), 0), 1 - sel.successChance)).toBe(true);

  // Within the player's priorities.
  expect(sel.operations).toBeLessThanOrEqual((1 + margin) * star.operations * (1 + 1e-9));
  if (input.plan.kind === 'safe') {
    const allowed = input.plan.plan.allowed;
    expect(sel.successChance).toBe(1);
    expect(policyReachesGoalSurely(g, sel.policy, g.start)).toBe(true);
    for (const s of policyReachable(g, sel.policy, g.start)) {
      if (g.goal[s] === true) continue;
      const a = g.actions[s]?.[sel.policy[s] ?? -1];
      expect(a?.safe).toBe(true);
      const strips = (allowed[s] ?? []).length > 0 && (allowed[s] ?? []).every((k) => g.actions[s]?.[k]?.strip === true);
      if (strips) expect(a?.strip).toBe(true);
    }
    expect(sel.strategy.items.every((i) => i.risk === null)).toBe(true);
  } else {
    expect(close(sel.successChance, star.successChance, 1e-9)).toBe(true);
  }

  // Never harder to state than π*.
  const starList = compileStrategy(g, input.policy, g.start, input.concreteStart);
  expect(exceptionCases(sel.strategy)).toBeLessThanOrEqual(exceptionCases(starList));
  if (exceptionCases(sel.strategy) === exceptionCases(starList)) expect(sel.strategy.items.length).toBeLessThanOrEqual(starList.items.length);
}

describe('selecting the printed route of every regression case and probe', () => {
  const routes = [...ALL_CASES, ...ALL_PROBES].filter((c) => !['3 rare amulet', '7 two skill ranks'].includes(c.name));
  for (const c of routes) {
    it(c.name, () => {
      const p = optimalPolicy(c) as OptimalPolicy;
      const input = selectionInput(p);
      const sel = select(input);
      expectSelection(input, sel);

      // With a budget of 1 the printed route is π*.
      const one = select(input, { budget: 1 });
      expect(one.evaluations).toBe(1);
      expect(one.origin).toBe('optimal');
      expect(reached(p.g, one.policy)).toEqual(reached(p.g, p.policy));
      expect(one.strategy).toEqual(compileStrategy(p.g, p.policy, p.g.start, p.state));
    });
  }

  it('prints simpler lists than π* where rules state a route as good', () => {
    // The boots' π* states its route in six items; a rule order states one as fast in four.
    const boots = selectionInput(optimalPolicy(CASES.boots) as OptimalPolicy);
    const sel = selectStrategy(boots);
    expect(sel.origin).toBe('rules');
    expect(sel.strategy.plain).toBe(true);
    expect(sel.strategy.items.length).toBeLessThan(compileStrategy(boots.g, boots.policy, boots.g.start, boots.concreteStart).items.length);
    // Case 6's π* needs exception cases; the printed route needs fewer.
    const junk = selectionInput(optimalPolicy(CASES.junkBoots) as OptimalPolicy);
    expect(exceptionCases(selectStrategy(junk).strategy)).toBeLessThan(exceptionCases(compileStrategy(junk.g, junk.policy, junk.g.start, junk.concreteStart)));
  });

  it('never spends more evaluations than the budget', () => {
    const input = selectionInput(optimalPolicy(CASES.pants) as OptimalPolicy);
    for (const budget of [1, 2, 3, 4, 5, 8]) {
      const sel = select(input, { budget });
      expect(sel.evaluations).toBeLessThanOrEqual(budget);
      expectSelection(input, sel, budget);
    }
  });
});

describe('selecting on seeded random inputs', () => {
  // A sample of the exactness corpus, both sets: the invariants hold wherever
  // a route exists. General slot 5 is left out: its π* is a risky route over
  // every prism, which takes the test helper about 17 s to find.
  const SLOW = new Set(['general 5']);
  for (const set of RANDOM_SETS) {
    for (let slot = 0; slot < 13; slot++) {
      if (SLOW.has(`${set.id} ${slot}`)) continue;
      const seed = set.seedBase + slot;
      it(`${set.id} ${slot} (seed ${seed})`, () => {
        const input = randomInput(set, seed, slot);
        const p = optimalPolicy(input);
        if (p === null) return;
        const sel = selectStrategy(selectionInput(p));
        expectSelection(selectionInput(p), sel);
      });
    }
  }
});

describe('a rule order within the margin', () => {
  // T is wanted; U, J1 and J2 are not. The strip clears the start; then the
  // cheapest route adds through Q on an empty item but rerolls a wrong add
  // through P only on some of the unwanted classes, which no rule tells
  // apart. A rule order (reroll whenever P matches a row) costs 5.7 % more.
  const index = syntheticIndex(
    ['P', 'Q'],
    [
      { name: 'T', prisms: ['P'], category: 1, weight: 4 },
      { name: 'U', prisms: ['P', 'Q'], category: 2, weight: 5 },
      { name: 'J1', prisms: ['P'], category: 3, weight: 4 },
      { name: 'J2', prisms: ['P'], category: 4, weight: 5 },
    ],
    [recipe('removeAffix', null), recipe('focusedReroll', 'P'), recipe('addAffix', 'Q'), recipe('chaoticReroll', 'Q')],
  );
  const start: ItemState = { itemType: THING, rarity: 'nonLegendary', rows: [{ affix: 'J1', enchanted: false }, { affix: 'J2', enchanted: false }] };
  const actx = buildContext({ index, assumptions: DEFAULT_ASSUMPTIONS }, start, target('T'), ['P', 'Q']);
  const g = new GraphExplorer(actx, toAbstract(actx, start)).graph((a) => a.safe && a.action.kind === 'cube');
  const plan = planSafe(g);
  const input: SelectionInput = { g, policy: plan.ssp.policy, plan: { kind: 'safe', plan }, concreteStart: start };
  const starList = compileStrategy(g, plan.ssp.policy, g.start, start);
  const starOperations = plan.ssp.operations[g.start] as number;

  it('is printed where π* needs an exception', () => {
    expect(starList.plain).toBe(false);
    const sel = select(input);
    expectSelection(input, sel);
    expect(sel.origin).toBe('rules');
    expect(sel.strategy.plain).toBe(true);
    expect(sel.operations).toBeGreaterThan(starOperations * (1 + 1e-6));
    expect(sel.operations).toBeLessThanOrEqual(starOperations * (1 + STATABLE_COST_MARGIN));
  });

  it('is not printed beyond the margin: π* is', () => {
    for (const margin of [0, 0.05]) {
      const sel = select(input, { margin });
      expectSelection(input, sel, STRATEGY_SEARCH_BUDGET, margin);
      expect(sel.origin).toBe('optimal');
      expect(sel.strategy).toEqual(starList);
      expect(close(sel.operations, starOperations)).toBe(true);
    }
  });

  it('is not reached with a budget of 1', () => {
    const sel = select(input, { budget: 1 });
    expect(sel.evaluations).toBe(1);
    expect(sel.origin).toBe('optimal');
    expect(sel.strategy).toEqual(starList);
  });
});
