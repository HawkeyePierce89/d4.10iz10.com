// The printed recipe measured against the unrestricted optimum π*, over the
// regression cases, the probes and the walk tests' seeded corpus sample
// (`corpusSample`). It asserts:
//
// - step counts: every case and probe prints its whole recipe (at most
//   `MAX_RECIPE_STEPS`, nothing omitted), and the player's ring at most
//   `RING_MAX_STEPS`;
// - the bound: a recipe is never more likely than π* with the same prisms,
//   and a safe recipe never cheaper than the cheapest safe route (the safe
//   search's admissible bound, so a recipe beating it is a fault; π*'s own
//   safe plan can cost more where it forces a strip, so the gap to π* may be
//   negative);
// - the `reference` rule: a route clearly better than the recipe (safe where
//   the recipe is risky, or more than `REFERENCE_MARGIN` more likely) is
//   always named, and a named route is never worse than the recipe;
// - the optimality cross-check: the search with its bounds off finds the
//   same objective on a corpus sample (the cases and probes are cross-checked
//   in `recipeSearch.test.ts`);
//
// and logs the step counts, the distribution of the chance and operations
// gaps to π*, and how often the `reference` line appears, for the plan's
// Notes.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { isPrismAvailable } from '../rules/types.ts';
import { ExplorationCapError } from './explore.ts';
import { MAX_RECIPE_STEPS } from './recipe.ts';
import { RECIPE_NODE_CAP, searchRecipe, type RecipeBound } from './recipeSearch.ts';
import { CASES } from './regressionCases.ts';
import { OPTIMAL } from './risky.ts';
import { REFERENCE_MARGIN, solve } from './solve.ts';
import { setup, unrestrictedWith, type Unrestricted } from './testRecipeSearch.ts';
import { corpusSample, namedSample, type SampleInput } from './testRecipeWalk.ts';
import type { SolveResult } from './types.ts';
import { testTimeout } from './testTimeouts.ts';

/** The most steps the player's ring (case 8) may print. */
const RING_MAX_STEPS = 12;
/** Relative tolerance of a cost comparison: the iterative evaluations agree to about 1e-9. */
const COST_TOLERANCE = 1e-7;
/** Every this many corpus inputs with a recipe, the search runs again with its bounds off. */
const CROSS_CHECK_EVERY = 3;
const TIMEOUT_MS = testTimeout(600_000);

interface Row {
  name: string;
  corpus: boolean;
  result: SolveResult;
  steps: number;
  /** π* with the printed recipe's prisms. */
  star: Unrestricted;
  chance: number;
  operations: number;
}

/** The printed recipe's prisms: those at hand and the ones to farm. */
function recipePrisms(s: SampleInput, r: SolveResult): string[] {
  const farm = new Set(r.prismsToFarm);
  return gameIndex.prisms.map((p) => p.id).filter((p) => farm.has(p) || isPrismAvailable(s.input.inventory, p));
}

/** Every input with a printed recipe, solved once (the dependence check off) with π* beside it. */
let measured: Row[] | null = null;
function measurements(): Row[] {
  if (measured !== null) return measured;
  const rows: Row[] = [];
  const add = (s: SampleInput, corpus: boolean): void => {
    const { state, target, assumptions, inventory, cap } = s.input;
    let result: SolveResult;
    try {
      result = solve(state, target, assumptions, inventory, { checkDependence: false, ...(cap === null ? {} : { cap }) });
    } catch (error) {
      if (corpus && error instanceof ExplorationCapError) return;
      throw error;
    }
    expect(result.noRecipe, s.name).toBe(false);
    if (result.recipe === null || result.materials === null) {
      expect(['done', 'impossible'], s.name).toContain(result.verdict);
      return;
    }
    rows.push({
      name: s.name,
      corpus,
      result,
      steps: result.recipe.steps.length + result.recipe.omittedSteps,
      star: unrestrictedWith(s.input, recipePrisms(s, result)),
      chance: result.successChance ?? 0,
      operations: result.materials.operations,
    });
  };
  for (const s of namedSample()) add(s, false);
  for (const s of corpusSample()) add(s, true);
  measured = rows;
  return rows;
}

const isSafe = (r: SolveResult): boolean => r.verdict === 'safe' || r.verdict === 'safeNeedsPrisms';
const chanceGap = (row: Row): number => row.star.successChance - row.chance;
const operationsGap = (row: Row): number => row.operations / row.star.operations - 1;
const pct = (x: number): string => `${(100 * x).toFixed(1)} %`;

/** Minimum, median, 90th percentile and maximum, formatted. */
function spread(xs: readonly number[], f: (x: number) => string): string {
  if (xs.length === 0) return 'none';
  const sorted = [...xs].sort((a, b) => a - b);
  const at = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1) + 0.5))] as number;
  return `min ${f(at(0))}, median ${f(at(0.5))}, p90 ${f(at(0.9))}, max ${f(at(1))} (${xs.length})`;
}

describe('the printed recipe against the unrestricted optimum', () => {
  it(
    'prints every case and probe whole, the ring in at most 12 steps',
    () => {
      const named = measurements().filter((r) => !r.corpus);
      // Every case and probe but the two with no recipe to print (done or impossible).
      expect(named.length).toBe(namedSample().length - 2);
      for (const row of named) {
        expect(row.result.recipe?.omittedSteps, row.name).toBe(0);
        expect(row.steps, row.name).toBeLessThanOrEqual(MAX_RECIPE_STEPS);
      }
      const ring = named.find((r) => r.name === CASES.rareRing.name);
      expect(ring?.steps).toBeLessThanOrEqual(RING_MAX_STEPS);
      const corpus = measurements().filter((r) => r.corpus);
      console.log(
        [
          'steps per case and probe: ' + named.map((r) => `${r.name} ${r.steps}`).join('; '),
          `steps over the corpus sample: ${spread(
            corpus.map((r) => r.steps),
            String,
          )}; truncated: ${corpus.filter((r) => (r.result.recipe?.omittedSteps ?? 0) > 0).length}`,
        ].join('\n'),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'is never more likely than π*, nor cheaper than the cheapest safe route; logs the gaps',
    () => {
      const rows = measurements();
      expect(rows.filter((r) => r.corpus).length).toBeGreaterThanOrEqual(30);
      for (const row of rows) {
        expect(row.chance, row.name).toBeLessThanOrEqual(row.star.successChance + OPTIMAL);
        if (isSafe(row.result)) {
          expect(row.star.verdict, row.name).toBe('safe');
          expect(row.chance, row.name).toBe(1);
          expect(row.operations, row.name).toBeGreaterThanOrEqual((row.star.minimalSafeOperations ?? Infinity) * (1 - COST_TOLERANCE));
        }
      }
      const safe = rows.filter((r) => isSafe(r.result));
      const risky = rows.filter((r) => !isSafe(r.result));
      const lostSafety = risky.filter((r) => r.star.verdict === 'safe');
      const bothRisky = risky.filter((r) => r.star.verdict === 'risky');
      console.log(
        [
          `${rows.length} inputs with a recipe (${rows.filter((r) => !r.corpus).length} cases and probes, ${rows.filter((r) => r.corpus).length} corpus): ${safe.length} safe, ${risky.length} risky`,
          `safe recipes, operations over π*: ${spread(safe.map(operationsGap), pct)}; below π* (its forced strip): ${safe.filter((r) => operationsGap(r) < -COST_TOLERANCE).map((r) => r.name).join('; ') || 'none'}`,
          `safe recipes, operations over the cheapest safe route: ${spread(
            safe.map((r) => r.operations / (r.star.minimalSafeOperations ?? Infinity) - 1),
            pct,
          )}`,
          `risky recipes where π* is safe: ${lostSafety.length}${lostSafety.length === 0 ? '' : ` (${lostSafety.map((r) => `${r.name} ${pct(r.chance)}`).join('; ')})`}`,
          `risky recipes where π* is risky, chance below π*: ${spread(bothRisky.map(chanceGap), (x) => `${(100 * x).toFixed(1)} pt`)}`,
          `  of them within ${pct(REFERENCE_MARGIN)} of π*: ${bothRisky.filter((r) => chanceGap(r) <= REFERENCE_MARGIN).length}`,
          `  operations over π* (π* is more likely, so not like for like): ${spread(bothRisky.map(operationsGap), pct)}`,
          'per input: verdict, steps, chance (π*), operations (π*):',
          ...rows.map(
            (r) =>
              `  ${r.name}: ${r.result.verdict}, ${r.steps}, ${pct(r.chance)} (${pct(r.star.successChance)}), ${r.operations.toFixed(2)} (${r.star.operations.toFixed(2)})`,
          ),
        ].join('\n'),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'names a clearly better route whenever one exists, never a worse one; logs how often',
    () => {
      const rows = measurements();
      for (const row of rows) {
        const ref = row.result.reference;
        const better = (row.star.verdict === 'safe' && !isSafe(row.result)) || chanceGap(row) > REFERENCE_MARGIN;
        if (better) expect(ref, row.name).not.toBeNull();
        if (ref !== null) {
          if (ref.verdict === 'safe') expect(ref.successChance, row.name).toBe(1);
          else expect(ref.successChance, row.name).toBeGreaterThan(row.chance + REFERENCE_MARGIN);
          // A safe recipe names only a safe route at hand (a farmed safe recipe).
          if (isSafe(row.result)) expect([ref.verdict, row.result.verdict], row.name).toEqual(['safe', 'safeNeedsPrisms']);
        }
      }
      const shown = rows.filter((r) => r.result.reference !== null);
      const share = (xs: readonly Row[]): string => `${xs.filter((r) => r.result.reference !== null).length} of ${xs.length}`;
      console.log(
        [
          `the reference line appears on ${share(rows)} inputs (cases and probes ${share(rows.filter((r) => !r.corpus))}, corpus ${share(rows.filter((r) => r.corpus))}); safe recipes ${share(rows.filter((r) => isSafe(r.result)))}, risky ${share(rows.filter((r) => !isSafe(r.result)))}`,
          ...shown.map((r) => `  ${r.name}: ${r.result.verdict} ${pct(r.chance)}, reference ${r.result.reference?.verdict} ${pct(r.result.reference?.successChance ?? 0)}`),
        ].join('\n'),
      );
    },
    TIMEOUT_MS,
  );

  it(
    'finds the same objective with the bounds off on a corpus sample',
    () => {
      const inputs = corpusSample().filter((s) => measurements().some((r) => r.name === s.name));
      const sample = inputs.filter((_, i) => i % CROSS_CHECK_EVERY === 0);
      expect(sample.length).toBeGreaterThanOrEqual(10);
      let searches = 0;
      for (const s of sample) {
        const x = setup(s.input);
        const bounds: RecipeBound[] = x.safe !== null ? [x.safe, x.risky()] : [x.risky()];
        for (const bound of bounds) {
          const on = searchRecipe(x.an, x.start, bound, { usable: x.usable });
          const off = searchRecipe(x.an, x.start, bound, { usable: x.usable, bounds: false });
          searches++;
          expect(off === null, s.name).toBe(on === null);
          if (on === null || off === null) continue;
          expect(Math.abs(on.successChance - off.successChance), s.name).toBeLessThanOrEqual(OPTIMAL);
          expect(Math.abs(on.operations - off.operations), s.name).toBeLessThanOrEqual(COST_TOLERANCE * Math.max(1, off.operations));
          expect(Math.abs(on.prisms - off.prisms), s.name).toBeLessThanOrEqual(COST_TOLERANCE * Math.max(1, off.prisms));
          expect(on.specs, s.name).toEqual(off.specs);
          expect(off.nodes, s.name).toBeLessThan(RECIPE_NODE_CAP);
        }
      }
      console.log(`bounds off agree on ${sample.length} corpus inputs (${searches} searches)`);
    },
    TIMEOUT_MS,
  );
});
