// The exhaustive reference for the recipe search (recipeSearch.ts): every
// recipe of the class up to a small number of steps, each evaluated on its
// own product chain (`evaluateRecipe`), ranked as whole recipes from the
// start. It shares only the class's definition with the search (the
// candidate steps, the canonical order, the rule on actions inside a step);
// the memo, the bounds, the belief normalisation and the combination of a
// step with the best rest are the search's alone. For tests on small inputs.
// Not imported by app code.

import { isAbstractGoal, type AbstractState } from './abstract.ts';
import { evaluateRecipe, propagateStep, type RecipeAnalyses, type RecipeStepSpec } from './recipe.ts';
import { classSteps, compareStepKeys, costEqual, historyAfter, recipeClassAdmits, START_HISTORY, stepKey, type RecipeHistory } from './recipeSearch.ts';
import { OPTIMAL } from './risky.ts';

export interface ReferenceRecipe {
  specs: RecipeStepSpec[];
  keys: string[];
  successChance: number;
  operations: number;
  prisms: number;
  /** No step can change a kept row, and the goal is sure. */
  safe: boolean;
}

/**
 * Every admissible recipe of the class from `start` with 1 to `maxSteps`
 * steps, in enumeration order. A prefix is extended while some mass is out
 * of the goal; it is a recipe once none is.
 */
export function enumerateRecipes(an: RecipeAnalyses, start: AbstractState, maxSteps: number, usable: (prism: string) => boolean = () => true): ReferenceRecipe[] {
  const { actx } = an;
  const admit = recipeClassAdmits(actx, usable);
  const out: ReferenceRecipe[] = [];
  const walk = (prefix: RecipeStepSpec[], belief: ReadonlyMap<number, number>, h: RecipeHistory): void => {
    const live = [...belief.entries()].filter(([, p]) => p > 0);
    if (live.length === 0) {
      if (prefix.length === 0) return;
      const r = evaluateRecipe(an, start, prefix);
      if (!r.admissible) throw new Error(`the reference reached an inadmissible recipe: ${JSON.stringify(r.rejection)}`);
      const e = r.evaluation;
      out.push({
        specs: [...prefix],
        keys: prefix.map(stepKey),
        successChance: e.successChance,
        operations: e.operations,
        prisms: e.prisms,
        safe: e.steps.every((f) => f.keptHits.length === 0) && e.successChance >= 1 - 1e-12,
      });
      return;
    }
    if (prefix.length >= maxSteps) return;
    const states = live.map(([code]) => an.state(code));
    for (const spec of classSteps(actx, states, h, usable)) {
      const step = propagateStep(an, spec, prefix.length, new Map(live), admit);
      if (!step.admissible) continue;
      walk([...prefix, spec], step.flow.exit, historyAfter(actx, h, spec));
    }
  };
  walk([], isAbstractGoal(actx, start) ? new Map() : new Map([[an.code(start), 1]]), START_HISTORY);
  return out;
}

/** `a` ranks above `b` in the plan's ranking of whole recipes. */
export function ranksAbove(kind: 'safe' | 'risky', a: ReferenceRecipe, b: ReferenceRecipe): boolean {
  if (kind === 'risky' && Math.abs(a.successChance - b.successChance) > OPTIMAL) return a.successChance > b.successChance;
  if (!costEqual(a.operations, b.operations)) return a.operations < b.operations;
  if (kind === 'safe' && !costEqual(a.prisms, b.prisms)) return a.prisms < b.prisms;
  if (a.specs.length !== b.specs.length) return a.specs.length < b.specs.length;
  return compareStepKeys(a.keys, b.keys) < 0;
}

/** The best recipe by the ranking of `kind` (only safe ones for `safe`); null when there is none. */
export function bestReference(recipes: readonly ReferenceRecipe[], kind: 'safe' | 'risky'): ReferenceRecipe | null {
  let best: ReferenceRecipe | null = null;
  for (const r of recipes) {
    if (kind === 'safe' && !r.safe) continue;
    if (best === null || ranksAbove(kind, r, best)) best = r;
  }
  return best;
}
