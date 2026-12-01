import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS, POSSIBILITY_ASSUMPTIONS, alternativeValue } from '../rules/assumptions.ts';
import { checkItemState } from '../rules/state.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { isPrismAvailable, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { analyzeAction, type ActionAnalysis } from '../rules/actions.ts';
import { buildContext, toAbstract } from './abstract.ts';
import { ExplorationCapError, GraphExplorer } from './explore.ts';
import { MAX_RECIPE_STEPS, recipeShape } from './recipe.ts';
import { ALL_CASES, ALL_PROBES, CASES, PRISM, PROBES } from './regressionCases.ts';
import {
  ESTIMATE_ASSUMPTIONS,
  EXPENSIVE_ROUTE_OPERATIONS,
  NO_RECIPE_SHAPE,
  REFERENCE_MARGIN,
  checkDependence,
  costWarningFor,
  needsDependenceCheck,
  prismShortfalls,
  profileSolve,
  referenceFor,
  smallestSets,
  solve,
  SOLVE_PHASES,
  type SolveOptions,
} from './solve.ts';
import { recipe, syntheticIndex, THING } from './testData.ts';
import type { ExpectedMaterials, Recipe, RecipeCraft, SolveResult } from './types.ts';
import { testTimeout } from './testTimeouts.ts';

const NO_PRISMS: PrismInventory = Object.fromEntries(gameIndex.prisms.map((p) => [p.id, 0]));
const PROTECTOR = prismId("Protector's Tuning Prism");

function run(state: ItemState, t: Target, inventory: PrismInventory = {}, overrides: Partial<Assumptions> = {}, options: SolveOptions = {}): SolveResult {
  return solve(state, t, { ...DEFAULT_ASSUMPTIONS, ...overrides }, inventory, options);
}

/** Every craft of the recipe: each step's own and its repair's. */
function recipeCrafts(r: Recipe | null): RecipeCraft[] {
  return (r?.steps ?? []).flatMap((s) => [s.craft, s.repair?.craft ?? null].filter((c): c is RecipeCraft => c !== null));
}

/**
 * The rules layer's analysis, on the concrete starting item, of the recipe's
 * first action: the first step's craft (the search never prints a first step
 * that does nothing on the start).
 */
function startAction(r: SolveResult, state: ItemState, t: Target): ActionAnalysis {
  const craft = r.recipe?.steps[0]?.craft;
  if (craft === undefined || craft === null) throw new Error('the recipe does not start with a Cube craft');
  const analysis = analyzeAction({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, state, t, { kind: 'cube', ...craft });
  if (analysis === null) throw new Error('the recipe names an illegal action on the starting item');
  return analysis;
}

/** What the route is: verdict, materials, the recipe, the alternative and the reference. Warnings are left out. */
function routeOf(r: SolveResult): unknown {
  return {
    verdict: r.verdict,
    materials: r.materials,
    successChance: r.successChance,
    recipe: r.recipe,
    shape: r.shape,
    alternative: r.alternative,
    reference: r.reference,
    noRecipe: r.noRecipe,
    prismsToFarm: r.prismsToFarm,
    farmOptions: r.farmOptions,
  };
}

/**
 * The recipe's invariants: its steps' operations add up to the recipe's,
 * their loss chances to 1 − its chance; a step's expected tries are its
 * operations over its reach chance; it carries a risk mark exactly when it
 * can lose a kept affix of the target; every step names what it acts on.
 */
function expectRecipeFigures(name: string, recipe: Recipe, successChance: number, materials: ExpectedMaterials, targetAffixes: readonly string[]): void {
  expect(recipe.steps.length, name).toBeGreaterThan(0);
  expect(recipe.steps.reduce((n, s) => n + s.expectedOperations, 0), name).toBeCloseTo(materials.operations, 6);
  expect(recipe.steps.reduce((n, s) => n + (s.risk?.lossChance ?? 0), 0), name).toBeCloseTo(1 - successChance, 9);
  expect(recipe.steps[0]?.reachChance, name).toBeCloseTo(1, 12);
  for (const s of recipe.steps) {
    expect(s.reachChance, name).toBeGreaterThan(0);
    expect(s.expectedTries * s.reachChance, name).toBeCloseTo(s.expectedOperations, 9);
    if (s.risk !== null) {
      expect(s.risk.affixes.length, name).toBeGreaterThan(0);
      for (const a of s.risk.affixes) expect(targetAffixes, name).toContain(a);
    }
    // What the step acts on: the affixes it removes or changes, or its aim.
    const acts = s.appliesTo.named.length > 0 || s.appliesTo.leftover || s.appliesTo.locked;
    if (s.kind === 'remove' || s.kind === 'change' || s.kind === 'enchant') expect(acts, `${name}: ${s.kind} names no affix`).toBe(true);
    if (s.kind !== 'remove') expect(s.want?.affixes.length ?? 0, `${name}: ${s.kind} names no aim`).toBeGreaterThan(0);
    expect(s.craft === null, name).toBe(s.kind === 'lock' || s.kind === 'enchant');
  }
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
    expect(r.recipe).toBeNull();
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
    expect(r.recipe).toBeNull();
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
    expect(startAction(r, state, t).safe).toBe(true);
    expect(r.recipe?.steps.every((s) => s.risk === null)).toBe(true);
    expect(r.materials?.operations).toBeGreaterThan(0);
    expect((r.materials?.cube ?? 0) + (r.materials?.occultist ?? 0)).toBeCloseTo(r.materials?.operations ?? NaN, 6);
    const prismSum = Object.values(r.materials?.byPrism ?? {}).reduce((n, v) => n + v, 0);
    expect(prismSum).toBeCloseTo(r.materials?.prisms ?? NaN, 6);
    expect(r.estimates).toBe(true);
    expect(r.estimateAssumptions).toEqual(ESTIMATE_ASSUMPTIONS);
    expectRecipeFigures('safe Axe', r.recipe as Recipe, r.successChance, r.materials as ExpectedMaterials, t.affixes);
    expect(r.alternative).toBeNull();
    expect(r.reference).toBeNull();
    expect(r.noRecipe).toBe(false);
    expect(r.prismsToFarm).toEqual([]);
  });

  it('names Cube actions by recipe and prism only', () => {
    const r = run(SLOT_TAKEN, SLOT_TAKEN_TARGET);
    expect(r.verdict).toBe('safe');
    const crafts = recipeCrafts(r.recipe);
    expect(crafts.length).toBeGreaterThan(0);
    for (const craft of crafts) expect(Object.keys(craft).sort()).toEqual(['operation', 'prism', 'recipe']);
  });

  it('never lets a step of the recipe change a kept row', () => {
    const r = run(SLOT_TAKEN, SLOT_TAKEN_TARGET);
    for (const s of r.recipe?.steps ?? []) expect(s.risk).toBeNull();
    // Strength and the enchanted Life On Hit are kept: the first action works on the other two rows only.
    const first = startAction(r, SLOT_TAKEN, SLOT_TAKEN_TARGET);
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
    expect(r.recipe?.steps.every((s) => s.risk === null)).toBe(true);
    expect(r.materials?.byPrism[PROTECTOR]).toBeGreaterThan(0);
    // The main recipe uses the prism to farm; the alternative only what is at hand (no prism at all).
    expect(recipeCrafts(r.recipe).some((c) => c.prism === PROTECTOR)).toBe(true);
    const alt = r.alternative;
    if (alt === null) throw new Error('no at-hand alternative');
    expect(alt.successChance).toBeGreaterThan(0);
    expect(alt.successChance).toBeLessThan(1);
    expect(alt.materials.byPrism).toEqual({});
    for (const c of recipeCrafts(alt.recipe)) expect(c.prism).toBeNull();
    expect(alt.recipe.steps.some((s) => s.risk !== null)).toBe(true);
    expectRecipeFigures('alternative', alt.recipe, alt.successChance, alt.materials, SLOT_TAKEN_TARGET.affixes);
  });

  // Remove Affix with P2 is the only safe way to strip J, and with P3 the only
  // one to strip K (P1's can hit X). Both must go to make room for T and Z,
  // which Add Affix with P4 brings (its repair removes with P4).
  const index = syntheticIndex(
    ['P1', 'P2', 'P3', 'P4'],
    [{ name: 'X', prisms: ['P1'] }, { name: 'J', prisms: ['P1', 'P2'] }, { name: 'K', prisms: ['P1', 'P3'] }, { name: 'T', prisms: ['P4'] }, { name: 'Z', prisms: ['P4'] }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'P1', 4), recipe('removeAffix', 'P2', 4), recipe('removeAffix', 'P3', 4), recipe('removeAffix', 'P4'), recipe('addAffix', 'P4')],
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
    // P2 is at hand; of the missing P1 and P3, only P3 completes the safe recipe.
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
  // A strips J, then Add Affix with A until T comes (a miss removed with A); B rerolls J straight into T: B is cheaper.
  index: syntheticIndex(
    ['A', 'B'],
    [{ name: 'X' }, { name: 'J', prisms: ['A', 'B'] }, { name: 'T', prisms: ['A', 'B'] }, { name: 'Z', prisms: ['A'] }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'A'), recipe('addAffix', 'A'), recipe('focusedReroll', 'B')],
  ),
  state: item(THING, ['X', 'J', 'Y+ench']),
};
const RISKY_FARM = {
  // No safe recipe: both removals can hit X. A recipe removes every unwanted
  // row its removal matches: A's picks among X, J and K, then X and the other
  // (1/3); B's among X and J once (1/2). So B's recipe is likelier to
  // succeed, though π* with A removes only one row (2/3).
  index: syntheticIndex(
    ['A', 'B', 'C'],
    [{ name: 'X', prisms: ['A', 'B'] }, { name: 'J', prisms: ['A', 'B'] }, { name: 'K', prisms: ['A'] }, { name: 'T', prisms: ['C'] }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'A'), recipe('removeAffix', 'B'), recipe('removeAffix', 'C'), recipe('addAffix', 'C')],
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

  it('recommends the risky set whose recipe has the best chance of success', () => {
    const { index, state: s } = RISKY_FARM;
    const a = only(index, s, 'A');
    const b = only(index, s, 'B');
    expect([a.verdict, b.verdict]).toEqual(['risky', 'risky']);
    expect(a.successChance).toBeCloseTo(1 / 3, 9);
    expect(b.successChance).toBeCloseTo(1 / 2, 9);
    // With A alone, π* removes one row only: the reference names it.
    expect(a.reference).toEqual({ verdict: 'risky', successChance: expect.closeTo(2 / 3, 9) });
    expect(b.reference).toBeNull();
    const r = run(s, FARM_TARGET, { A: 0, B: 0, C: 1 }, {}, { index, checkDependence: false });
    expect(r.verdict).toBe('risky');
    expect(r.prismsToFarm).toEqual(['B']);
    expect(r.farmOptions).toEqual([['B'], ['A']]);
    expect(r.successChance).toBeCloseTo(1 / 2, 9);
    // The reference compares with π* over the same prisms (B's set): no better route.
    expect(r.reference).toBeNull();
  });
});

describe('verdict: risky', () => {
  it('prints the route as a recipe with its risks, naming the kept affixes it can hit', () => {
    const r = run(TWO_KEPT, TWO_KEPT_TARGET);
    expect(r.verdict).toBe('risky');
    expect(r.alternative).toBeNull();
    expect(r.successChance).toBeGreaterThan(0);
    expect(r.successChance).toBeLessThan(1);
    const recipe = r.recipe;
    if (recipe === null) throw new Error('no recipe');
    // The steps' loss chances add up to the route's.
    expectRecipeFigures('risky Axe', recipe, r.successChance, r.materials as ExpectedMaterials, TWO_KEPT_TARGET.affixes);
    // Some step can hit a kept row, and its mark says which and how likely.
    const risky = recipe.steps.filter((s) => s.risk !== null);
    expect(risky.length).toBeGreaterThan(0);
    for (const s of risky) expect(s.risk?.lossChance).toBeGreaterThan(0);
    // The first action's hits, from the rules layer, are named by the first step's mark.
    const first = startAction(r, TWO_KEPT, TWO_KEPT_TARGET);
    for (const h of first.keptHits) expect(recipe.steps[0]?.risk?.affixes).toContain(TWO_KEPT.rows[h.row]?.affix);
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
    expect(r.recipe).toEqual(atHand.recipe);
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
    'is a recipe for every verdict that has a route, and none for done or impossible',
    () => {
      for (const c of named) {
        const r = result(c);
        // No regression case or probe falls outside the recipe class.
        expect(r.noRecipe, c.name).toBe(false);
        const routed = r.verdict === 'safe' || r.verdict === 'safeNeedsPrisms' || r.verdict === 'risky';
        if (!routed) {
          expect(r.recipe, c.name).toBeNull();
          expect(r.shape, c.name).toEqual([]);
          continue;
        }
        const recipe = r.recipe;
        if (recipe === null) throw new Error(`${c.name}: no recipe`);
        expect(recipe.steps.length, c.name).toBeLessThanOrEqual(MAX_RECIPE_STEPS);
        expect(recipe.omittedSteps, c.name).toBe(0);
        expect(recipe.goal, c.name).toEqual(c.target.affixes);
        // The shape is the full recipe's, one entry per step.
        expect(r.shape, c.name).toEqual(recipeShape(recipe));
        if (r.verdict !== 'safeNeedsPrisms') expect(r.alternative, c.name).toBeNull();
        if (r.verdict !== 'risky') expect(r.successChance, c.name).toBe(1);
      }
      for (const [s, t] of [
        [item('Axe', ['Strength', 'Weapon Damage']), target('Strength', 'Weapon Damage')],
        [CASES.amulet.state, CASES.amulet.target],
      ] as const) {
        const r = run(s, t, {}, {}, { checkDependence: false });
        expect(['done', 'impossible']).toContain(r.verdict);
        expect([r.recipe, r.shape, r.alternative, r.reference, r.noRecipe]).toEqual([null, [], null, null, false]);
      }
    },
    testTimeout(120_000),
  );

  it(
    'has the figures of its own recipe: the steps add up to the route, each names what it acts on',
    () => {
      for (const c of named) {
        const r = result(c);
        if (r.recipe === null) continue;
        expectRecipeFigures(c.name, r.recipe, r.successChance, r.materials as ExpectedMaterials, c.target.affixes);
        expect(r.prismShortfalls, c.name).toEqual(prismShortfalls(c.inventory, r.materials as ExpectedMaterials));
        // A safe recipe loses nothing.
        if (r.verdict !== 'risky') expect(r.recipe.steps.every((s) => s.risk === null), c.name).toBe(true);
        if (r.alternative !== null) expectRecipeFigures(`${c.name}, alternative`, r.alternative.recipe, r.alternative.successChance, r.alternative.materials, c.target.affixes);
      }
    },
    testTimeout(120_000),
  );

  it('names the unrestricted route only when it is clearly better (the reference rule)', () => {
    for (const c of named) {
      const r = result(c);
      const ref = r.reference;
      if (ref === null) continue;
      if (ref.verdict === 'safe') {
        expect(ref.successChance, c.name).toBe(1);
        // A safe recipe at hand leaves nothing to name; a farmed one only when π* is safe at hand.
        expect(r.verdict, c.name).not.toBe('safe');
      } else {
        expect(r.verdict, c.name).toBe('risky');
        expect(ref.successChance, c.name).toBeGreaterThan(r.successChance + REFERENCE_MARGIN);
      }
    }
    // Case 4's pants: the printed recipe is far below π*'s 87 %.
    expect(result(CASES.pants).reference).toEqual({ verdict: 'risky', successChance: expect.closeTo(0.8708, 3) });
    // The pants without prisms: the recipe reaches π*'s chance, so nothing is named.
    expect(result(PROBES.pantsNoPrisms).reference).toBeNull();
    // The axe with no Adept's: π* is safe at hand, the recipe only with Adept's farmed.
    expect(result(CASES.axeNoAdept).verdict).toBe('safeNeedsPrisms');
    expect(result(CASES.axeNoAdept).reference).toEqual({ verdict: 'safe', successChance: 1 });
  });

  it('survives structured cloning', () => {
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
    // Case 4's pants: where a Chaotic Reroll may land changes the printed recipe.
    const c = CASES.pants;
    const r = run(c.state, c.target, c.inventory);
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
    // With its own shape the boots depend on nothing: every alternative keeps the verdict and the recipe.
    expect(checkDependence(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { verdict: main.verdict, shape: main.shape })).toEqual([]);
    // Same verdict, one step more, one step less, or the steps swapped: every alternative now differs.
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
  const TIMEOUT_MS = testTimeout(120_000);

  it('is set only above the threshold, the default or a given one', () => {
    const cheaper = [{ prism: PROTECTOR, operations: 10 }];
    expect(costWarningFor(EXPENSIVE_ROUTE_OPERATIONS, cheaper)).toBeNull();
    expect(costWarningFor(EXPENSIVE_ROUTE_OPERATIONS + 0.5, cheaper)).toEqual({ operations: EXPENSIVE_ROUTE_OPERATIONS + 0.5, cheaperWith: cheaper });
    expect(costWarningFor(20, cheaper, 20)).toBeNull();
    expect(costWarningFor(20.5, cheaper, 20)).toEqual({ operations: 20.5, cheaperWith: cheaper });
  });

  // No real input reaches EXPENSIVE_ROUTE_OPERATIONS under the kept-row
  // model, so the warning is exercised on safe inputs with a lowered
  // threshold. Case 1's boots without Adept's prisms: a safe recipe at hand
  // of about 38 operations; Adept's alone brings it to about 9 (the recipe
  // with every prism at hand). Without Protector's prisms: about 9.8
  // operations, and Protector's brings it to about 9.
  const bootsNoAdept = { ...CASES.boots, inventory: { [PRISM.adept]: 0 } };
  const bootsNoProtector = { ...CASES.boots, name: 'boots without Protector’s', inventory: { [PRISM.protector]: 0 } };
  const LOW = 5;
  const lowered = (extra: SolveOptions = {}): SolveOptions => ({ checkDependence: false, expensiveRouteOperations: LOW, ...extra });

  it('warns on a safe route above a lowered threshold, keeps the safe verdict and names the prisms that make it cheaper, best first', () => {
    for (const c of [bootsNoAdept, bootsNoProtector]) {
      const r = run(c.state, c.target, c.inventory, {}, lowered());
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

      // The best prism's estimate is the safe recipe's with that prism at hand.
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
    expect(run(bootsNoAdept.state, bootsNoAdept.target, bootsNoAdept.inventory, {}, lowered()).costWarning?.cheaperWith?.map((x) => x.prism)).toEqual([PRISM.adept]);
    expect(run(bootsNoProtector.state, bootsNoProtector.target, bootsNoProtector.inventory, {}, lowered()).costWarning?.cheaperWith?.map((x) => x.prism)).toEqual([PRISM.protector]);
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

describe('the reference rule', () => {
  it('names a safe unrestricted route beside any recipe that is not safe, and a risky one only past the margin', () => {
    const safe = { verdict: 'safe' as const, successChance: 1 };
    expect(referenceFor(safe, true, 1)).toBeNull();
    expect(referenceFor(safe, false, 0.99)).toEqual(safe);
    const risky = { verdict: 'risky' as const, successChance: 0.5 };
    expect(referenceFor(risky, false, 0.5)).toBeNull();
    expect(referenceFor(risky, false, 0.5 - REFERENCE_MARGIN)).toBeNull();
    expect(referenceFor(risky, false, 0.5 - REFERENCE_MARGIN - 1e-6)).toEqual(risky);
  });

  it('gives the no-recipe state a shape no recipe has', () => {
    for (const c of [CASES.boots, CASES.pants]) {
      const r = run(c.state, c.target, c.inventory, {}, { checkDependence: false });
      for (const s of r.shape) expect(NO_RECIPE_SHAPE).not.toContain(s);
    }
  });
});
