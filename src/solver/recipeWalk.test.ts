// Following the printed recipe works: the full recipe is played against the
// rules layer (`testRecipeWalk.ts`), step by step on the concrete item, each
// action checked against its printed step. At every item reached the recipe
// says what to do (or the walk is at the goal or a loss), a loss happens only
// on a step marked risky, and the measured success frequency matches the
// printed chance: within 4 standard errors for a risky recipe, exactly 1 for
// a safe one. Each step's printed count holds on every walk to the goal that
// does it, and its reach chance matches the share of walks that reach it,
// within 4 standard errors.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { analyzeAction } from '../rules/actions.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { makeRng } from '../test/prng.ts';
import { ExplorationCapError } from './explore.ts';
import { CASES } from './regressionCases.ts';
import { solve, solveWithSpecs } from './solve.ts';
import {
  corpusSample,
  cursorAfter,
  keptRowChanged,
  namedSample,
  recipeAction,
  recipeWalker,
  START_CURSOR,
  tallyWalks,
  walkRecipe,
  WalkFault,
  type RecipeWalker,
  type SampleInput,
} from './testRecipeWalk.ts';
import type { Recipe, SolveResult } from './types.ts';
import { testTimeout } from './testTimeouts.ts';

/** Walks per regression case or probe, and per corpus input. */
const NAMED_WALKS = 10_000;
const CORPUS_WALKS = 4_000;
/** A walk longer than this many actions is a loop. */
const MAX_ACTIONS = 10_000;
const TIMEOUT_MS = testTimeout(300_000);

/**
 * Inputs whose printed chance rests on the abstract model's estimate of a
 * class's weight: a class of interchangeable junk affixes with a member on
 * the item weighs its total scaled by the unused share (abstract.ts), which
 * is exact under weights `uniform` but not under `nWeight` when the members
 * weigh differently. The recipe is still followed exactly, so on such an
 * input the strict check runs with weights `uniform`, where the estimate is
 * exact, and the gap under the input's own assumptions is logged and held to
 * `ESTIMATE_GAP` above 4 standard errors. Add an entry only with a measured
 * cause in the abstraction, never to hide a fault of the recipe.
 */
const KNOWN_ESTIMATE_GAPS: ReadonlyMap<string, string> = new Map();
/** The most a known estimate gap may add to 4 standard errors. */
const ESTIMATE_GAP = 0.03;

interface Printed {
  result: SolveResult;
  recipe: Recipe;
  walker: RecipeWalker;
  input: SampleInput['input'];
}

/** The printed recipe of an input, as `solve` finds it, with its walker on the full recipe; null without a recipe or past the state cap. */
function printed(s: SampleInput): Printed | null {
  const { state, target, assumptions, inventory, cap } = s.input;
  let out: ReturnType<typeof solveWithSpecs>;
  try {
    out = solveWithSpecs(state, target, assumptions, inventory, cap === null ? {} : { cap });
  } catch (error) {
    if (error instanceof ExplorationCapError) return null;
    throw error;
  }
  const { result } = out;
  expect(result.noRecipe, s.name).toBe(false);
  if (result.recipe === null || out.printed === null) {
    expect(['done', 'impossible'], s.name).toContain(result.verdict);
    return null;
  }
  const recipe = result.recipe;
  const walker = recipeWalker({ index: gameIndex, assumptions }, target, out.printed, recipe);
  return { result, recipe, walker, input: s.input };
}

/** The seed of a sample's walks, from its name. */
function seedOf(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return h >>> 0;
}

function isSafe(r: SolveResult): boolean {
  return r.verdict === 'safe' || r.verdict === 'safeNeedsPrisms';
}

/** Walk the recipe and check the frequency against the printed chance, allowing `gap` beyond 4 standard errors. */
function expectFollowed(name: string, x: Printed, walks: number, gap = 0): void {
  const chance = x.result.successChance ?? 0;
  const safe = isSafe(x.result);
  const tally = tallyWalks(x.walker, x.input.state, walks, makeRng(seedOf(name)), chance, { maxActions: MAX_ACTIONS, safe });
  console.log(`${name}: ${x.recipe.steps.length} steps, printed ${chance.toFixed(4)}, measured ${tally.frequency.toFixed(4)} over ${walks} walks (${tally.meanActions.toFixed(1)} actions each)`);
  if (safe) {
    expect(chance, name).toBe(1);
    expect(tally.goals, name).toBe(walks);
  } else {
    expect(Math.abs(tally.frequency - chance), name).toBeLessThanOrEqual(4 * tally.standardError + gap);
  }
  expect(tally.countFaults, name).toEqual([]);
  x.recipe.steps.forEach((step, k) => {
    const p = Math.min(1, Math.max(0, step.reachChance));
    const measured = (tally.reached[k] as number) / walks;
    expect(Math.abs(measured - p), `${name}: step ${k + 1} reach`).toBeLessThanOrEqual(4 * Math.sqrt((p * (1 - p)) / walks) + gap + 1e-9);
  });
}

describe('following the printed recipe of every regression case and probe', () => {
  for (const s of namedSample()) {
    it(
      s.name,
      () => {
        const x = printed(s);
        if (x === null) {
          expect(['3 rare amulet', '7 two skill ranks']).toContain(s.name);
          return;
        }
        expectFollowed(s.name, x, NAMED_WALKS);
      },
      TIMEOUT_MS,
    );
  }
});

describe('following the printed recipe on a seeded sample of the corpus', () => {
  const sample = corpusSample();

  it(
    'walks at least 30 inputs with a recipe, from both random sets, safe and risky',
    () => {
      const walked: { name: string; safe: boolean }[] = [];
      for (const s of sample) {
        const x = printed(s);
        if (x === null) continue;
        const gap = KNOWN_ESTIMATE_GAPS.get(s.name);
        if (gap === undefined) expectFollowed(s.name, x, CORPUS_WALKS);
        else {
          console.log(`${s.name}: a known estimate gap (${gap})`);
          expectFollowed(s.name, x, CORPUS_WALKS, ESTIMATE_GAP);
          const uniform = printed({ name: s.name, input: { ...s.input, assumptions: { ...s.input.assumptions, weights: 'uniform' } } });
          expect(uniform === null ? null : isSafe(uniform.result), s.name).toBe(isSafe(x.result));
          if (uniform !== null) expectFollowed(`${s.name}, weights uniform`, uniform, CORPUS_WALKS);
        }
        walked.push({ name: s.name, safe: isSafe(x.result) });
      }
      expect([...KNOWN_ESTIMATE_GAPS.keys()].every((name) => sample.some((s) => s.name === name))).toBe(true);
      expect(walked.length).toBeGreaterThanOrEqual(30);
      for (const set of ['general', 'kept']) expect(walked.filter((w) => w.name.startsWith(`${set} `)).length, set).toBeGreaterThanOrEqual(15);
      expect(walked.filter((w) => w.safe).length).toBeGreaterThanOrEqual(15);
      expect(walked.filter((w) => !w.safe).length).toBeGreaterThanOrEqual(15);
    },
    TIMEOUT_MS * 2,
  );
});

describe('the walk itself', () => {
  const ring = printed({ name: CASES.rareRing.name, input: { ...CASES.rareRing, assumptions: DEFAULT_ASSUMPTIONS, cap: null } }) as Printed;

  /** Walk until one throws, or `walks` walks pass. */
  const firstFault = (walker: RecipeWalker, walks: number, safe = false): unknown => {
    const rng = makeRng(7);
    try {
      for (let i = 0; i < walks; i++) walkRecipe(walker, ring.input.state, rng, { maxActions: MAX_ACTIONS, safe });
    } catch (error) {
      return error;
    }
    return null;
  };
  /** The ring's walker with its printed recipe changed. */
  const withRecipe = (recipe: Recipe): RecipeWalker => ({ ...ring.walker, recipe });
  const withStep = (k: number, change: (s: Recipe['steps'][number]) => Recipe['steps'][number]): RecipeWalker =>
    withRecipe({ ...ring.recipe, steps: ring.recipe.steps.map((s, i) => (i === k ? change(s) : s)) });

  it('walks the result `solve` gives, with one spec per printed step', () => {
    const c = CASES.rareRing;
    expect(ring.result).toEqual(solve(c.state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false }));
    expect(ring.walker.printed.specs.length).toBe(ring.recipe.steps.length);
  });

  it('is on the player’s ring, a risky recipe of a few steps', () => {
    expect(ring.result.verdict).toBe('risky');
    expect(ring.recipe.steps.length).toBeGreaterThan(2);
  });

  it('ends at the goal or at a lost kept row on a risky step', () => {
    const rng = makeRng(11);
    const kinds = new Set<string>();
    for (let i = 0; i < 2_000; i++) {
      const w = walkRecipe(ring.walker, ring.input.state, rng, { maxActions: MAX_ACTIONS });
      kinds.add(w.end.kind);
      if (w.end.kind === 'lost') {
        expect(ring.recipe.steps[w.end.step]?.risk?.affixes).toContain(w.end.affix);
        expect(CASES.rareRing.target.affixes).toContain(w.end.affix);
      }
    }
    expect([...kinds].sort()).toEqual(['goal', 'lost']);
  });

  it('gives the first action at the start and moves the cursor on', () => {
    const d = recipeAction(ring.walker, START_CURSOR, ring.input.state);
    expect(d.kind).toBe('do');
    if (d.kind !== 'do') return;
    expect(d.cursor.step).toBe(0);
    const first = ring.recipe.steps[0];
    if (first?.craft == null) expect(d.action.kind).toBe('occultist');
    else expect(d.action).toEqual({ kind: 'cube', ...first.craft });
    // Every outcome that is neither the goal nor a loss moves the cursor: an Occultist step on to the next step.
    const a = analyzeAction(ring.walker.ctx, ring.input.state, ring.walker.target, d.action);
    expect(a).not.toBeNull();
    for (const o of a?.outcomes ?? []) {
      if (o.probability <= 0 || keptRowChanged(ring.input.state, d.action, o, ring.walker.target) !== null) continue;
      const next = cursorAfter(ring.walker, d.cursor, o.state);
      if (first?.kind === 'enchant' || first?.kind === 'lock') expect(next).toEqual({ step: 1, phase: 0 });
      else expect(next.step).toBeGreaterThanOrEqual(0);
    }
  });

  it('fails a loss on a step the recipe does not mark risky', () => {
    const fault = firstFault(withRecipe({ ...ring.recipe, steps: ring.recipe.steps.map((s) => ({ ...s, risk: null })) }), 2_000);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/not marked risky/);
  });

  it('fails a recipe that ends without the goal', () => {
    const cut: RecipeWalker = { ...ring.walker, printed: { ...ring.walker.printed, specs: ring.walker.printed.specs.slice(0, 1) } };
    const fault = firstFault(cut, 2_000);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/ends without the goal/);
  });

  it('fails an action the printed step does not name', () => {
    const k = ring.recipe.steps.findIndex((s) => s.craft !== null);
    const other = ring.recipe.steps.find((s, i) => i !== k && s.craft !== null && s.craft.recipe !== ring.recipe.steps[k]?.craft?.recipe);
    expect(other?.craft).toBeDefined();
    const fault = firstFault(withStep(k, (s) => ({ ...s, craft: other?.craft ?? null })), 50);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/the printed step names/);
  });

  it('fails a step acting on a starting affix it does not name', () => {
    const k = ring.recipe.steps.findIndex((s) => s.appliesTo.named.length > 0);
    expect(k).toBeGreaterThanOrEqual(0);
    const fault = firstFault(withStep(k, (s) => ({ ...s, appliesTo: { ...s.appliesTo, named: [] } })), 200);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/does not name/);
  });

  it('fails a printed stop condition that disagrees with the recipe', () => {
    const k = ring.recipe.steps.findIndex((s) => s.kind === 'add' || s.kind === 'change');
    expect(k).toBeGreaterThanOrEqual(0);
    const fault = firstFault(withStep(k, (s) => ({ ...s, want: s.want === null ? null : { ...s.want, need: s.want.need + 5 } })), 200);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/stop condition/);
  });

  it('fails a risky recipe walked as a safe one', () => {
    const fault = firstFault(ring.walker, 200, true);
    expect(fault).toBeInstanceOf(WalkFault);
    expect(String(fault)).toMatch(/of a safe recipe can change/);
  });

  it('fails a recipe that loops', () => {
    expect(() => walkRecipe(ring.walker, ring.input.state, makeRng(1), { maxActions: 0 })).toThrow(/no end after 0 actions/);
  });

  it('refuses a truncated recipe', () => {
    expect(() => recipeWalker(ring.walker.ctx, ring.walker.target, ring.walker.printed, { ...ring.recipe, steps: ring.recipe.steps.slice(1), omittedSteps: 1 })).toThrow(WalkFault);
  });
});
