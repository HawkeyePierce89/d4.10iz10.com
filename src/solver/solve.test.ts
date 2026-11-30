import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS, POSSIBILITY_ASSUMPTIONS, alternativeValue } from '../rules/assumptions.ts';
import { checkItemState } from '../rules/state.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { isPrismAvailable, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { analyzeAction, type ActionAnalysis } from '../rules/actions.ts';
import { makeRng } from '../test/prng.ts';
import { actionKey, buildContext, toAbstract, type AbstractState } from './abstract.ts';
import { ExplorationCapError, GraphExplorer } from './explore.ts';
import { ALL_CASES, ALL_PROBES, CASES, PRISM, PROBES } from './regressionCases.ts';
import { ESTIMATE_ASSUMPTIONS, EXPENSIVE_ROUTE_OPERATIONS, checkDependence, costWarningFor, needsDependenceCheck, prismShortfalls, profileSolve, smallestSets, solve, SOLVE_PHASES, type SolveOptions } from './solve.ts';
import { recipe, syntheticIndex, THING } from './testData.ts';
import { planSafe, policyUse } from './cost.ts';
import { riskyPolicyUse } from './risky.ts';
import { toExpectedMaterials } from './steps.ts';
import { compileStrategy, listAction, MAX_LIST_ITEMS, MAX_LIST_LINES, resolveAbstractAction, selectStrategy, strategyLines, strategyShape, truncateStrategy } from './strategy.ts';
import { optimalPolicy } from './testPolicy.ts';
import { concreteAction } from './testStrategyWalk.ts';
import type { ExpectedMaterials, ListAction, SolveResult, Strategy } from './types.ts';

const NO_PRISMS: PrismInventory = Object.fromEntries(gameIndex.prisms.map((p) => [p.id, 0]));
const PROTECTOR = prismId("Protector's Tuning Prism");

function run(state: ItemState, t: Target, inventory: PrismInventory = {}, overrides: Partial<Assumptions> = {}, options: SolveOptions = {}): SolveResult {
  return solve(state, t, { ...DEFAULT_ASSUMPTIONS, ...overrides }, inventory, options);
}

/** Every case action of every item of the list. */
function listActions(list: Strategy | null): ListAction[] {
  return (list?.items ?? []).flatMap((it) => it.cases.map((c) => c.action));
}

/** What the list says on the starting item, with the item it comes from and the rules layer's analysis of it on the concrete item. */
function startAction(r: SolveResult, state: ItemState, t: Target): { action: ListAction; item: number; analysis: ActionAnalysis } {
  if (r.strategy === null) throw new Error('no list');
  const choice = listAction(r.strategy, state);
  if (choice === null || choice.kind !== 'do') throw new Error('the list says nothing on the starting item');
  const ctx = { index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS };
  const analysis = analyzeAction(ctx, state, t, concreteAction(ctx, state, choice.action, makeRng(1)));
  if (analysis === null) throw new Error('the list names an illegal action on the starting item');
  return { action: choice.action, item: choice.item, analysis };
}

/** What the route is: verdict, materials, the list and the alternative. Warnings are left out. */
function routeOf(r: SolveResult): unknown {
  return {
    verdict: r.verdict,
    materials: r.materials,
    successChance: r.successChance,
    strategy: r.strategy,
    shape: r.shape,
    alternative: r.alternative,
    prismsToFarm: r.prismsToFarm,
    farmOptions: r.farmOptions,
  };
}

// A Legendary Axe with the Occultist slot on a kept row: the only safe
// route rerolls Life on Kill, the one Protector's row that is not kept or
// enchanted, with Protector's prisms until Maximum Life comes up.
const SLOT_TAKEN = item('Axe', ['Strength', 'Life On Hit+ench', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary');
const SLOT_TAKEN_TARGET = target('Strength', 'Life On Hit', 'Maximum Life');

// Two kept rows and two rows to change on a Legendary Axe: no safe route.
const TWO_KEPT = item('Axe', ['Strength', 'Life On Hit', 'Fire Damage Multiplier', 'Life on Kill'], 'legendary');
const TWO_KEPT_TARGET = target('Strength', 'Life On Hit', 'Weapon Damage', 'Maximum Life');

describe('verdict: done', () => {
  it('is reported when the target is met, with nothing to do', () => {
    const r = run(item('Axe', ['Strength', 'Weapon Damage']), target('Strength', 'Weapon Damage'));
    expect(r.verdict).toBe('done');
    expect(r.strategy).toBeNull();
    expect(r.materials).toBeNull();
    expect(r.successChance).toBe(1);
    expect(r.estimates).toBe(false);
    expect(r.dependsOn).toEqual([]);
  });
});

describe('verdict: impossible', () => {
  it('gives the target check reasons', () => {
    const r = run(item('Axe', ['Strength', 'Life On Hit']), target('Strength', 'Weapon Damage', 'Weapon Damage'));
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([{ kind: 'duplicateTarget', affix: 'Weapon Damage' }]);
    expect(r.strategy).toBeNull();
    expect(r.estimates).toBe(false);
  });

  it('rejects an inconsistent item', () => {
    const state = item('Axe', ['Strength', 'Strength']);
    const r = run(state, target('Weapon Damage'));
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([{ kind: 'invalidItem', problems: checkItemState(gameIndex, state) }]);
  });

  it('is reported when no legal action sequence reaches the goal', () => {
    // No Cube recipe applies to a Legendary item, and the Occultist slot is on the kept row.
    const index = syntheticIndex(['P1'], [{ name: 'X', prisms: ['P1'] }, { name: 'J' }, { name: 'T' }], [recipe('addAffix', null, 4)]);
    const state: ItemState = { itemType: THING, rarity: 'legendary', rows: item(THING, ['X+ench', 'J']).rows };
    const r = run(state, target('X', 'T'), {}, {}, { index });
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([{ kind: 'unreachable' }]);
  });

  it('marks a family conflict as depending on the families assumption', () => {
    const t = target('Life On Hit', 'Life on Kill');
    const r = run(item('Axe', ['Strength']), t);
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([expect.objectContaining({ kind: 'familyConflict', assumption: 'families' })]);
    expect(r.dependsOn).toContain('families');
    expect(run(item('Axe', ['Strength']), t, {}, { families: false }).verdict).not.toBe('impossible');
  });
});

describe('verdict: safe', () => {
  it('prints a safe route with materials and estimates', () => {
    const state = item('Axe', ['Strength', 'Life On Hit']);
    const t = target('Strength', 'Weapon Damage', 'Maximum Life');
    const r = run(state, t);
    expect(r.verdict).toBe('safe');
    expect(r.successChance).toBe(1);
    expect(startAction(r, state, t).analysis.safe).toBe(true);
    expect(r.strategy?.items.every((it) => it.risk === null)).toBe(true);
    expect(r.materials?.operations).toBeGreaterThan(0);
    expect((r.materials?.cube ?? 0) + (r.materials?.occultist ?? 0)).toBeCloseTo(r.materials?.operations ?? NaN, 6);
    const prismSum = Object.values(r.materials?.byPrism ?? {}).reduce((n, v) => n + v, 0);
    expect(prismSum).toBeCloseTo(r.materials?.prisms ?? NaN, 6);
    expect(r.estimates).toBe(true);
    expect(r.estimateAssumptions).toEqual(ESTIMATE_ASSUMPTIONS);
    expect(r.strategy?.items.length).toBeGreaterThan(0);
    expect(r.alternative).toBeNull();
    expect(r.prismsToFarm).toEqual([]);
  });

  it('names Cube actions by recipe and prism only', () => {
    const r = run(SLOT_TAKEN, SLOT_TAKEN_TARGET);
    expect(r.verdict).toBe('safe');
    const actions = listActions(r.strategy);
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) {
      if (action.kind === 'cube') expect(Object.keys(action).sort()).toEqual(['kind', 'operation', 'prism', 'recipe']);
    }
  });

  it('never lets an item of the route change a kept row', () => {
    const r = run(SLOT_TAKEN, SLOT_TAKEN_TARGET);
    for (const it of r.strategy?.items ?? []) expect(it.risk).toBeNull();
    // Strength and the enchanted Life On Hit are kept: the first action works on the other two rows only.
    const first = startAction(r, SLOT_TAKEN, SLOT_TAKEN_TARGET).analysis;
    expect(first.keptHits).toEqual([]);
    for (const row of first.sourceRows) expect([2, 3]).toContain(row);
  });
});

describe('verdict: safe if you farm a prism', () => {
  it('names the prism to farm and prints the at-hand risky route separately', () => {
    const r = run(SLOT_TAKEN, SLOT_TAKEN_TARGET, NO_PRISMS);
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual([PROTECTOR]);
    expect(r.farmOptions).toEqual([[PROTECTOR]]);
    expect(r.strategy?.items.every((it) => it.risk === null)).toBe(true);
    expect(r.materials?.byPrism[PROTECTOR]).toBeGreaterThan(0);
    // The main list uses the prism to farm; the alternative only what is at hand (no prism at all).
    expect(r.strategy?.items.some((it) => it.cases.some((c) => c.action.kind === 'cube' && c.action.prism === PROTECTOR))).toBe(true);
    const alt = r.alternative;
    if (alt === null) throw new Error('no at-hand alternative');
    expect(alt.successChance).toBeGreaterThan(0);
    expect(alt.successChance).toBeLessThan(1);
    expect(alt.materials.byPrism).toEqual({});
    for (const it of alt.strategy.items) for (const c of it.cases) expect(c.action.kind === 'cube' ? c.action.prism : null).toBeNull();
    expect(alt.strategy.items.some((it) => it.risk !== null)).toBe(true);
  });

  // Remove Affix with P2 is the only safe way to strip J, and with P3 the only
  // one to strip K. Both must go to make room for T and Z, and an add can
  // bring either back.
  const index = syntheticIndex(
    ['P1', 'P2', 'P3'],
    [{ name: 'X', prisms: ['P1'] }, { name: 'J', prisms: ['P1', 'P2'] }, { name: 'K', prisms: ['P1', 'P3'] }, { name: 'T' }, { name: 'Z' }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', null, 4), recipe('removeAffix', 'P1', 4), recipe('removeAffix', 'P2', 4), recipe('removeAffix', 'P3', 4), recipe('addAffix', null)],
  );
  const state = item(THING, ['X', 'J', 'K', 'Y+ench']);
  const t = target('X', 'T', 'Z', 'Y');

  it('picks the smallest set of missing prisms: a pair when no single prism works', () => {
    const r = run(state, t, { P2: 0, P3: 0 }, {}, { index });
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual(['P2', 'P3']);
    expect(r.farmOptions).toEqual([['P2', 'P3']]);
  });

  it('picks a single prism when one is enough', () => {
    // P2 is at hand; of the missing P1 and P3, only P3 completes the safe route.
    const r = run(state, t, { P1: 0, P3: 0 }, {}, { index });
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual(['P3']);
    expect(r.farmOptions).toEqual([['P3']]);
  });

  it('is safe when the prisms are at hand', () => {
    expect(run(state, t, { P1: 0 }, {}, { index }).verdict).toBe('safe');
  });
});

describe('exploration with the prisms at hand first', () => {
  // A alone strips J and adds T or J, which is safe in 4 states. The missing
  // B rerolls J into the B-only K and L, which only the full graph explores.
  const index = syntheticIndex(
    ['A', 'B'],
    [{ name: 'X' }, { name: 'J', prisms: ['A', 'B'] }, { name: 'T', prisms: ['A'] }, { name: 'K', prisms: ['B'] }, { name: 'L', prisms: ['B'], category: 2 }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'A'), recipe('addAffix', 'A'), recipe('chaoticReroll', 'B')],
  );
  const state = item(THING, ['X', 'J', 'Y+ench']);
  const t = target('X', 'T', 'Y');

  it('finds a safe route under a cap that the graph with every prism exceeds', () => {
    const cap = 4;
    expect(() => run(state, t, {}, {}, { index, cap, checkDependence: false })).toThrow(ExplorationCapError);
    const r = run(state, t, { B: 0 }, {}, { index, cap });
    expect(r.verdict).toBe('safe');
    expect(routeOf(r)).toEqual(routeOf(run(state, t, { B: 0 }, {}, { index })));
  });
});

describe('exploration through safe actions first', () => {
  const sizes = (state: ItemState, t: Target): { safe: number; all: number } => {
    const all = gameIndex.prisms.map((p) => p.id);
    const actx = buildContext({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, state, t, all);
    const start = toAbstract(actx, state);
    const ex = new GraphExplorer(actx, start);
    return { safe: ex.graph((a) => a.safe).states.length, all: ex.graph().states.length };
  };

  it('finds a safe route under a cap that the graph with the unsafe actions exceeds', () => {
    const { safe, all } = sizes(SLOT_TAKEN, SLOT_TAKEN_TARGET);
    expect(safe).toBeLessThan(all);
    const r = run(SLOT_TAKEN, SLOT_TAKEN_TARGET, {}, {}, { cap: safe, checkDependence: false });
    expect(r.verdict).toBe('safe');
    expect(routeOf(r)).toEqual(routeOf(run(SLOT_TAKEN, SLOT_TAKEN_TARGET, {}, {}, { checkDependence: false })));
  });

  it('extends the graph with the unsafe actions when no route is safe', () => {
    const { all } = sizes(TWO_KEPT, TWO_KEPT_TARGET);
    const r = run(TWO_KEPT, TWO_KEPT_TARGET, {}, {}, { cap: all, checkDependence: false });
    expect(r.verdict).toBe('risky');
    expect(() => run(TWO_KEPT, TWO_KEPT_TARGET, {}, {}, { cap: all - 1, checkDependence: false })).toThrow(ExplorationCapError);
  });
});

describe('phase profile', () => {
  it('gives the result of a solve without the dependence check and a time per phase', () => {
    for (const [state, t, inventory] of [
      [SLOT_TAKEN, SLOT_TAKEN_TARGET, {}],
      [TWO_KEPT, TWO_KEPT_TARGET, {}],
      [CASES.axeEnchantedNoAdept.state, CASES.axeEnchantedNoAdept.target, CASES.axeEnchantedNoAdept.inventory],
    ] as const) {
      const { result, phases } = profileSolve(state, t, DEFAULT_ASSUMPTIONS, inventory);
      expect(result).toEqual(run(state, t, inventory, {}, { checkDependence: false }));
      expect(Object.keys(phases).sort()).toEqual([...SOLVE_PHASES].sort());
      for (const p of SOLVE_PHASES) expect(phases[p]).toBeGreaterThanOrEqual(0);
    }
  });
});

// Two missing prisms that each complete the route alone. The Occultist slot
// is taken by a kept row, so only the Cube can change J.
const FARM_TARGET = target('X', 'T', 'Y');
const SAFE_FARM = {
  // A strips J (then Add Affix until T comes); B rerolls J straight into T or Z: B is cheaper.
  index: syntheticIndex(
    ['A', 'B'],
    [{ name: 'X' }, { name: 'J', prisms: ['A', 'B'] }, { name: 'T', prisms: ['B'] }, { name: 'Z', prisms: ['A', 'B'] }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'A'), recipe('focusedReroll', 'B'), recipe('addAffix', null)],
  ),
  state: item(THING, ['X', 'J', 'Y+ench']),
};
const RISKY_FARM = {
  // No safe route: both removals can hit X. A picks among three rows, B among two: A is likelier to succeed.
  index: syntheticIndex(
    ['A', 'B', 'C'],
    [{ name: 'X', prisms: ['A', 'B'] }, { name: 'J', prisms: ['A', 'B'] }, { name: 'K', prisms: ['A'] }, { name: 'T', prisms: ['C'] }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'A'), recipe('removeAffix', 'B'), recipe('addAffix', 'C')],
  ),
  state: item(THING, ['X', 'J', 'K', 'Y+ench']),
};

describe('ranking of the prism sets to farm', () => {
  const only = (index: typeof SAFE_FARM.index, s: ItemState, prism: string): SolveResult =>
    run(s, FARM_TARGET, { A: 0, B: 0, [prism]: 1 }, {}, { index, checkDependence: false });

  it('recommends the cheapest safe set and lists the others after it', () => {
    const { index, state: s } = SAFE_FARM;
    const a = only(index, s, 'A');
    const b = only(index, s, 'B');
    expect([a.verdict, b.verdict]).toEqual(['safe', 'safe']);
    expect(b.materials?.operations).toBeLessThan(a.materials?.operations ?? 0);
    const r = run(s, FARM_TARGET, { A: 0, B: 0 }, {}, { index, checkDependence: false });
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual(['B']);
    expect(r.farmOptions).toEqual([['B'], ['A']]);
    expect(r.materials?.operations).toBeCloseTo(b.materials?.operations ?? 0, 9);
  });

  it('recommends the risky set with the best chance of success', () => {
    const { index, state: s } = RISKY_FARM;
    const a = only(index, s, 'A');
    const b = only(index, s, 'B');
    expect([a.verdict, b.verdict]).toEqual(['risky', 'risky']);
    expect(a.successChance).toBeCloseTo(2 / 3, 9);
    expect(b.successChance).toBeCloseTo(1 / 2, 9);
    const r = run(s, FARM_TARGET, { A: 0, B: 0, C: 1 }, {}, { index, checkDependence: false });
    expect(r.verdict).toBe('risky');
    expect(r.prismsToFarm).toEqual(['A']);
    expect(r.farmOptions).toEqual([['A'], ['B']]);
    expect(r.successChance).toBeCloseTo(2 / 3, 9);
  });
});

describe('verdict: risky', () => {
  it('prints the route as a list with its risks, naming the kept affixes it can hit', () => {
    const r = run(TWO_KEPT, TWO_KEPT_TARGET);
    expect(r.verdict).toBe('risky');
    expect(r.alternative).toBeNull();
    expect(r.successChance).toBeGreaterThan(0);
    expect(r.successChance).toBeLessThan(1);
    const list = r.strategy;
    if (list === null) throw new Error('no list');
    // The items' loss chances add up to the route's.
    expect(list.items.reduce((sum, it) => sum + (it.risk?.lossChance ?? 0), 0)).toBeCloseTo(1 - r.successChance, 6);
    // Some item can hit a kept row, and its mark says which and how likely.
    const risky = list.items.filter((it) => it.risk !== null);
    expect(risky.length).toBeGreaterThan(0);
    for (const it of risky) {
      expect(it.risk?.lossChance).toBeGreaterThan(0);
      expect(it.risk?.affixes.length).toBeGreaterThan(0);
      for (const affix of it.risk?.affixes ?? []) expect(TWO_KEPT_TARGET.affixes).toContain(affix);
    }
    // The first action's hits, from the rules layer, are named by its item's mark.
    const first = startAction(r, TWO_KEPT, TWO_KEPT_TARGET);
    for (const h of first.analysis.keptHits) expect(list.items[first.item]?.risk?.affixes).toContain(TWO_KEPT.rows[h.row]?.affix);
  });

  it('names the prism a risky route needs when nothing works without it', () => {
    // Remove Affix with P1 can hit the GA row; nothing else changes the item.
    const index = syntheticIndex(
      ['P1'],
      [{ name: 'X', prisms: ['P1'] }, { name: 'J', prisms: ['P1'] }, { name: 'K' }, { name: 'T' }, { name: 'Y', category: 1 }],
      [recipe('removeAffix', 'P1'), recipe('addAffix', null)],
    );
    const state = item(THING, ['X', 'J', 'Y+ench', 'K']);
    const t = target('X', 'T', 'Y');
    const atHand = run(state, t, {}, {}, { index });
    expect(atHand.verdict).toBe('risky');
    expect(atHand.prismsToFarm).toEqual([]);
    const r = run(state, t, { P1: 0 }, {}, { index });
    expect(r.verdict).toBe('risky');
    expect(r.prismsToFarm).toEqual(['P1']);
    expect(r.strategy).toEqual(atHand.strategy);
  });
});

describe('the printed route', () => {
  const named = [...ALL_CASES, ...ALL_PROBES];
  // One solve per case and probe, without the dependence check.
  const results = new Map<string, SolveResult>();
  const result = (c: (typeof named)[number]): SolveResult => {
    let r = results.get(c.name);
    if (r === undefined) {
      r = run(c.state, c.target, c.inventory, {}, { checkDependence: false });
      results.set(c.name, r);
    }
    return r;
  };

  it(
    'is a list for every verdict that has a route, and none for done or impossible',
    () => {
      for (const c of named) {
        const r = result(c);
        const routed = r.verdict === 'safe' || r.verdict === 'safeNeedsPrisms' || r.verdict === 'risky';
        if (!routed) {
          expect(r.strategy, c.name).toBeNull();
          expect(r.shape, c.name).toEqual([]);
          continue;
        }
        const list = r.strategy;
        if (list === null) throw new Error(`${c.name}: no list`);
        expect(list.items.length, c.name).toBeGreaterThan(0);
        expect(list.items.length, c.name).toBeLessThanOrEqual(MAX_LIST_ITEMS);
        expect(strategyLines(list), c.name).toBeLessThanOrEqual(MAX_LIST_LINES);
        // The shape is the full list's: as long as the printed one plus what was left out.
        expect(r.shape.length, c.name).toBe(list.items.length + list.omittedItems);
        // Every printed item but the last is whole (only a cut first item loses cases).
        expect(r.shape.slice(0, list.items.length - 1), c.name).toEqual(strategyShape(list).slice(0, -1));
        if (r.verdict !== 'safeNeedsPrisms') expect(r.alternative, c.name).toBeNull();
      }
      for (const [s, t] of [
        [item('Axe', ['Strength', 'Weapon Damage']), target('Strength', 'Weapon Damage')],
        [CASES.amulet.state, CASES.amulet.target],
      ] as const) {
        const r = run(s, t, {}, {}, { checkDependence: false });
        expect(['done', 'impossible']).toContain(r.verdict);
        expect([r.strategy, r.shape, r.alternative]).toEqual([null, [], null]);
      }
    },
    120_000,
  );

  it(
    'has the figures of its own policy, from the selection on π*',
    () => {
      for (const c of [CASES.boots, CASES.axeEnchantedNoAdept, CASES.pants, CASES.junkBoots, PROBES.pantsNoPrisms]) {
        const r = result(c);
        const p = optimalPolicy(c);
        if (p === null) throw new Error(`${c.name}: no route`);
        const plan = p.risky === null ? { kind: 'safe' as const, plan: planSafe(p.g) } : { kind: 'risky' as const, plan: p.risky };
        const sel = selectStrategy({ g: p.g, policy: p.policy, plan, concreteStart: p.state });
        expect(r.strategy, c.name).toEqual(sel.truncated);
        expect(r.shape, c.name).toEqual(strategyShape(sel.strategy));
        expect(r.materials, c.name).toEqual(toExpectedMaterials(sel.operations, sel.prisms, sel.materials));
        expect(r.successChance, c.name).toBe(sel.successChance);
        expect(r.prismShortfalls, c.name).toEqual(prismShortfalls(c.inventory, r.materials as ExpectedMaterials));
        // The policy's own evaluation, from scratch.
        const own =
          plan.kind === 'risky'
            ? riskyPolicyUse(plan.plan, sel.policy, p.g.start)
            : { ...policyUse(p.g, sel.policy, p.g.start).at(p.g.start), successChance: 1 };
        expect(r.materials?.operations, c.name).toBeCloseTo(own.operations, 9);
        expect(r.successChance, c.name).toBeCloseTo(own.successChance, 12);
        // The list's items add up to the route's figures.
        const list = r.strategy as Strategy;
        if (list.omittedItems === 0) {
          expect(list.items.reduce((n, it) => n + it.expectedOperations, 0), c.name).toBeCloseTo(own.operations, 6);
          expect(list.items.reduce((n, it) => n + (it.risk?.lossChance ?? 0), 0), c.name).toBeCloseTo(1 - own.successChance, 6);
        }
        // On the starting item the list says the printed policy's first action.
        const first = p.g.analyses[p.g.start]?.[sel.policy[p.g.start] ?? -1];
        if (first === undefined) throw new Error(`${c.name}: no first action`);
        const choice = listAction(list, c.state);
        if (choice === null || choice.kind !== 'do') throw new Error(`${c.name}: the list says nothing on the start`);
        expect(resolveAbstractAction(p.g.context, p.g.states[p.g.start] as AbstractState, choice.action), c.name).toBe(actionKey(first.action));
      }
    },
    120_000,
  );

  it('prints π* itself with a budget of 1', () => {
    for (const c of [CASES.boots, CASES.junkBoots, CASES.pants]) {
      const r = run(c.state, c.target, c.inventory, {}, { checkDependence: false, strategyBudget: 1 });
      const p = optimalPolicy(c);
      if (p === null) throw new Error(`${c.name}: no route`);
      expect(r.strategy, c.name).toEqual(truncateStrategy(compileStrategy(p.g, p.policy, p.g.start, p.state)));
    }
  });

  it('gives the at-hand alternative of a safe-if-you-farm result its own figures', () => {
    const c = CASES.axeEnchantedNoAdept;
    const r = result(c);
    expect(r.verdict).toBe('safeNeedsPrisms');
    const alt = r.alternative;
    if (alt === null) throw new Error('no alternative');
    // The same as the risky result of the inventory without the missing prisms to farm.
    const atHand = run(c.state, c.target, { ...c.inventory, ...Object.fromEntries(r.prismsToFarm.map((p) => [p, 0])) }, {}, { checkDependence: false });
    if (atHand.verdict === 'risky') {
      expect(alt.strategy).toEqual(atHand.strategy);
      expect(alt.successChance).toBe(atHand.successChance);
      expect(alt.materials).toEqual(atHand.materials);
    }
    expect(alt.successChance).toBeGreaterThan(0);
    expect(alt.successChance).toBeLessThan(1);
  });

  it('survives structured cloning, with its omission counts', () => {
    for (const c of named) {
      const r = result(c);
      expect(structuredClone(r), c.name).toEqual(r);
    }
  });
});

describe('prism inventory', () => {
  it('treats a count of 1 exactly like a blank count', () => {
    for (const [state, t] of [
      [SLOT_TAKEN, SLOT_TAKEN_TARGET],
      [TWO_KEPT, TWO_KEPT_TARGET],
    ] as const) {
      const one = run(state, t, { ...NO_PRISMS, [PROTECTOR]: 1 });
      const blank = run(state, t, { ...NO_PRISMS, [PROTECTOR]: null });
      expect(routeOf(one)).toEqual(routeOf(blank));
      expect(one.dependsOn).toEqual(blank.dependsOn);
    }
  });

  it('warns, without changing the verdict, when a count is below the expected consumption', () => {
    // Case 1's boots use about six Adept's prisms.
    const c = CASES.boots;
    const adept = prismId("Adept's Tuning Prism");
    const one = run(c.state, c.target, { [adept]: 1 });
    const expected = one.materials?.byPrism[adept] ?? 0;
    expect(expected).toBeGreaterThan(1);
    expect(one.verdict).toBe('safe');
    expect(one.prismShortfalls).toEqual([{ prism: adept, expected, count: 1 }]);
    expect(routeOf(one)).toEqual(routeOf(run(c.state, c.target, { [adept]: null })));
    expect(run(c.state, c.target, { [adept]: null }).prismShortfalls).toEqual([]);
    expect(run(c.state, c.target, { [adept]: 99 }).prismShortfalls).toEqual([]);
  });

  it('computes shortfalls only for entered counts', () => {
    const materials = { operations: 3, prisms: 3, cube: 3, occultist: 0, byPrism: { a: 2, b: 1, c: 0.5 } };
    expect(prismShortfalls({ a: 1, b: null, c: 1 }, materials)).toEqual([{ prism: 'a', expected: 2, count: 1 }]);
  });
});

describe('dependence on assumptions', () => {
  const cases: [string, ItemState, Target, PrismInventory][] = [
    ['safe Axe', item('Axe', ['Strength', 'Life On Hit']), target('Strength', 'Weapon Damage', 'Maximum Life'), {}],
    // Kept Strength in the slot: without prisms, a Chaotic Reroll of the other rows is safe, and where it may land decides the next step.
    ['Axe without prisms', item('Axe', ['Strength+ench', 'Critical Strike Damage Multiplier', 'Fire Damage Multiplier']), target('Strength', 'All Damage Multiplier'), NO_PRISMS],
    ['risky Axe', TWO_KEPT, TWO_KEPT_TARGET, {}],
  ];
  for (const [name, state, t, inventory] of cases) {
    it(`lists exactly the assumptions whose alternative changes the verdict or the list's shape (${name})`, () => {
      const r = run(state, t, inventory);
      const expected = POSSIBILITY_ASSUMPTIONS.filter((id) => {
        const alt = run(state, t, inventory, { [id]: alternativeValue(id, DEFAULT_ASSUMPTIONS[id]) }, { checkDependence: false });
        return alt.verdict !== r.verdict || JSON.stringify(alt.shape) !== JSON.stringify(r.shape);
      });
      expect(r.dependsOn).toEqual(expected);
    });
  }

  it('detects a chaoticDestination dependence', () => {
    const r = run(cases[1]?.[1] as ItemState, cases[1]?.[2] as Target, NO_PRISMS);
    expect(r.dependsOn).toContain('chaoticDestination');
  });

  it('keeps the result and marks the rule as a dependence when the alternative re-solve fails', () => {
    // At this cap the main solve fits, but `families: false` explores more states and hits the cap.
    const c = CASES.axe;
    const cap = 29;
    expect(() => run(c.state, c.target, c.inventory, { families: false }, { checkDependence: false, cap })).toThrow(ExplorationCapError);
    const r = run(c.state, c.target, c.inventory, {}, { cap });
    expect(r.verdict).toBe(run(c.state, c.target, c.inventory, {}, { checkDependence: false }).verdict);
    expect(r.dependsOn).toContain('families');
  });

  it('skips the check on request', () => {
    const r = run(TWO_KEPT, TWO_KEPT_TARGET, {}, {}, { checkDependence: false });
    expect(r.dependsOn).toEqual([]);
    expect(r.dependenceChecked).toBe(false);
  });

  it('gives the same result without the check, apart from the dependence fields', () => {
    for (const [, state, t, inventory] of cases) {
      const on = run(state, t, inventory);
      const off = run(state, t, inventory, {}, { checkDependence: false });
      expect(on.dependenceChecked).toBe(true);
      expect({ ...off, dependsOn: on.dependsOn, dependenceChecked: true }).toEqual(on);
    }
  });

  it('runs as a separate check against a main result with the same answer as solve', () => {
    const c = CASES.axe;
    for (const [state, t, inventory, overrides] of [
      ...cases.map(([, s, tt, inv]) => [s, tt, inv, {}] as const),
      [item('Axe', ['Strength']), target('Life On Hit', 'Life on Kill'), {}, {}] as const,
      [c.state, c.target, c.inventory, { families: false }] as const,
    ]) {
      const assumptions = { ...DEFAULT_ASSUMPTIONS, ...overrides };
      const off = solve(state, t, assumptions, inventory, { checkDependence: false });
      const main = { verdict: off.verdict, shape: off.shape };
      expect(checkDependence(state, t, assumptions, inventory, main)).toEqual(solve(state, t, assumptions, inventory).dependsOn);
    }
  });

  it('flips on a changed shape alone', () => {
    const c = CASES.boots;
    const main = run(c.state, c.target, c.inventory, {}, { checkDependence: false });
    expect(main.shape.length).toBeGreaterThan(0);
    // With its own shape the boots depend on `families` only: the other alternative keeps the verdict and the list.
    expect(checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { verdict: main.verdict, shape: main.shape })).toEqual(['families']);
    // Same verdict, one item more, one item less, or the items swapped: every alternative now differs.
    const shapes = [[...main.shape, main.shape[0] as string], main.shape.slice(1), [...main.shape].reverse()];
    for (const shape of shapes) {
      if (JSON.stringify(shape) === JSON.stringify(main.shape)) continue;
      expect(checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { verdict: main.verdict, shape })).toEqual([...POSSIBILITY_ASSUMPTIONS]);
    }
  });

  it('compares against the main result it is given', () => {
    const [, state, t, inventory] = cases[0] ?? [];
    if (state === undefined || t === undefined || inventory === undefined) throw new Error('no case');
    // A main result no alternative can give depends on every possibility assumption.
    expect(checkDependence(state, t, DEFAULT_ASSUMPTIONS, inventory, { verdict: 'risky', shape: [] })).toEqual([...POSSIBILITY_ASSUMPTIONS]);
  });

  it('keeps the cap and marks the rule as a dependence when the alternative hits it', () => {
    const c = CASES.axe;
    const main = run(c.state, c.target, c.inventory, {}, { checkDependence: false });
    expect(checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { verdict: main.verdict, shape: main.shape }, { cap: 29 })).toContain('families');
  });
});

describe('dependenceChecked', () => {
  it('is true without the check when there is no alternative to check', () => {
    const done = run(item('Axe', ['Strength', 'Weapon Damage']), target('Strength', 'Weapon Damage'), {}, {}, { checkDependence: false });
    expect(done.verdict).toBe('done');
    expect(done.dependenceChecked).toBe(true);
    const invalid = run(item('Axe', ['Strength', 'Strength']), target('Weapon Damage'), {}, {}, { checkDependence: false });
    expect(invalid.verdict).toBe('impossible');
    expect(invalid.dependenceChecked).toBe(true);
  });

  it('is false without the check for an impossible verdict an assumption can change', () => {
    const r = run(item('Axe', ['Strength']), target('Life On Hit', 'Life on Kill'), {}, {}, { checkDependence: false });
    expect(r.verdict).toBe('impossible');
    expect(r.dependsOn).toEqual([]);
    expect(r.dependenceChecked).toBe(false);
    expect(needsDependenceCheck(r)).toBe(true);
  });

  it('is true for every verdict with the check on', () => {
    expect(run(item('Axe', ['Strength']), target('Life On Hit', 'Life on Kill')).dependenceChecked).toBe(true);
    expect(run(TWO_KEPT, TWO_KEPT_TARGET).dependenceChecked).toBe(true);
  });

  it('matches the profile solve', () => {
    const { result } = profileSolve(TWO_KEPT, TWO_KEPT_TARGET, DEFAULT_ASSUMPTIONS, {});
    expect(result.dependenceChecked).toBe(false);
  });
});

describe('cost warning', () => {
  const TIMEOUT_MS = 120_000;

  it('is set only above the threshold, the default or a given one', () => {
    const cheaper = [{ prism: PROTECTOR, operations: 10 }];
    expect(costWarningFor(EXPENSIVE_ROUTE_OPERATIONS, cheaper)).toBeNull();
    expect(costWarningFor(EXPENSIVE_ROUTE_OPERATIONS + 0.5, cheaper)).toEqual({ operations: EXPENSIVE_ROUTE_OPERATIONS + 0.5, cheaperWith: cheaper });
    expect(costWarningFor(20, cheaper, 20)).toBeNull();
    expect(costWarningFor(20.5, cheaper, 20)).toEqual({ operations: 20.5, cheaperWith: cheaper });
  });

  // No real input reaches EXPENSIVE_ROUTE_OPERATIONS under the kept-row
  // model, so the warning is exercised on safe inputs with a lowered
  // threshold. Case 1's boots without Adept's prisms: safe at hand, about 38
  // operations; Adept's alone brings it to about 9 (the route with every
  // prism at hand). Case 2's axe with every prism at zero: safe at hand,
  // about 2 operations; Adept's (1) and Aggressive (about 1.6) each make it cheaper.
  const bootsNoAdept = { ...CASES.boots, inventory: { [PRISM.adept]: 0 } };
  const axeNoPrisms = { ...CASES.axe, inventory: NO_PRISMS };
  const LOW = 5;
  const lowered = (extra: SolveOptions = {}): SolveOptions => ({ checkDependence: false, expensiveRouteOperations: LOW, ...extra });

  it('warns on a safe route above a lowered threshold, keeps the safe verdict and names the prisms that make it cheaper, best first', () => {
    for (const c of [bootsNoAdept, axeNoPrisms]) {
      const r = run(c.state, c.target, c.inventory, {}, lowered({ expensiveRouteOperations: c === axeNoPrisms ? 1.5 : LOW }));
      expect(r.verdict, c.name).toBe('safe');
      const operations = r.materials?.operations ?? 0;
      expect(r.costWarning?.operations, c.name).toBe(operations);
      const cheaper = r.costWarning?.cheaperWith ?? [];
      expect(cheaper.length, c.name).toBeGreaterThan(0);
      for (const [i, x] of cheaper.entries()) {
        expect(r.prismsToFarm).not.toContain(x.prism);
        expect(isPrismAvailable(c.inventory, x.prism)).toBe(false);
        expect(x.operations).toBeLessThan(operations);
        if (i > 0) expect(x.operations).toBeGreaterThanOrEqual(cheaper[i - 1]?.operations ?? 0);
      }

      // The best prism's estimate is the safe route's with that prism at hand.
      const best = cheaper[0];
      if (best === undefined) throw new Error('no cheaper prism');
      const withBest = run(c.state, c.target, { ...c.inventory, [best.prism]: 1 }, {}, { checkDependence: false });
      expect(withBest.verdict).toBe('safe');
      expect(withBest.materials?.operations).toBeCloseTo(best.operations, 6);

      // The default threshold does not warn on it; the route is the same.
      const plain = run(c.state, c.target, c.inventory, {}, { checkDependence: false });
      expect(plain.costWarning).toBeNull();
      expect(routeOf(plain)).toEqual(routeOf(r));
    }
    expect(run(axeNoPrisms.state, axeNoPrisms.target, axeNoPrisms.inventory, {}, lowered({ expensiveRouteOperations: 1.5 })).costWarning?.cheaperWith?.map((x) => x.prism)).toEqual([
      PRISM.adept,
      PRISM.aggressive,
    ]);
  });

  it('is absent at or below the threshold', () => {
    const c = bootsNoAdept;
    const r = run(c.state, c.target, c.inventory, {}, lowered());
    const operations = r.materials?.operations ?? 0;
    expect(run(c.state, c.target, c.inventory, {}, lowered({ expensiveRouteOperations: operations })).costWarning).toBeNull();
    expect(run(c.state, c.target, c.inventory, {}, lowered({ expensiveRouteOperations: operations * (1 - 1e-6) })).costWarning).not.toBeNull();
  });

  it('names no prism when none at zero makes the route cheaper', () => {
    // Case 1's boots with their own inventory: no prism is at zero, so there is no candidate.
    const c = CASES.boots;
    const r = run(c.state, c.target, c.inventory, {}, lowered());
    expect(r.verdict).toBe('safe');
    expect(r.costWarning).toEqual({ operations: r.materials?.operations, cheaperWith: [] });
  });

  it(
    'is absent for every regression case and probe, each with its own inventory, at the default threshold (AC7)',
    () => {
      for (const c of [...ALL_CASES, ...ALL_PROBES]) {
        const r = run(c.state, c.target, c.inventory, {}, { checkDependence: false });
        expect(r.costWarning, c.name).toBeNull();
        expect(r.materials?.operations ?? 0, c.name).toBeLessThan(EXPENSIVE_ROUTE_OPERATIONS);
      }
    },
    TIMEOUT_MS,
  );

  it('marks the cheaper prisms as not evaluated when the graph with every prism exceeds the state cap', () => {
    // Case 1's boots without Protector's prisms: safe at hand (about 10
    // operations), and Protector's opens safe states the prisms at hand never reach.
    const c = { ...CASES.boots, inventory: { [PRISM.protector]: 0 } };
    const all = gameIndex.prisms.map((p) => p.id);
    const actx = buildContext({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, c.state, c.target, all);
    const ex = new GraphExplorer(actx, toAbstract(actx, c.state));
    const atHand = ex.graph((a) => a.safe && (a.prism === null || isPrismAvailable(c.inventory, a.prism))).states.length;
    expect(ex.graph((a) => a.safe).states.length).toBeGreaterThan(atHand);
    const full = run(c.state, c.target, c.inventory, {}, lowered());
    expect(full.costWarning?.cheaperWith?.length ?? 0).toBeGreaterThan(0);
    const capped = run(c.state, c.target, c.inventory, {}, lowered({ cap: atHand }));
    expect(routeOf(capped)).toEqual(routeOf(full));
    expect(capped.costWarning).toEqual({ operations: full.costWarning?.operations, cheaperWith: null });
  });

  it('is computed for a safe-if-you-farm route too', () => {
    // Case 1's boots with every prism at zero: safe if you farm, about 10 operations.
    const c = CASES.boots;
    const r = run(c.state, c.target, NO_PRISMS, {}, lowered());
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.costWarning?.operations).toBe(r.materials?.operations);
    for (const x of r.costWarning?.cheaperWith ?? []) expect(r.prismsToFarm).not.toContain(x.prism);
  });

  it('is null for every verdict but safe and safe if you farm, even at threshold 0', () => {
    const zero: SolveOptions = { checkDependence: false, expensiveRouteOperations: 0 };
    expect(run(TWO_KEPT, TWO_KEPT_TARGET, {}, {}, zero).costWarning).toBeNull();
    expect(run(CASES.amulet.state, CASES.amulet.target, {}, {}, zero).costWarning).toBeNull();
    expect(run(item('Boots', ['Movement Speed']), target('Movement Speed'), {}, {}, zero).costWarning).toBeNull();
  });
});

describe('smallest sets', () => {
  it('tries singles, then pairs, and returns every passing set of the smallest size', () => {
    const tried: string[] = [];
    const found = smallestSets(['a', 'b', 'c'], (set) => {
      tried.push(set.join(''));
      return set.includes('c') && set.length >= 2 ? set.length : null;
    });
    expect(found.map((f) => f.set)).toEqual([
      ['a', 'c'],
      ['b', 'c'],
    ]);
    expect(tried).toEqual(['a', 'b', 'c', 'ab', 'ac', 'bc']);
    expect(smallestSets(['a'], () => null)).toEqual([]);
  });
});
