import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSUMPTIONS, POSSIBILITY_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, target } from '../rules/testUtil.ts';
import type { PrismInventory, Target, ItemState } from '../rules/types.ts';
import type * as recipeModule from './recipe.ts';
import * as search from './recipeSearch.ts';
import { NO_RECIPE_SHAPE, solve, type SolveOptions } from './solve.ts';
import { recipe, syntheticIndex, THING } from './testData.ts';
import type { SolveResult } from './types.ts';

// No case, probe or corpus entry reaches the no-recipe state or the recipe
// search's node cap, so this file forces them: `searchRecipe` finds nothing,
// or throws the cap error, or returns a recipe whose every end is a loss
// (Remove Affix with A until X is gone, on `RISKY`), when `mode` says so, and
// runs as is otherwise. In `allLossResidue` the evaluation of that recipe
// also leaves a residue above zero, as the iterative evaluation of an all-loss
// cycle does (about 6e-11).
let mode: 'search' | 'none' | 'capAfterFirst' | 'allLoss' | 'allLossResidue' = 'search';
let calls = 0;
vi.mock('./recipeSearch.ts', async (importOriginal) => {
  const original = await importOriginal<typeof search>();
  return {
    ...original,
    searchRecipe: (...args: Parameters<typeof original.searchRecipe>) => {
      calls++;
      if (mode === 'none') return null;
      if (mode === 'allLoss' || mode === 'allLossResidue') {
        const x = args[0].actx.tokenOf.get('X');
        if (x === undefined) throw new Error('no token for X');
        return { specs: [{ kind: 'remove', recipe: 'removeAffix_A', tokens: [x] }], successChance: 0, operations: 3, prisms: 3, nodes: 0 };
      }
      if (mode === 'capAfterFirst' && calls > 1) throw new original.RecipeSearchCapError(original.RECIPE_NODE_CAP);
      return original.searchRecipe(...args);
    },
  };
});

vi.mock('./recipe.ts', async (importOriginal) => {
  const original = await importOriginal<typeof recipeModule>();
  return {
    ...original,
    evaluateRecipe: (...args: Parameters<typeof original.evaluateRecipe>) => {
      const check = original.evaluateRecipe(...args);
      if (mode !== 'allLossResidue' || !check.admissible) return check;
      return { ...check, evaluation: { ...check.evaluation, successChance: 5.82e-11 } };
    },
  };
});

afterEach(() => {
  mode = 'search';
  calls = 0;
});

function run(state: ItemState, t: Target, inventory: PrismInventory, options: SolveOptions): SolveResult {
  return solve(state, t, DEFAULT_ASSUMPTIONS, inventory, options);
}

// Remove Affix with P2 is the only safe way to strip J, and with P3 the only
// one to strip K (P1's can hit X). Both must go to make room for T and Z,
// which Add Affix with P4 brings. π* is safe with P2 and P3 (as in
// `solve.test.ts`).
const SAFE = {
  index: syntheticIndex(
    ['P1', 'P2', 'P3', 'P4'],
    [{ name: 'X', prisms: ['P1'] }, { name: 'J', prisms: ['P1', 'P2'] }, { name: 'K', prisms: ['P1', 'P3'] }, { name: 'T', prisms: ['P4'] }, { name: 'Z', prisms: ['P4'] }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'P1', 4), recipe('removeAffix', 'P2', 4), recipe('removeAffix', 'P3', 4), recipe('removeAffix', 'P4'), recipe('addAffix', 'P4')],
  ),
  state: item(THING, ['X', 'J', 'K', 'Y+ench']),
  target: target('X', 'T', 'Z', 'Y'),
};

// No safe route: both removals can hit X. With A, π* removes one row and
// succeeds 2/3 of the time (as in `solve.test.ts`); with C alone, nothing
// clears the room T needs.
const RISKY = {
  index: syntheticIndex(
    ['A', 'B', 'C'],
    [{ name: 'X', prisms: ['A', 'B'] }, { name: 'J', prisms: ['A', 'B'] }, { name: 'K', prisms: ['A'] }, { name: 'T', prisms: ['C'] }, { name: 'Y', category: 1 }],
    [recipe('removeAffix', 'A'), recipe('removeAffix', 'B'), recipe('removeAffix', 'C'), recipe('addAffix', 'C')],
  ),
  state: item(THING, ['X', 'J', 'K', 'Y+ench']),
  target: target('X', 'T', 'Y'),
};

function expectNoRecipe(r: SolveResult): void {
  expect(r.noRecipe).toBe(true);
  expect(r.recipe).toBeNull();
  expect(r.shape).toEqual(NO_RECIPE_SHAPE);
  expect(r.materials).toBeNull();
  expect(r.alternative).toBeNull();
}

describe('the no-recipe state: π* has a route and the recipe class has none', () => {
  it('takes the verdict of a π* safe at hand, with nothing to farm', () => {
    mode = 'none';
    const r = run(SAFE.state, SAFE.target, { P1: 0 }, { index: SAFE.index, checkDependence: false });
    expectNoRecipe(r);
    expect(r.verdict).toBe('safe');
    expect(r.reference).toEqual({ verdict: 'safe', successChance: 1 });
    expect(r.prismsToFarm).toEqual([]);
  });

  it('is safe if you farm when π* is safe only with missing prisms, and names the smallest set', () => {
    mode = 'none';
    const r = run(SAFE.state, SAFE.target, { P2: 0, P3: 0 }, { index: SAFE.index, checkDependence: false });
    expectNoRecipe(r);
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual(['P2', 'P3']);
    expect(r.farmOptions).toEqual([['P2', 'P3']]);
  });

  it('is risky with π*’s chance at hand when π* has a risky route with the prisms at hand', () => {
    mode = 'none';
    const r = run(RISKY.state, RISKY.target, { B: 0 }, { index: RISKY.index, checkDependence: false });
    expectNoRecipe(r);
    expect(r.verdict).toBe('risky');
    expect(r.reference).toEqual({ verdict: 'risky', successChance: expect.closeTo(2 / 3, 9) });
    expect(r.prismsToFarm).toEqual([]);
  });

  it('treats a found recipe whose every end is a loss as no recipe, never printing a 0 % recipe', () => {
    mode = 'allLoss';
    const r = run(RISKY.state, RISKY.target, { B: 0 }, { index: RISKY.index, checkDependence: false });
    expectNoRecipe(r);
    expect(r.verdict).toBe('risky');
    expect(r.reference).toEqual({ verdict: 'risky', successChance: expect.closeTo(2 / 3, 9) });
  });

  it('decides "no route" by the search’s exact goal mass, not by an evaluated chance a hair above zero', () => {
    mode = 'allLossResidue';
    const r = run(RISKY.state, RISKY.target, { B: 0 }, { index: RISKY.index, checkDependence: false });
    expectNoRecipe(r);
    expect(r.verdict).toBe('risky');
  });

  it('names the prisms π*’s risky route needs, the likeliest smallest set first, with its chance', () => {
    mode = 'none';
    const r = run(RISKY.state, RISKY.target, { A: 0, B: 0, C: 1 }, { index: RISKY.index, checkDependence: false });
    expectNoRecipe(r);
    expect(r.verdict).toBe('risky');
    expect(r.prismsToFarm).toEqual(['A']);
    expect(r.farmOptions).toEqual([['A'], ['B']]);
    expect(r.reference).toEqual({ verdict: 'risky', successChance: expect.closeTo(2 / 3, 9) });
  });

  it('is independent of a rule when the re-solve is in the no-recipe state too', () => {
    mode = 'none';
    const r = run(SAFE.state, SAFE.target, { P2: 0, P3: 0 }, { index: SAFE.index });
    expect(r.dependenceChecked).toBe(true);
    expect(r.dependsOn).toEqual([]);
  });
});

describe('the recipe search cap in the dependence check', () => {
  it('marks the rule as depended on, like the state cap, and keeps the main result', () => {
    const state = item('Axe', ['Strength', 'Life On Hit']);
    const goal = target('Strength', 'Weapon Damage', 'Maximum Life');
    const plain = run(state, goal, {}, { checkDependence: false });
    expect(plain.verdict).toBe('safe');
    calls = 0;
    // The main solve searches once (safe at hand); every re-solve hits the cap.
    mode = 'capAfterFirst';
    const r = run(state, goal, {}, {});
    expect(r.verdict).toBe(plain.verdict);
    expect(r.recipe).toEqual(plain.recipe);
    expect(r.dependsOn).toEqual([...POSSIBILITY_ASSUMPTIONS]);
  });
});
