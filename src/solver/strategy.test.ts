import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { ctxWith, item, target } from '../rules/testUtil.ts';
import type { ItemState, Target } from '../rules/types.ts';
import { actionKey, buildContext, toAbstract, type AbstractState } from './abstract.ts';
import { policyOccupation, policyUse, policyValuesOf } from './cost.ts';
import { explore, type ExploredGraph } from './explore.ts';
import { FAIL } from './mdp.ts';
import { ALL_CASES, ALL_PROBES, CASES, type RegressionCase } from './regressionCases.ts';
import type { RiskyMdpAction } from './risky.ts';
import {
  abstractItem,
  compileStrategy,
  evalCondition,
  itemLines,
  listAction,
  MAX_LIST_ITEMS,
  MAX_LIST_LINES,
  negateCondition,
  policyWalk,
  resolveAbstractAction,
  strategyLines,
  truncateStrategy,
} from './strategy.ts';
import { recipe, syntheticIndex, THING } from './testData.ts';
import { act, mdp } from './testMdp.ts';
import { optimalPolicy, type OptimalPolicy } from './testPolicy.ts';
import type { ListAction, ListCase, ListCondition, ListItem, Strategy } from './types.ts';

const count = (affixes: string[], rows: 'unlocked' | 'item', min: number, max: number | null): ListCondition => ({
  kind: 'count',
  affixes,
  rows,
  min,
  max,
  group: 'specific',
  prism: null,
  named: [],
});
const cube = (recipeId: string): ListAction => ({ kind: 'cube', recipe: recipeId, operation: 'removeAffix', prism: null });
const listItem = (done: ListCondition, cases: ListCase[]): ListItem => ({
  done,
  cases,
  appliesTo: [],
  shownAffixes: [],
  count: null,
  expectedOperations: 0,
  reachChance: 1,
  risk: null,
  exception: cases.some((c) => c.exception),
  guarded: false,
});
const plainCase = (action: ListAction, when: ListCondition | null = null, exception = false): ListCase => ({ when, action, aim: [], exception });
const strategyOf = (items: ListItem[], goal: string[] = ['Goal']): Strategy => ({ goal, items, plain: items.every((i) => !i.exception), omittedItems: 0, omittedLines: 0, omittedCases: 0 });

const ring = (rows: string[]): ItemState => item('Ring', rows);

describe('the interpreter', () => {
  it('evaluates every kind of condition on an item', () => {
    const it4 = ring(['Strength', 'Maximum Life+ench', 'Life on Kill', 'Fire Resistance']);
    const two = ring(['Strength', 'Life on Kill']);
    expect(evalCondition(count(['Strength', 'Maximum Life'], 'unlocked', 1, null), it4)).toBe(true);
    expect(evalCondition(count(['Strength', 'Maximum Life'], 'unlocked', 2, null), it4)).toBe(false);
    expect(evalCondition(count(['Strength', 'Maximum Life'], 'item', 2, 2), it4)).toBe(true);
    expect(evalCondition(count(['Armor'], 'item', 0, 0), it4)).toBe(true);
    expect(evalCondition({ kind: 'locked', affixes: ['Maximum Life'], named: [] }, it4)).toBe(true);
    expect(evalCondition({ kind: 'locked', affixes: ['Strength'], named: [] }, it4)).toBe(false);
    expect(evalCondition({ kind: 'slotFree' }, it4)).toBe(false);
    expect(evalCondition({ kind: 'slotFree' }, two)).toBe(true);
    expect(evalCondition({ kind: 'notFull' }, it4)).toBe(false);
    expect(evalCondition({ kind: 'notFull' }, two)).toBe(true);
    expect(evalCondition({ kind: 'all', of: [] }, two)).toBe(true);
    expect(evalCondition({ kind: 'any', of: [] }, two)).toBe(false);
    expect(evalCondition({ kind: 'all', of: [{ kind: 'notFull' }, { kind: 'slotFree' }] }, two)).toBe(true);
    expect(evalCondition({ kind: 'any', of: [{ kind: 'notFull' }, { kind: 'slotFree' }] }, it4)).toBe(false);
    expect(evalCondition({ kind: 'not', of: { kind: 'notFull' } }, it4)).toBe(true);
  });

  it('negates a condition without changing what it says', () => {
    const items = [ring([]), ring(['Strength']), ring(['Strength', 'Maximum Life+ench', 'Life on Kill', 'Fire Resistance']), ring(['Strength', 'Maximum Life'])];
    const conditions: ListCondition[] = [
      count(['Strength', 'Maximum Life'], 'item', 1, null),
      count(['Strength', 'Maximum Life'], 'unlocked', 0, 1),
      count(['Strength'], 'item', 1, 1),
      { kind: 'all', of: [{ kind: 'notFull' }, count(['Strength'], 'unlocked', 1, null)] },
      { kind: 'any', of: [{ kind: 'slotFree' }, { kind: 'locked', affixes: ['Maximum Life'], named: [] }] },
      { kind: 'not', of: { kind: 'slotFree' } },
    ];
    for (const c of conditions) for (const x of items) expect(evalCondition(negateCondition(c), x)).toBe(!evalCondition(c, x));
    expect(negateCondition(count(['Strength'], 'unlocked', 1, null))).toMatchObject({ kind: 'count', min: 0, max: 0 });
    expect(negateCondition(count(['Strength'], 'unlocked', 0, 2))).toMatchObject({ kind: 'count', min: 3, max: null });
  });

  it('takes the first item that is not done, then its first case that holds', () => {
    const list = strategyOf([
      listItem(count(['Strength'], 'unlocked', 0, 0), [plainCase(cube('remove'))]),
      listItem({ kind: 'not', of: { kind: 'notFull' } }, [plainCase(cube('focused'), count(['Armor'], 'unlocked', 1, null), true), plainCase(cube('add'))]),
    ]);
    expect(listAction(list, ring(['Strength', 'Armor']))).toEqual({ kind: 'do', item: 0, case: 0, action: cube('remove') });
    expect(listAction(list, ring(['Armor']))).toEqual({ kind: 'do', item: 1, case: 0, action: cube('focused') });
    expect(listAction(list, ring(['Life on Kill']))).toEqual({ kind: 'do', item: 1, case: 1, action: cube('add') });
    expect(listAction(list, ring(['Armor', 'Life on Kill', 'Maximum Life', 'Fire Resistance']))).toEqual({ kind: 'none' });
    expect(listAction(list, ring(['Goal', 'Strength']))).toBeNull();
    const noCase = strategyOf([listItem({ kind: 'any', of: [] }, [plainCase(cube('x'), { kind: 'any', of: [] })])]);
    expect(listAction(noCase, ring(['Strength']))).toEqual({ kind: 'none' });
  });

  it('reads an abstract state like any concrete item it stands for', () => {
    const t = target('Critical Strike Chance', 'Cooldown Reduction');
    const actx = buildContext(ctxWith(), ring(['Fire Resistance']), t, []);
    const fireClass = actx.tokens[actx.tokenOf.get('Fire Resistance') as number]?.members ?? [];
    expect(fireClass.length).toBeGreaterThan(1);
    const other = fireClass.find((m) => m !== 'Fire Resistance') as string;
    const conditions: ListCondition[] = [count([...fireClass], 'unlocked', 1, null), count([...fireClass], 'item', 0, 0), count(['Critical Strike Chance'], 'item', 1, null), { kind: 'notFull' }];
    for (const rows of [['Fire Resistance'], [other], ['Critical Strike Chance+ench', other], ['Strength']]) {
      const concrete = ring(rows);
      const abstract = abstractItem(actx, toAbstract(actx, concrete));
      for (const c of conditions) expect(evalCondition(c, abstract)).toBe(evalCondition(c, concrete));
    }
  });
});

describe('the occupation measure', () => {
  it('counts the expected visits of a policy, self-loops folded in', () => {
    // 0: 0.5 stay, 0.5 to 1. 1: 0.25 back to 0, 0.5 goal (2), 0.25 FAIL.
    const m = mdp(
      [false, false, true],
      [
        [
          act([
            [0, 0.5],
            [1, 0.5],
          ]),
        ],
        [
          act([
            [0, 0.25],
            [2, 0.5],
            [FAIL, 0.25],
          ]),
        ],
        [],
      ],
    );
    const x = policyOccupation(m, [0, 0, -1], 0);
    expect(x[0]).toBeCloseTo(8 / 3, 9);
    expect(x[1]).toBeCloseTo(4 / 3, 9);
    expect(x[2]).toBeCloseTo(2 / 3, 9);
  });

  it('gives a non-goal state where the policy stops the chance the route ends there', () => {
    // 0: 0.5 to goal (1), 0.25 to 2 (no action there), 0.25 stay.
    const m = mdp(
      [false, true, false],
      [
        [
          act([
            [1, 0.5],
            [2, 0.25],
            [0, 0.25],
          ]),
        ],
        [],
        [act([[1, 1]])],
      ],
    );
    const x = policyOccupation(m, [0, -1, -1], 0);
    expect(x[0]).toBeCloseTo(4 / 3, 9);
    expect(x[1]).toBeCloseTo(2 / 3, 9);
    expect(x[2]).toBeCloseTo(1 / 3, 9);
  });

  it('refuses a policy that only repeats a state', () => {
    const m = mdp([false, true], [[act([[0, 1]])], []]);
    expect(() => policyOccupation(m, [0, -1], 0)).toThrow(/only repeats/);
  });
});

// --- π* of the regression cases and probes ------------------------------------

// Not cached: a risky case's explored graph is large.
function policyOf(c: RegressionCase): OptimalPolicy | null {
  return optimalPolicy(c);
}

/** Every non-goal state the policy reaches and acts on, with the action key it takes. */
function decisions(g: ExploredGraph, policy: readonly number[]): { state: AbstractState; key: string }[] {
  const out: { state: AbstractState; key: string }[] = [];
  for (const s of policyWalk(g, policy, g.start)) {
    const a = g.goal[s] === true ? undefined : g.analyses[s]?.[policy[s] ?? -1];
    if (a !== undefined) out.push({ state: g.states[s] as AbstractState, key: actionKey(a.action) });
  }
  return out;
}

/** The list induces the policy at every state it reaches, and says nothing at the goal states it reaches. */
function expectInduces(g: ExploredGraph, policy: readonly number[], list: Strategy): void {
  for (const { state, key } of decisions(g, policy)) {
    const r = listAction(list, abstractItem(g.context, state));
    expect(r?.kind).toBe('do');
    if (r?.kind === 'do') expect(resolveAbstractAction(g.context, state, r.action)).toBe(key);
  }
  for (const s of policyWalk(g, policy, g.start)) if (g.goal[s] === true) expect(listAction(list, abstractItem(g.context, g.states[s] as AbstractState))).toBeNull();
}

/** The policy's own expected operations and loss chance from the start. */
function policyFigures(p: OptimalPolicy): { operations: number; loss: number } {
  if (p.risky === null) return { operations: policyUse(p.g, p.policy, p.g.start).at(p.g.start).operations, loss: 0 };
  const [operations, loss] = policyValuesOf(p.risky.costMdp, p.risky.policy, [
    { name: 'operations', cost: (a) => a.operations },
    { name: 'loss', cost: (a) => (a as RiskyMdpAction).loss },
  ]) as [Float64Array, Float64Array];
  return { operations: operations[p.g.start] as number, loss: loss[p.g.start] as number };
}

const close = (x: number, y: number): boolean => Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x), Math.abs(y));

describe('compiling π* of every regression case and probe', () => {
  for (const c of [...ALL_CASES, ...ALL_PROBES]) {
    it(c.name, () => {
      const p = policyOf(c);
      if (p === null) {
        expect(['3 rare amulet', '7 two skill ranks']).toContain(c.name);
        return;
      }
      const list = compileStrategy(p.g, p.policy, p.g.start, p.state);
      expect(list.items.length).toBeGreaterThan(0);
      expect(list.goal).toEqual(c.target.affixes);
      expect(list.omittedItems).toBe(0);
      expect(list.omittedLines).toBe(0);
      expect(list.plain).toBe(list.items.every((i) => !i.exception));
      expectInduces(p.g, p.policy, list);

      // The figures are the policy's own.
      const own = policyFigures(p);
      const operations = list.items.reduce((n, i) => n + i.expectedOperations, 0);
      const loss = list.items.reduce((n, i) => n + (i.risk?.lossChance ?? 0), 0);
      expect(close(operations, own.operations), `operations ${operations} vs ${own.operations}`).toBe(true);
      expect(close(loss, own.loss), `loss ${loss} vs ${own.loss}`).toBe(true);
      if (p.kind === 'safe') expect(list.items.every((i) => i.risk === null)).toBe(true);
      else expect(list.items.some((i) => i.risk !== null && i.risk.affixes.length > 0)).toBe(true);
      for (const i of list.items) {
        expect(i.reachChance).toBeGreaterThan(0);
        expect(i.reachChance).toBeLessThanOrEqual(1 + 1e-9);
        expect(i.expectedOperations).toBeGreaterThan(0);
        expect(i.cases.length).toBeGreaterThan(0);
        expect(i.cases[i.cases.length - 1]?.when).toBeNull();
        if (i.count !== null) expect(i.count).toBeGreaterThanOrEqual(1);
      }
      // The start state's item is reached surely.
      expect(list.items.some((i) => close(i.reachChance, 1))).toBe(true);

      // The plain data survives the worker boundary.
      expect(structuredClone(list)).toEqual(list);
    });
  }

  it('is deterministic: the same input gives the same list, from a fresh exploration too', () => {
    const p = policyOf(CASES.junkBoots) as OptimalPolicy;
    const first = compileStrategy(p.g, p.policy, p.g.start, p.state);
    expect(compileStrategy(p.g, p.policy, p.g.start, p.state)).toEqual(first);
    const fresh = optimalPolicy(CASES.junkBoots) as OptimalPolicy;
    expect(compileStrategy(fresh.g, fresh.policy, fresh.g.start, fresh.state)).toEqual(first);
  });

  it('names the starting item’s unwanted rows and states the boots’ route as plain rules', () => {
    const p = policyOf(CASES.boots) as OptimalPolicy;
    const list = compileStrategy(p.g, p.policy, p.g.start, p.state);
    expect(list.plain).toBe(true);
    const first = list.items[0] as ListItem;
    expect(first.cases[0]?.action).toMatchObject({ kind: 'cube', operation: 'removeAffix' });
    expect(first.appliesTo).toEqual(['Life Regeneration']);
    expect(first.count).toBe(1);
    expect(first.done).toMatchObject({ kind: 'count', group: 'unwanted', max: 0, named: ['Life Regeneration'] });
    // An add with its repair folded in: the reroll first used after the add, as a case of the add.
    const folded = list.items.find((i) => i.cases.length === 2 && i.cases[1]?.action.kind === 'cube' && i.cases[1].action.operation === 'addAffix');
    expect(folded?.cases[0]?.action).toMatchObject({ kind: 'cube', operation: 'focusedReroll' });
    expect(folded?.cases[0]?.exception).toBe(false);
    expect(folded?.cases[1]?.aim.length).toBeGreaterThan(0);
  });
});

// --- Hand-built policies on synthetic data ---------------------------------------

function syntheticGraph(state: ItemState, t: Target, index: ReturnType<typeof syntheticIndex>): ExploredGraph {
  const actx = buildContext({ index, assumptions: DEFAULT_ASSUMPTIONS }, state, t, index.prisms.map((p) => p.id));
  return explore(actx, toAbstract(actx, state));
}

/** A policy choosing, per state, the action with the key `choose` names (by the state's token names). */
function handPolicy(g: ExploredGraph, choose: (names: { live: string[]; locked: string | null }) => string | null): number[] {
  const name = (t: number): string => g.context.tokens[t]?.members[0] ?? '';
  return g.states.map((s, i) => {
    if (g.goal[i] === true) return -1;
    const key = choose({ live: s.live.map(name), locked: s.enchanted === null ? null : name(s.enchanted) });
    if (key === null) return -1;
    const k = (g.analyses[i] ?? []).findIndex((a) => actionKey(a.action) === key);
    if (k < 0) throw new Error(`no action ${key} at ${g.keys[i]}`);
    return k;
  });
}

describe('exception cases', () => {
  // T is wanted; J1 and J2 are unwanted classes the same prism matches.
  const index = syntheticIndex(
    ['P'],
    [
      { name: 'T', prisms: ['P'] },
      { name: 'J1', prisms: ['P'], category: 1 },
      { name: 'J2', prisms: ['P'], category: 2 },
    ],
    [recipe('removeAffix', 'P'), recipe('focusedReroll', 'P'), recipe('addAffix', 'P')],
  );
  const start: ItemState = { itemType: THING, rarity: 'nonLegendary', rows: [{ affix: 'J1', enchanted: false }, { affix: 'J2', enchanted: false }] };
  const g = syntheticGraph(start, target('T'), index);
  const keyOf = (names: string[]): string => names.join(',');

  it('appear exactly where the policy tells two states apart that no rule does', () => {
    // On J1 alone the policy adds, on J2 alone it rerolls; every rule's
    // natural condition holds on both, so no rule order states it.
    const policy = handPolicy(g, ({ live }) => {
      const k = keyOf(live);
      if (k === 'J1,J2') return 'c:removeAffix_P';
      if (k === 'J1' || k === '') return 'c:addAffix_P';
      if (k === 'J2') return 'c:focusedReroll_P';
      return null;
    });
    const list = compileStrategy(g, policy, g.start, start);
    expectInduces(g, policy, list);
    expect(list.plain).toBe(false);
    const exceptional: string[] = [];
    for (const { state } of decisions(g, policy)) {
      const r = listAction(list, abstractItem(g.context, state));
      if (r?.kind === 'do' && list.items[r.item]?.cases[r.case]?.exception === true) exceptional.push(keyOf(abstractItem(g.context, state).rows.map((x) => x.affix)));
    }
    expect(exceptional.sort()).toEqual(['J1', 'J2']);
  });

  it('do not appear when rules state the policy', () => {
    const policy = handPolicy(g, ({ live }) => (live.some((a) => a.startsWith('J')) ? 'c:removeAffix_P' : 'c:addAffix_P'));
    const list = compileStrategy(g, policy, g.start, start);
    expectInduces(g, policy, list);
    expect(list.plain).toBe(true);
    expect(list.items.map((i) => i.cases.map((c) => c.action))).toEqual([[{ kind: 'cube', recipe: 'removeAffix_P', operation: 'removeAffix', prism: 'P' }], [{ kind: 'cube', recipe: 'addAffix_P', operation: 'addAffix', prism: 'P' }]]);
    // An add can roll J1 or J2 again, so the removals do not have a fixed count.
    expect(list.items[0]?.count).toBeNull();
    expect(list.items[0]?.appliesTo).toEqual(['J1', 'J2']);
    expect(list.items[1]?.cases[0]?.aim).toEqual(['T']);
    expect(list.items[1]?.count).toBeNull();
  });
});

describe('the size caps', () => {
  // Sixteen unwanted classes and no prisms: the policy removes or adds by a hash
  // of the state, so only exceptions state it.
  const junk = Array.from({ length: 16 }, (_, i) => `J${i + 1}`);
  const index = syntheticIndex([], [{ name: 'T' }, ...junk.map((name, i) => ({ name, category: i + 1 }))], [recipe('removeAffix', null), recipe('addAffix', null)]);
  const start: ItemState = { itemType: THING, rarity: 'nonLegendary', rows: ['J1', 'J2', 'J3'].map((affix) => ({ affix, enchanted: false })) };
  const g = syntheticGraph(start, target('T'), index);
  const hash = (s: string): number => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 1_000_003, 7);
  const policy = handPolicy(g, ({ live, locked }) => {
    if (locked !== null) return null; // never reached: the policy does not use the Occultist
    if (live.length === 0) return 'c:addAffix_none';
    if (live.length === 4) return 'c:removeAffix_none';
    return hash(live.join(',')) % 2 === 0 ? 'c:removeAffix_none' : 'c:addAffix_none';
  });
  const full = compileStrategy(g, policy, g.start, start);

  it('a long list states the policy through many exceptions under few items', () => {
    expectInduces(g, policy, full);
    expect(full.items.length).toBeLessThanOrEqual(4);
    expect(strategyLines(full)).toBeGreaterThan(MAX_LIST_LINES);
  });

  it('the line cap keeps whole leading items and counts what it leaves out', () => {
    const cut = truncateStrategy(full);
    const lines = strategyLines(cut);
    expect(lines).toBeLessThanOrEqual(MAX_LIST_LINES);
    expect(cut.items.length).toBeGreaterThan(0);
    expect(cut.omittedItems).toBe(full.items.length - cut.items.length);
    expect(cut.omittedLines).toBe(strategyLines(full) - lines);
    expect(cut.omittedLines).toBeGreaterThan(0);
    // Whole items kept, except a first item longer than the cap, which keeps
    // its first exception cases and its own action.
    cut.items.forEach((it, i) => {
      const original = full.items[i] as ListItem;
      if (itemLines(original) <= MAX_LIST_LINES) {
        expect(it).toEqual(original);
        return;
      }
      expect(i).toBe(0);
      let exceptions = 0;
      expect(it.cases).toEqual(original.cases.filter((c) => !c.exception || ++exceptions < MAX_LIST_LINES));
    });
  });

  it('a first item longer than the line cap keeps its first cases up to the cap', () => {
    const cases = [...Array.from({ length: 100 }, (_, i) => plainCase(cube(`e${i}`), count([`J${i}`], 'unlocked', 1, null), true)), plainCase(cube('own'))];
    const big = strategyOf([listItem({ kind: 'any', of: [] }, cases), listItem({ kind: 'any', of: [] }, [plainCase(cube('next'))])]);
    expect(strategyLines(big)).toBe(102);
    const cut = truncateStrategy(big);
    expect(cut.items.length).toBe(1);
    expect(strategyLines(cut)).toBe(MAX_LIST_LINES);
    expect(cut.items[0]?.cases).toEqual(cases.slice(0, MAX_LIST_LINES - 1).concat([cases[100] as ListCase]));
    expect(cut.omittedItems).toBe(1);
    expect(cut.omittedLines).toBe(102 - MAX_LIST_LINES);
    expect(cut.omittedCases).toBe(100 - (MAX_LIST_LINES - 1));
  });

  it('a cut first item keeps the case it chooses on the starting item', () => {
    const cases = [...Array.from({ length: 100 }, (_, i) => plainCase(cube(`e${i}`), count([`J${i}`], 'unlocked', 1, null), true)), plainCase(cube('own'))];
    const big = strategyOf([listItem({ kind: 'any', of: [] }, cases), listItem({ kind: 'any', of: [] }, [plainCase(cube('next'))])]);
    const at = (affix: string): ItemState => ring([affix]);
    // The start chooses exception 90, past the cap: it takes the last kept exception's place.
    const start = at('J90');
    const cut = truncateStrategy(big, start);
    expect(strategyLines(cut)).toBe(MAX_LIST_LINES);
    expect(cut.items[0]?.cases).toEqual([...cases.slice(0, MAX_LIST_LINES - 2), cases[90] as ListCase, cases[100] as ListCase]);
    const action = (list: Strategy) => {
      const choice = listAction(list, start);
      return choice?.kind === 'do' ? choice.action : choice;
    };
    expect(action(cut)).toEqual(cube('e90'));
    expect(action(big)).toEqual(cube('e90'));
    expect([cut.omittedItems, cut.omittedLines, cut.omittedCases]).toEqual([1, 102 - MAX_LIST_LINES, 100 - (MAX_LIST_LINES - 1)]);
    // A start whose case is already shown, or that the item's own action answers, cuts as without a start.
    expect(truncateStrategy(big, at('J3'))).toEqual(truncateStrategy(big));
    expect(truncateStrategy(big, at('Other'))).toEqual(truncateStrategy(big));
  });

  it('the cut list always reaches the item the starting item needs', () => {
    const exceptions = (tag: string, n: number) => Array.from({ length: n }, (_, i) => plainCase(cube(`${tag}${i}`), count([`${tag}${i}`], 'unlocked', 1, null), true));
    const at = (affix: string): ItemState => ring([affix]);
    const action = (list: Strategy, start: ItemState) => {
      const choice = listAction(list, start);
      return choice?.kind === 'do' ? choice.action : choice;
    };
    // Items 1 and 2 are done on the start (no Skip on it), item 1 longer than the cap; the start needs item 3's case 70.
    const skipped: ListCondition = { kind: 'not', of: count(['Skip'], 'unlocked', 1, null) };
    const first = listItem(skipped, [...exceptions('A', 100), plainCase(cube('a'))]);
    const second = listItem(skipped, [...exceptions('B', 30), plainCase(cube('b'))]);
    const third = listItem({ kind: 'any', of: [] }, [...exceptions('C', 100), plainCase(cube('c'))]);
    const big = strategyOf([first, second, third, listItem({ kind: 'any', of: [] }, [plainCase(cube('d'))])]);
    const start = at('C70');
    const cut = truncateStrategy(big, start);
    expect(action(cut, start)).toEqual(cube('C70'));
    expect(action(big, start)).toEqual(cube('C70'));
    expect(cut.items).toHaveLength(3);
    expect(strategyLines(cut)).toBe(MAX_LIST_LINES);
    // Item 1 keeps what leaves a line for item 2 and two for item 3 (its own and the case the start needs).
    expect(cut.items[0]?.cases).toEqual([...first.cases.slice(0, MAX_LIST_LINES - 4), first.cases[100] as ListCase]);
    expect(cut.items[1]?.cases).toEqual([second.cases[30] as ListCase]);
    expect(cut.items[2]?.cases).toEqual([third.cases[70] as ListCase, third.cases[100] as ListCase]);
    expect(cut.omittedItems).toBe(1);
    expect(cut.omittedLines).toBe(strategyLines(big) - MAX_LIST_LINES);
    expect(cut.omittedCases).toBe(230 - (MAX_LIST_LINES - 3));
    // Without a start, or where the start needs item 1, only item 1 is shown, cut as before.
    expect(truncateStrategy(big).items).toHaveLength(1);
    expect(truncateStrategy(big, ring(['Skip'])).items).toHaveLength(1);
    // Whole items that fit before the needed one are kept whole.
    const short = strategyOf([listItem(skipped, [...exceptions('A', 10), plainCase(cube('a'))]), second, third]);
    const shortCut = truncateStrategy(short, start);
    expect(shortCut.items.slice(0, 2)).toEqual(short.items.slice(0, 2));
    expect(action(shortCut, start)).toEqual(cube('C70'));
    expect(strategyLines(shortCut)).toBe(MAX_LIST_LINES);
  });

  it('the item cap keeps the first items and counts the rest', () => {
    const many = strategyOf(Array.from({ length: MAX_LIST_ITEMS + 5 }, (_, i) => listItem({ kind: 'any', of: [] }, [plainCase(cube(`r${i}`))])));
    const cut = truncateStrategy(many);
    expect(cut.items).toEqual(many.items.slice(0, MAX_LIST_ITEMS));
    expect(cut.omittedItems).toBe(5);
    expect(cut.omittedLines).toBe(5);
    expect(truncateStrategy(cut)).toBe(cut);
    expect(structuredClone(cut)).toEqual(cut);
  });

  it('a list within both caps is returned as it is', () => {
    const p = policyOf(CASES.boots) as OptimalPolicy;
    const list = compileStrategy(p.g, p.policy, p.g.start, p.state);
    expect(truncateStrategy(list)).toBe(list);
  });
});
