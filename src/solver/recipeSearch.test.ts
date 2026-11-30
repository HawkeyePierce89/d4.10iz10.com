import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { isPrismAvailable, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { buildContext, toAbstract, type AbstractState } from './abstract.ts';
import { planSafe } from './cost.ts';
import { GraphExplorer } from './explore.ts';
import { handleSolveRequest, toError, type SolveRequest } from './protocol.ts';
import { evaluateRecipe, RecipeAnalyses } from './recipe.ts';
import {
  candidateSteps,
  RECIPE_NODE_CAP,
  RecipeSearchCapError,
  riskyRecipeBound,
  safeRecipeBound,
  searchRecipe,
  type RecipeBound,
  type RecipeSearchResult,
} from './recipeSearch.ts';
import { ALL_CASES, ALL_PROBES, CASES, type RegressionCase } from './regressionCases.ts';
import { OPTIMAL, planRisky } from './risky.ts';
import { bestReference, enumerateRecipes, type ReferenceRecipe } from './testRecipeReference.ts';
import { RANDOM_SETS, randomInput } from './testExactness.ts';

interface Setup {
  an: RecipeAnalyses;
  start: AbstractState;
  usable: (prism: string) => boolean;
  /** Null when no safe route exists with the usable prisms. */
  safe: RecipeBound | null;
  risky: () => RecipeBound;
}

interface Input {
  state: ItemState;
  target: Target;
  inventory: PrismInventory;
  assumptions?: Assumptions;
}

/** The search's inputs as the solver will build them: the graphs explored with the usable prisms, the safe and risky bounds on them. */
function setup(input: Input): Setup {
  const all = gameIndex.prisms.map((p) => p.id);
  const available = new Set(all.filter((p) => isPrismAvailable(input.inventory, p)));
  const usable = (p: string): boolean => available.has(p);
  const actx = buildContext({ index: gameIndex, assumptions: input.assumptions ?? DEFAULT_ASSUMPTIONS }, input.state, input.target, all);
  const start = toAbstract(actx, input.state);
  const explorer = new GraphExplorer(actx, start);
  const inHand = (a: { prism: string | null }): boolean => a.prism === null || available.has(a.prism);
  const an = new RecipeAnalyses(actx);
  const safeGraph = explorer.graph((a) => a.safe && inHand(a));
  const safePlan = planSafe(safeGraph);
  let risky: RecipeBound | null = null;
  return {
    an,
    start,
    usable,
    safe: safePlan.win.win[safeGraph.start] === true ? safeRecipeBound(an, safeGraph, safePlan) : null,
    risky: () => {
      if (risky === null) {
        const g = explorer.graph(inHand);
        risky = riskyRecipeBound(an, g, planRisky(g));
      }
      return risky;
    },
  };
}

/** Every prism at zero except the named ones. */
function only(...names: string[]): PrismInventory {
  const ids = new Set(names.map(prismId));
  return Object.fromEntries(gameIndex.prisms.map((p) => [p.id, ids.has(p.id) ? 1 : 0]));
}

function close(actual: number, expected: number, tolerance = 1e-9): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance * Math.max(1, Math.abs(expected)));
}

function expectSame(found: RecipeSearchResult | null, reference: ReferenceRecipe | null): void {
  expect(found === null, 'a recipe exists').toBe(reference === null);
  if (found === null || reference === null) return;
  expect(Math.abs(found.successChance - reference.successChance)).toBeLessThanOrEqual(OPTIMAL);
  // The reference evaluates by iteration (`evaluateRecipe`), within about 1e-9 relative.
  close(found.operations, reference.operations, 1e-8);
  close(found.prisms, reference.prisms, 1e-8);
  expect(found.specs).toEqual(reference.specs);
}

/** Small inputs whose recipes up to `steps` steps the reference enumerates in a few seconds (hundreds to thousands of recipes). */
const SMALL: { name: string; input: Input; steps: number }[] = [
  {
    name: 'empty ring to two affixes of two prisms',
    input: { state: item('Ring', []), target: target('Critical Strike Chance', 'Cooldown Reduction'), inventory: only('Aggressive Tuning Prism', 'Pragmatic Tuning Prism') },
    steps: 4,
  },
  {
    name: 'ring with two unwanted rows to two affixes',
    input: { state: item('Ring', ['Strength', 'Fire Resistance']), target: target('Critical Strike Chance', 'Cooldown Reduction'), inventory: only('Aggressive Tuning Prism', 'Pragmatic Tuning Prism') },
    steps: 4,
  },
  {
    name: 'ring with one unwanted row to two offensive affixes, Aggressive only',
    input: { state: item('Ring', ['Fire Resistance']), target: target('Critical Strike Chance', 'Vulnerable Damage Multiplier'), inventory: only('Aggressive Tuning Prism') },
    steps: 4,
  },
  {
    name: 'legendary pants, two rows changed in place, Protector’s only',
    input: {
      state: item('Legs', ['Strength', 'Maximum Life', 'Life on Kill'], 'legendary'),
      target: target('Strength', 'Armor', 'Resistance to All Elements'),
      inventory: only("Protector's Tuning Prism"),
    },
    steps: 3,
  },
];

describe('the search equals the exhaustive reference', () => {
  it.each(SMALL)('$name', ({ input, steps }) => {
    const s = setup(input);
    const all = enumerateRecipes(s.an, s.start, steps, s.usable);
    expect(all.length).toBeGreaterThan(100);
    if (s.safe !== null) expectSame(searchRecipe(s.an, s.start, s.safe, { usable: s.usable, maxSteps: steps }), bestReference(all, 'safe'));
    expectSame(searchRecipe(s.an, s.start, s.risky(), { usable: s.usable, maxSteps: steps }), bestReference(all, 'risky'));
  });

  // Small corpus items: the first seeded random inputs with two target affixes missing, up to 3 steps.
  const corpus = RANDOM_SETS.flatMap((set) => Array.from({ length: 60 }, (_, slot) => ({ set, slot, input: randomInput(set, set.seedBase + slot, slot) })))
    .filter(({ input }) => input.target.affixes.filter((a) => !input.state.rows.some((r) => r.affix === a)).length === 2)
    .slice(0, 12);

  it.each(corpus.map((c) => [`${c.set.id} slot ${c.slot}`, c.input] as const))('corpus %s', (_, input) => {
    let s: Setup;
    try {
      s = setup(input);
    } catch {
      return; // an invalid or impossible random item has no recipe to compare
    }
    const all = enumerateRecipes(s.an, s.start, 3, s.usable);
    if (s.safe !== null) expectSame(searchRecipe(s.an, s.start, s.safe, { usable: s.usable, maxSteps: 3 }), bestReference(all, 'safe'));
    expectSame(searchRecipe(s.an, s.start, s.risky(), { usable: s.usable, maxSteps: 3 }), bestReference(all, 'risky'));
  });
});

describe('the recipe search on the regression cases and probes', () => {
  const entries: [string, RegressionCase][] = [...ALL_CASES, ...ALL_PROBES].map((c) => [c.name, c]);

  it.each(entries)('%s: the pruning keeps the objective (bounds off agree), the result is admissible and under the node cap', (_, c) => {
    const s = setup(c);
    const bounds = s.safe !== null ? [s.safe, s.risky()] : [s.risky()];
    for (const bound of bounds) {
      const on = searchRecipe(s.an, s.start, bound, { usable: s.usable });
      const off = searchRecipe(s.an, s.start, bound, { usable: s.usable, bounds: false });
      expect(off === null).toBe(on === null);
      if (on === null || off === null) continue;
      expect(Math.abs(on.successChance - off.successChance)).toBeLessThanOrEqual(OPTIMAL);
      close(on.operations, off.operations);
      close(on.prisms, off.prisms);
      expect(on.specs).toEqual(off.specs);
      expect(on.nodes).toBeLessThan(RECIPE_NODE_CAP);
      expect(off.nodes).toBeLessThan(RECIPE_NODE_CAP);
      const e = evaluateRecipe(s.an, s.start, on.specs);
      if (!e.admissible) throw new Error(`inadmissible: ${JSON.stringify(e.rejection)}`);
      expect(Math.abs(e.evaluation.successChance - on.successChance)).toBeLessThanOrEqual(1e-9);
      close(e.evaluation.operations, on.operations, 1e-8);
    }
  }, 120_000);

  it('is deterministic', () => {
    const s = setup(CASES.pants);
    const bound = s.risky();
    const a = searchRecipe(s.an, s.start, bound, { usable: s.usable });
    const b = searchRecipe(new RecipeAnalyses(s.an.actx), s.start, bound, { usable: s.usable });
    expect(b).toEqual(a);
  });

  it('prints a safe recipe for a safe case: every step safe, the goal sure', () => {
    const s = setup(CASES.junkBoots);
    const found = searchRecipe(s.an, s.start, s.safe as RecipeBound, { usable: s.usable });
    if (found === null) throw new Error('no safe recipe');
    const e = evaluateRecipe(s.an, s.start, found.specs);
    if (!e.admissible) throw new Error('inadmissible');
    expect(e.evaluation.successChance).toBe(1);
    for (const f of e.evaluation.steps) expect(f.keptHits).toEqual([]);
  });

  it('keeps to the step limit and finds nothing with none', () => {
    const s = setup(CASES.junkBoots);
    expect(searchRecipe(s.an, s.start, s.safe as RecipeBound, { usable: s.usable, maxSteps: 0 })).toBeNull();
    const short = searchRecipe(s.an, s.start, s.safe as RecipeBound, { usable: s.usable, maxSteps: 3 });
    expect(short?.specs.length ?? 0).toBeLessThanOrEqual(3);
  });

  it('returns the empty recipe from the goal', () => {
    const s = setup({ state: item('Ring', ['Critical Strike Chance']), target: target('Critical Strike Chance'), inventory: {} });
    expect(searchRecipe(s.an, s.start, { kind: 'risky', chance: () => 1 })).toEqual({ specs: [], successChance: 1, operations: 0, prisms: 0, nodes: 0 });
  });
});

describe('the node cap', () => {
  it('throws RecipeSearchCapError past it, and the error crosses the worker with its cap', () => {
    const s = setup(CASES.pants);
    expect(() => searchRecipe(s.an, s.start, s.risky(), { usable: s.usable, nodeCap: 5 })).toThrow(RecipeSearchCapError);
    const request: SolveRequest = { id: 3, kind: 'solve', state: CASES.pants.state, target: CASES.pants.target, assumptions: DEFAULT_ASSUMPTIONS, inventory: {}, options: {} };
    const response = handleSolveRequest(request, {
      solve: () => {
        throw new RecipeSearchCapError(5);
      },
    });
    expect(response).toEqual({ id: 3, ok: false, error: { name: 'RecipeSearchCapError', message: expect.any(String), cap: 5 }, elapsedMs: expect.any(Number) });
    if (!response.ok) {
      const e = toError(response.error);
      expect(e).toBeInstanceOf(RecipeSearchCapError);
      expect((e as RecipeSearchCapError).cap).toBe(5);
    }
  });
});

describe('candidate steps', () => {
  it('use only usable prisms, and repairs of the step’s own prism', () => {
    const s = setup({ state: item('Ring', []), target: target('Critical Strike Chance', 'Cooldown Reduction'), inventory: only('Aggressive Tuning Prism') });
    const recipes = new Map(gameIndex.data.recipes.map((r) => [r.id, r]));
    const aggressive = prismId('Aggressive Tuning Prism');
    const steps = candidateSteps(s.an.actx, [s.start], s.usable);
    expect(steps.length).toBeGreaterThan(0);
    for (const spec of steps) {
      if (spec.kind === 'lock' || spec.kind === 'enchant') continue;
      const prism = recipes.get(spec.recipe)?.prism ?? null;
      expect([null, aggressive]).toContain(prism);
      if (spec.kind === 'add') expect(recipes.get(spec.repair.recipe)?.prism ?? null).toBe(prism);
      if (spec.kind === 'change' && spec.repair !== null) expect(recipes.get(spec.repair)?.prism ?? null).toBe(prism);
    }
    // An empty ring has nothing to remove, lock or enchant.
    expect(steps.every((spec) => spec.kind === 'add')).toBe(true);
  });
});
