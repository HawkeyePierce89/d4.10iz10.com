// The solver's entry point: from the current item, the target, the assumption
// settings and the prism inventory to a verdict and the recipe to print.
//
// The printed route is a straight recipe (recipe.ts), found by the exact
// recipe search (recipeSearch.ts). The unrestricted solver (π*: any decision
// rule) stays as the reference: it decides "impossible", supplies the
// search's admissible bounds and prefilters, and is named beside the recipe
// when it is clearly better (`SolveResult.reference`).
//
// - Done: the target is already met.
// - Impossible: the item or target fails a check up front, or no sequence of
//   legal actions reaches the goal even with every prism (the unrestricted
//   solver's answer).
// - Safe: a recipe that never changes a kept row (a row whose affix is in the
//   target, including one obtained along the way) reaches the goal with
//   certainty, using the prisms at hand.
// - Safe if you farm: such a recipe exists only with prisms the player does
//   not have. The verdict names the smallest set of missing prisms (singles
//   first, then pairs, and so on) whose safe recipe exists, the recommended
//   one with the fewest expected operations, and prints the at-hand risky
//   recipe separately (`alternative`). A set is searched only when the
//   unrestricted solver is safe with it, a cheap necessary condition.
// - Risky: no safe recipe; the recipe with the highest chance, then the
//   fewest expected operations, with the prisms at hand, else with the
//   smallest set of missing prisms that gives one.
// - No recipe: the unrestricted solver has a route and the recipe class has
//   none. A defect of the class, returned as plain data (`noRecipe`), never a
//   verdict of its own or an error.
//
// Every figure of the result (the recipe's steps, the materials, the chance,
// the shortfalls, the cost warning) is the printed recipe's own, from its
// exact evaluation (`evaluateRecipe`).
//
// Prism counts are read only as available or not: a prism is available when
// its count is positive or left blank. A positive count lower than the
// expected consumption never changes the verdict or the recipe; it only adds
// a non-blocking shortfall warning.
//
// The graph is explored through the safe actions with the prisms at hand
// first. Only when no safe recipe exists with them is it extended with the
// unsafe actions (for the risky bounds) and with every prism, safe actions
// first (for the prisms to farm); the graph with every action and every prism
// is explored only for a risky recipe that needs a missing prism. So prisms
// the player lacks, and unsafe actions, cannot push a safe solve over the
// state cap.
//
// The possibility assumptions (`families`, `chaoticDestination`) are
// re-solved with their alternative value (`checkDependence`); when the
// verdict or the printed recipe's shape (`recipeShape`) changes, or the
// re-solve hits the state cap, the result depends on them. Any other error of
// the re-solve is a bug and propagates. `solve` runs the check by default;
// the page runs it as a separate request after the main result is shown.
//
// A safe recipe whose expected operations exceed `EXPENSIVE_ROUTE_OPERATIONS`
// carries a cost warning: the verdict stays safe, and the warning names the
// prisms at zero whose availability alone gives a cheaper safe recipe.

import { gameIndex, type GameIndex } from '../data/gameData.ts';
import type { RulesContext } from '../rules/actions.ts';
import { ASSUMPTIONS, ASSUMPTION_IDS, POSSIBILITY_ASSUMPTIONS, alternativeValue } from '../rules/assumptions.ts';
import { checkItemState } from '../rules/state.ts';
import { checkTarget, isGoalMet } from '../rules/target.ts';
import { isPrismAvailable, type AssumptionId, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { buildContext, toAbstract, type AbstractActionAnalysis, type AbstractContext, type AbstractState } from './abstract.ts';
import { planSafe, type SafePlan } from './cost.ts';
import { CUBE_MATERIAL, OCCULTIST_MATERIAL } from './mdp.ts';
import { ExplorationCapError, GraphExplorer, restrictGraph, type ExploredGraph } from './explore.ts';
import { createProgressReporter, type ProgressReporter, type ProgressSink, type SolveStage } from './progress.ts';
import { evaluateRecipe, MAX_RECIPE_STEPS, RecipeAnalyses, recipeShape, toRecipe, truncateRecipe, type RecipeEvaluation, type RecipeStepSpec } from './recipe.ts';
import { costEqual, RecipeSearchCapError, riskyRecipeBound, safeRecipeBound, searchRecipe, type RecipeBound } from './recipeSearch.ts';
import { OPTIMAL, planRisky, type RiskyPlan } from './risky.ts';
import type { CheaperPrism, CostWarning, ExpectedMaterials, PrismShortfall, RiskyAlternative, RouteReference, SolveReason, SolveResult, VerdictKind } from './types.ts';

export interface SolveOptions {
  /** Game data; the committed Barbarian data by default. */
  index?: GameIndex;
  /** State cap of the exploration; hitting it throws `ExplorationCapError`. */
  cap?: number;
  /** Re-solve with the alternative possibility assumptions (default true). */
  checkDependence?: boolean;
  /**
   * Estimated operations above which a safe recipe carries a cost warning;
   * `EXPENSIVE_ROUTE_OPERATIONS` by default. The page never sets it, and it
   * does not cross the worker: tests lower it to exercise the warning.
   */
  expensiveRouteOperations?: number;
  /**
   * Receives the solve's progress reports, unthrottled. Worker-side only: it
   * never crosses the worker (the worker throttles it and posts the reports).
   */
  progress?: ProgressSink;
}

/** The options the solver core reads. */
interface CoreOptions extends Pick<SolveOptions, 'cap' | 'expensiveRouteOperations'> {
  /** Compute the cost warning (default true); the dependence check's re-solves only compare verdicts and recipe shapes. */
  costWarning?: boolean;
  /** Where the solve reports its progress. */
  reporter?: ProgressReporter;
  /** Receives the printed recipe in solver terms (`solveWithSpecs`, tests only). */
  onPrinted?: (printed: PrintedSpecs) => void;
}

/** The printed recipe in solver terms: its context and steps, for the walk test (`testRecipeWalk.ts`). */
export interface PrintedSpecs {
  actx: AbstractContext;
  specs: readonly RecipeStepSpec[];
}

/** A reporter that posts every report to `sink`; the caller (the worker) throttles. */
function reporterFor(sink: ProgressSink | undefined): ProgressReporter | undefined {
  return sink === undefined ? undefined : createProgressReporter(sink);
}

/**
 * Estimated expected crafting operations above which a safe recipe is
 * impractically expensive and carries a cost warning (`SolveResult.costWarning`).
 *
 * No regression case or probe is above it, and it was chosen when the
 * largest safe route in the exactness corpus (300 seeded random inputs) was
 * about 227 operations. So the warning rarely fires in practice; the tests
 * exercise it through a lowered threshold
 * (`SolveOptions.expensiveRouteOperations`).
 */
export const EXPENSIVE_ROUTE_OPERATIONS = 1_000;

/**
 * Chance by which the unrestricted route must beat the printed recipe before
 * the result names it (`SolveResult.reference`): a clearly better route, not
 * a rounding difference.
 */
export const REFERENCE_MARGIN = 0.01;

/** `SolveResult.shape` in the no-recipe state: no recipe step's shape has this form. */
export const NO_RECIPE_SHAPE: readonly string[] = ['noRecipe'];

/** Assumptions that only change probabilities: every number in a result rests on them. */
export const ESTIMATE_ASSUMPTIONS: readonly AssumptionId[] = ASSUMPTION_IDS.filter((id) => !ASSUMPTIONS[id].affectsPossibility);

function emptyResult(verdict: SolveResult['verdict'], reasons: readonly SolveReason[] = []): SolveResult {
  return {
    verdict,
    recipe: null,
    shape: [],
    alternative: null,
    reference: null,
    noRecipe: false,
    materials: null,
    successChance: verdict === 'done' ? 1 : 0,
    prismShortfalls: [],
    prismsToFarm: [],
    farmOptions: [],
    reasons,
    costWarning: null,
    dependsOn: [],
    dependenceChecked: false,
    estimates: false,
    estimateAssumptions: [],
  };
}

/** Prisms whose entered count is below the estimated expected consumption. */
export function prismShortfalls(inventory: PrismInventory, materials: ExpectedMaterials): PrismShortfall[] {
  const out: PrismShortfall[] = [];
  for (const [prism, expected] of Object.entries(materials.byPrism).sort(([a], [b]) => a.localeCompare(b))) {
    const count = inventory[prism];
    if (typeof count === 'number' && expected > count) out.push({ prism, expected, count });
  }
  return out;
}

/** Every combination of `k` items, in order. */
function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  const out: T[][] = [];
  items.forEach((item, i) => {
    for (const rest of combinations(items.slice(i + 1), k - 1)) out.push([item, ...rest]);
  });
  return out;
}

/**
 * Every smallest set of `missing` that passes `test`: singles first, then
 * pairs, and so on. Empty when no set passes.
 */
export function smallestSets<T>(missing: readonly string[], test: (set: readonly string[]) => T | null): { set: readonly string[]; value: T }[] {
  for (let k = 1; k <= missing.length; k++) {
    const found: { set: readonly string[]; value: T }[] = [];
    for (const set of combinations(missing, k)) {
      const value = test(set);
      if (value !== null) found.push({ set, value });
    }
    if (found.length > 0) return found;
  }
  return [];
}

/** Solver phases timed by `profileSolve`; each call is counted in the outermost phase it runs in. */
export const SOLVE_PHASES = ['exploreAtHand', 'planSafe', 'exploreFull', 'planRisky', 'recipe', 'farming', 'costWarning'] as const;
export type SolvePhase = (typeof SOLVE_PHASES)[number];
export type PhaseTimes = Record<SolvePhase, number>;

/** Runs a phase of the solve, timing it when profiling. */
type Clock = <T>(phase: SolvePhase, f: () => T) => T;

const untimed: Clock = (_phase, f) => f();

function phaseClock(times: PhaseTimes): Clock {
  let active = false;
  return (phase, f) => {
    if (active) return f();
    active = true;
    const t0 = performance.now();
    try {
      return f();
    } finally {
      times[phase] += performance.now() - t0;
      active = false;
    }
  };
}

interface Core {
  time: Clock;
  actx: AbstractContext;
  /** The per-solve cache of the recipe search and evaluation. */
  an: RecipeAnalyses;
  start: AbstractState;
  state: ItemState;
  inventory: PrismInventory;
  reporter: ProgressReporter | undefined;
  onPrinted: ((printed: PrintedSpecs) => void) | undefined;
}

/** A recipe the search found, evaluated as written from the start. */
interface Found {
  specs: readonly RecipeStepSpec[];
  evaluation: RecipeEvaluation;
  /**
   * Whether the recipe reaches the goal at all: the search's own chance, a
   * sum of exact products over the step chains' goal outcomes, is zero
   * exactly when none is reachable. The evaluation's chance comes from an
   * iterative evaluation and can sit a hair above zero on an all-loss cycle.
   */
  reachesGoal: boolean;
}

/** The recipe's exact figures; the search only returns admissible recipes, so a rejection is a solver fault. */
function evaluated(core: Core, specs: readonly RecipeStepSpec[]): RecipeEvaluation {
  const check = evaluateRecipe(core.an, core.start, specs);
  if (!check.admissible) throw new Error(`solver fault: the recipe search returned an inadmissible recipe (${check.rejection.kind} at step ${check.rejection.step})`);
  return check.evaluation;
}

/** The best recipe with `prisms` by `bound`'s ranking (safe or risky), evaluated; null when the class has none. */
function findRecipe(core: Core, bound: RecipeBound, prisms: readonly string[]): Found | null {
  const set = new Set(prisms);
  const { reporter } = core;
  return core.time('recipe', () => {
    const found = searchRecipe(core.an, core.start, bound, { usable: (p) => set.has(p), ...(reporter === undefined ? {} : { reporter }) });
    return found === null ? null : { specs: found.specs, evaluation: evaluated(core, found.specs), reachesGoal: found.successChance > 0 };
  });
}

/** The best safe recipe with `prisms`, on the safe-only graph `g` with them and its safe plan; null when none exists. */
function safeRecipe(core: Core, g: ExploredGraph, plan: SafePlan, prisms: readonly string[]): Found | null {
  if (plan.win.win[g.start] !== true) return null;
  return findRecipe(core, safeRecipeBound(core.an, g, plan), prisms);
}

/**
 * The best risky recipe with `prisms`, on the graph `g` with every action and
 * them and its risky plan; null when none exists. A recipe whose every end is
 * a loss is admissible, and the search returns it when the class has nothing
 * likelier: it is no route, so it counts as none (the no-recipe state names
 * π*'s route instead).
 */
function riskyRecipe(core: Core, g: ExploredGraph, plan: RiskyPlan, prisms: readonly string[]): Found | null {
  if ((plan.success[g.start] ?? 0) <= 0) return null;
  const found = findRecipe(core, riskyRecipeBound(core.an, g, plan), prisms);
  return found !== null && found.reachesGoal ? found : null;
}

/** A recipe's material totals as the result reports them. */
function materialsOf(found: Found): ExpectedMaterials {
  const { operations, prisms, materials } = found.evaluation;
  const byPrism: Record<string, number> = {};
  for (const [k, v] of Object.entries(materials)) {
    if (k !== CUBE_MATERIAL && k !== OCCULTIST_MATERIAL && v > 0) byPrism[k] = v;
  }
  return { operations, prisms, cube: materials[CUBE_MATERIAL] ?? 0, occultist: materials[OCCULTIST_MATERIAL] ?? 0, byPrism };
}

/** The fields of a result that describe the printed recipe: the recipe as printed, the full recipe's shape and its own figures. */
function printedRoute(core: Core, found: Found): Pick<SolveResult, 'recipe' | 'shape' | 'materials' | 'successChance' | 'prismShortfalls'> {
  const full = toRecipe(core.actx, core.state, found.specs, found.evaluation);
  const materials = materialsOf(found);
  return {
    recipe: truncateRecipe(full, MAX_RECIPE_STEPS),
    shape: recipeShape(full),
    materials,
    successChance: found.evaluation.successChance,
    prismShortfalls: prismShortfalls(core.inventory, materials),
  };
}

function recipeResult(core: Core, verdict: 'safe' | 'risky', found: Found): SolveResult {
  core.onPrinted?.({ actx: core.actx, specs: found.specs });
  return { ...emptyResult(verdict), ...printedRoute(core, found) };
}

/** The at-hand risky recipe of a safe-if-you-farm result, as its own list; null when none exists. */
function riskyAlternative(core: Core, found: Found | null): RiskyAlternative | null {
  if (found === null) return null;
  const full = toRecipe(core.actx, core.state, found.specs, found.evaluation);
  return { recipe: truncateRecipe(full, MAX_RECIPE_STEPS), successChance: found.evaluation.successChance, materials: materialsOf(found) };
}

/**
 * The cost warning for a recipe of `operations` estimated operations, or null
 * when it is not above `threshold` (`EXPENSIVE_ROUTE_OPERATIONS` by default).
 */
export function costWarningFor(operations: number, cheaperWith: readonly CheaperPrism[] | null, threshold: number = EXPENSIVE_ROUTE_OPERATIONS): CostWarning | null {
  return operations > threshold ? { operations, cheaperWith } : null;
}

function actionCount(g: ExploredGraph): number {
  let n = 0;
  for (const a of g.actions) n += a.length;
  return n;
}

/**
 * The reference of a recipe result (`SolveResult.reference`): the unrestricted
 * route when it is safe and the recipe is not, or when its chance beats the
 * recipe's by more than `REFERENCE_MARGIN`; null otherwise.
 */
export function referenceFor(unrestricted: RouteReference, recipeSafe: boolean, recipeChance: number): RouteReference | null {
  if (unrestricted.verdict === 'safe') return recipeSafe ? null : unrestricted;
  return unrestricted.successChance > recipeChance + REFERENCE_MARGIN ? unrestricted : null;
}

const SAFE_REFERENCE: RouteReference = { verdict: 'safe', successChance: 1 };

function solveCore(
  index: GameIndex,
  state: ItemState,
  target: Target,
  assumptions: Assumptions,
  inventory: PrismInventory,
  options: CoreOptions,
  time: Clock = untimed,
): SolveResult {
  const problems = checkItemState(index, state);
  if (problems.length > 0) return emptyResult('impossible', [{ kind: 'invalidItem', problems }]);
  if (isGoalMet(state, target)) return emptyResult('done');
  const reasons = checkTarget(index, state, target, assumptions);
  if (reasons.length > 0) return emptyResult('impossible', reasons);

  const rules: RulesContext = { index, assumptions };
  const all = index.prisms.map((p) => p.id);
  const available = all.filter((p) => isPrismAvailable(inventory, p));
  const missing = all.filter((p) => !isPrismAvailable(inventory, p));
  const actx = buildContext(rules, state, target, all);
  const start = toAbstract(actx, state);
  const usable = (prisms: readonly string[]) => {
    const set = new Set(prisms);
    return (a: { prism: string | null }) => a.prism === null || set.has(a.prism);
  };
  // Every graph comes from one explorer, so each extends the states and
  // actions the earlier ones built. `planSafe` only uses safe actions, so it
  // runs on graphs explored through safe actions alone.
  const { reporter } = options;
  const explorer = new GraphExplorer(actx, start, options.cap, reporter === undefined ? undefined : (count) => reporter.states(count));
  const enter = (stage: SolveStage): void => reporter?.stage(stage, explorer.examinedCount);
  const core: Core = { time, actx, an: new RecipeAnalyses(actx), start, state, inventory, reporter, onPrinted: options.onPrinted };
  const risky = (g: ExploredGraph) => planRisky(g, reporter);
  const inHand = missing.length === 0 ? undefined : usable(available);
  const safeOnly = (keep?: (a: AbstractActionAnalysis) => boolean) => (a: AbstractActionAnalysis) => a.safe && (keep === undefined || keep(a));

  enter('safeSearch');
  const safeAtHandGraph = time('exploreAtHand', () => explorer.graph(safeOnly(inHand)));
  const safeAtHand = time('planSafe', () => planSafe(safeAtHandGraph));
  const unrestrictedSafeAtHand = safeAtHand.win.win[safeAtHandGraph.start] === true;

  // The cost warning of a safe recipe result that uses `prisms`; the
  // candidates are the other missing prisms. The safe-only graph with every
  // prism is explored only for an expensive recipe with a candidate (the
  // farming analysis may have explored it already); past the state cap the
  // prisms are not evaluated (`cheaperWith` is null). A candidate counts when
  // the safe recipe with it costs fewer operations; a restriction with no
  // action beyond the base graph is the base graph itself, so it is skipped.
  let fullSafeGraph: ExploredGraph | null = null;
  const threshold = options.expensiveRouteOperations ?? EXPENSIVE_ROUTE_OPERATIONS;
  const withWarning = (result: SolveResult, base: ExploredGraph, prisms: readonly string[]): SolveResult => {
    const operations = result.materials?.operations ?? 0;
    if (options.costWarning === false || operations <= threshold) return result;
    const used = new Set(prisms);
    const candidates = missing.filter((p) => !used.has(p));
    const cheaperWith = time('costWarning', (): CheaperPrism[] | null => {
      if (candidates.length === 0) return [];
      enter('prisms');
      try {
        fullSafeGraph ??= explorer.graph(safeOnly());
      } catch (error) {
        if (error instanceof ExplorationCapError) return null;
        throw error;
      }
      const fullSafe = fullSafeGraph;
      const baseActions = actionCount(base);
      const out: CheaperPrism[] = [];
      for (const prism of candidates) {
        // Each candidate's search enters the recipe stage; its own graph and plan are prism work.
        enter('prisms');
        const set = [...prisms, prism];
        const g = restrictGraph(fullSafe, usable(set));
        if (actionCount(g) === baseActions) continue;
        const found = safeRecipe(core, g, planSafe(g), set);
        const ops = found?.evaluation.operations;
        if (ops !== undefined && ops < operations && !costEqual(ops, operations)) out.push({ prism, operations: ops });
      }
      return out.sort((x, y) => x.operations - y.operations || x.prism.localeCompare(y.prism));
    });
    return { ...result, costWarning: costWarningFor(operations, cheaperWith, threshold) };
  };

  if (unrestrictedSafeAtHand) {
    const found = safeRecipe(core, safeAtHandGraph, safeAtHand, available);
    if (found !== null) return withWarning(recipeResult(core, 'safe', found), safeAtHandGraph, available);
  }

  // No safe recipe with the prisms at hand: the risky search needs the unsafe
  // actions too, and the farming analysis needs every prism.
  enter('allRoutes');
  const atHand = time('exploreAtHand', () => explorer.graph(inHand));
  const riskyAtHand = time('planRisky', () => risky(atHand));
  let atHandRecipe: Found | null | undefined;
  const atHandRisky = (): Found | null => (atHandRecipe ??= riskyRecipe(core, atHand, riskyAtHand, available));

  if (missing.length > 0) enter('prisms');
  const fullSafe = missing.length === 0 ? null : time('exploreFull', () => explorer.graph(safeOnly()));
  const fullSafePlan = fullSafe === null ? null : time('planSafe', () => planSafe(fullSafe));
  fullSafeGraph = fullSafe;
  const unrestrictedSafe = unrestrictedSafeAtHand || (fullSafe !== null && fullSafePlan?.win.win[fullSafe.start] === true);
  // The sets of missing prisms π* has a safe route with, and a route at all
  // with (and its chance): the no-recipe state names the smallest.
  const safeRoutes: { set: readonly string[] }[] = [];
  const routes: { set: readonly string[]; chance: number }[] = [];
  if (fullSafe !== null && fullSafePlan !== null && fullSafePlan.win.win[fullSafe.start] === true) {
    // The unrestricted safe plan with a set is a necessary condition for a
    // safe recipe with it; only the sets that pass it are searched.
    const sets = time('farming', () =>
      smallestSets(missing, (set) => {
        // The previous set's search left the recipe stage; this set's graph and plan are prism work.
        enter('prisms');
        const prisms = [...available, ...set];
        const g = set.length === missing.length ? fullSafe : restrictGraph(fullSafe, usable(prisms));
        const plan = set.length === missing.length ? fullSafePlan : planSafe(g);
        if (plan.win.win[g.start] === true) safeRoutes.push({ set });
        const found = safeRecipe(core, g, plan, prisms);
        return found === null ? null : { g, found };
      }),
    );
    const cost = (o: (typeof sets)[number]): [number, number] => [o.value.found.evaluation.operations, o.value.found.evaluation.prisms];
    const ranked = [...sets].sort((x, y) => {
      const [xo, xp] = cost(x);
      const [yo, yp] = cost(y);
      return (costEqual(xo, yo) ? 0 : xo - yo) || (costEqual(xp, yp) ? 0 : xp - yp);
    });
    const best = ranked[0];
    if (best !== undefined) {
      const prisms = [...available, ...best.set];
      return {
        ...withWarning(recipeResult(core, 'safe', best.value.found), best.value.g, prisms),
        verdict: 'safeNeedsPrisms',
        prismsToFarm: best.set,
        farmOptions: ranked.map((o) => o.set),
        alternative: riskyAlternative(core, atHandRisky()),
        reference: unrestrictedSafeAtHand ? SAFE_REFERENCE : null,
      };
    }
  }

  const atHandChance = riskyAtHand.success[atHand.start] ?? 0;
  const atHandFound = atHandRisky();
  if (atHandFound !== null) {
    const unrestricted: RouteReference = unrestrictedSafe ? SAFE_REFERENCE : { verdict: 'risky', successChance: atHandChance };
    const result = recipeResult(core, 'risky', atHandFound);
    return { ...result, reference: referenceFor(unrestricted, false, result.successChance) };
  }

  // No recipe with the prisms at hand: one that needs a prism the player
  // lacks takes every action with every prism.
  let fullChance = atHandChance;
  if (missing.length > 0) {
    enter('allRoutes');
    const full = time('exploreFull', () => explorer.graph());
    const fullRisky = time('planRisky', () => risky(full));
    fullChance = fullRisky.success[full.start] ?? 0;
    if (fullChance <= 0) return emptyResult('impossible', [{ kind: 'unreachable' }]);
    enter('prisms');
    // A set is searched only when the unrestricted solver has a route with
    // it; the sets are ranked by their recipe's chance, then its operations.
    const sets = time('farming', () =>
      smallestSets(missing, (set) => {
        // The previous set's risky plan and search left their own stages; this set's graph is prism work.
        enter('prisms');
        const prisms = [...available, ...set];
        const g = set.length === missing.length ? full : restrictGraph(full, usable(prisms));
        const plan = set.length === missing.length ? fullRisky : risky(g);
        const chance = plan.success[g.start] ?? 0;
        if (chance > 0) routes.push({ set, chance });
        const found = riskyRecipe(core, g, plan, prisms);
        return found === null ? null : { found, unrestricted: plan.success[g.start] ?? 0 };
      }),
    );
    const ranked = [...sets].sort((x, y) => {
      const xe = x.value.found.evaluation;
      const ye = y.value.found.evaluation;
      if (Math.abs(xe.successChance - ye.successChance) > OPTIMAL) return ye.successChance - xe.successChance;
      return costEqual(xe.operations, ye.operations) ? 0 : xe.operations - ye.operations;
    });
    const best = ranked[0];
    if (best !== undefined) {
      const unrestricted: RouteReference = unrestrictedSafe ? SAFE_REFERENCE : { verdict: 'risky', successChance: best.value.unrestricted };
      const result = recipeResult(core, 'risky', best.value.found);
      return {
        ...result,
        prismsToFarm: best.set,
        farmOptions: ranked.map((o) => o.set),
        reference: referenceFor(unrestricted, false, result.successChance),
      };
    }
  }
  if (fullChance <= 0 && !unrestrictedSafe) return emptyResult('impossible', [{ kind: 'unreachable' }]);

  // The unrestricted solver has a route and the recipe class has none: the
  // verdict, the chance and the prisms to farm are π*'s. No recipe was found
  // with any set, so every set was tried above: the smallest ones are named.
  const noRecipe = (verdict: VerdictKind, reference: RouteReference, farm: readonly (readonly string[])[]): SolveResult => ({
    ...emptyResult(verdict),
    shape: NO_RECIPE_SHAPE,
    reference,
    noRecipe: true,
    prismsToFarm: farm[0] ?? [],
    farmOptions: farm,
  });
  if (unrestrictedSafeAtHand) return noRecipe('safe', SAFE_REFERENCE, []);
  if (unrestrictedSafe) return noRecipe('safeNeedsPrisms', SAFE_REFERENCE, smallest(safeRoutes).map((r) => r.set));
  if (atHandChance > 0) return noRecipe('risky', { verdict: 'risky', successChance: atHandChance }, []);
  const ranked = smallest(routes).sort((x, y) => y.chance - x.chance);
  return noRecipe('risky', { verdict: 'risky', successChance: ranked[0]?.chance ?? fullChance }, ranked.map((r) => r.set));
}

/** The entries with the fewest prisms, in their order. */
function smallest<T extends { set: readonly string[] }>(xs: readonly T[]): T[] {
  const min = Math.min(...xs.map((x) => x.set.length));
  return xs.filter((x) => x.set.length === min);
}

/** The core options of a main solve: its progress reporter. */
function mainOptions(options: Omit<SolveOptions, 'checkDependence'>): CoreOptions {
  const reporter = reporterFor(options.progress);
  return { ...options, ...(reporter === undefined ? {} : { reporter }) };
}

function sameArray<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * Solve without the dependence check, timing each phase: the performance
 * test's breakdown. The result equals `solve(..., { checkDependence: false })`.
 */
export function profileSolve(
  state: ItemState,
  target: Target,
  assumptions: Assumptions,
  inventory: PrismInventory,
  options: Omit<SolveOptions, 'checkDependence'> = {},
): { result: SolveResult; phases: PhaseTimes } {
  const phases = Object.fromEntries(SOLVE_PHASES.map((p) => [p, 0])) as PhaseTimes;
  const result = solveCore(options.index ?? gameIndex, state, target, assumptions, inventory, mainOptions(options), phaseClock(phases));
  return { result: { ...result, dependsOn: [], dependenceChecked: !needsDependenceCheck(result), ...estimatesOf(result) }, phases };
}

/**
 * Solve without the dependence check, and return the printed recipe in solver
 * terms with the result (null without a recipe). Tests only: the walk test
 * plays the full recipe against the rules layer. The result equals
 * `solve(..., { checkDependence: false })`.
 */
export function solveWithSpecs(
  state: ItemState,
  target: Target,
  assumptions: Assumptions,
  inventory: PrismInventory,
  options: Omit<SolveOptions, 'checkDependence' | 'progress'> = {},
): { result: SolveResult; printed: PrintedSpecs | null } {
  let printed: PrintedSpecs | null = null;
  const result = solveCore(options.index ?? gameIndex, state, target, assumptions, inventory, {
    ...options,
    onPrinted: (p) => {
      printed = p;
    },
  });
  return { result: { ...result, dependsOn: [], dependenceChecked: !needsDependenceCheck(result), ...estimatesOf(result) }, printed };
}

function estimatesOf(result: SolveResult): Pick<SolveResult, 'estimates' | 'estimateAssumptions'> {
  const estimates = result.verdict !== 'done' && result.verdict !== 'impossible';
  return { estimates, estimateAssumptions: estimates ? ESTIMATE_ASSUMPTIONS : [] };
}

/** The part of a main result the dependence check compares against. */
export interface DependenceMain {
  verdict: VerdictKind;
  /** The main result's recipe shape (`SolveResult.shape`; `NO_RECIPE_SHAPE` in the no-recipe state). */
  shape: readonly string[];
}

/**
 * Whether a result's dependence on the possibility assumptions needs a
 * check. A done verdict, and an impossible verdict for an invalid item, are
 * settled before any assumption is read, so they have no alternative to
 * check.
 */
export function needsDependenceCheck(result: Pick<SolveResult, 'verdict' | 'reasons'>): boolean {
  if (result.verdict === 'done') return false;
  if (result.verdict === 'impossible' && result.reasons.length > 0 && result.reasons.every((r) => r.kind === 'invalidItem')) return false;
  return true;
}

/**
 * The possibility assumptions the main result depends on: re-solve with each
 * one's alternative value; when the verdict or the printed recipe's shape
 * changes, or the re-solve hits the state cap, the result depends on it. Any
 * other error of a re-solve propagates.
 */
export function checkDependence(
  state: ItemState,
  target: Target,
  assumptions: Assumptions,
  inventory: PrismInventory,
  main: DependenceMain,
  options: Omit<SolveOptions, 'checkDependence'> = {},
): AssumptionId[] {
  const index = options.index ?? gameIndex;
  const dependsOn: AssumptionId[] = [];
  const alternatives = POSSIBILITY_ASSUMPTIONS.flatMap((id) => {
    const value = alternativeValue(id, assumptions[id]);
    return value === undefined ? [] : [{ id, value }];
  });
  const reporter = reporterFor(options.progress);
  for (const [k, { id, value: alternative }] of alternatives.entries()) {
    reporter?.alternative(k + 1, alternatives.length);
    let other: SolveResult;
    try {
      other = solveCore(index, state, target, { ...assumptions, [id]: alternative }, inventory, {
        ...options,
        costWarning: false,
        ...(reporter === undefined ? {} : { reporter }),
      });
    } catch (error) {
      // The alternative can explore more states or search more recipes than
      // the main solve (and hit a cap). The main result stands; independence
      // is not shown, so the result is marked as depending on the rule.
      // Anything else is a bug.
      if (!(error instanceof ExplorationCapError) && !(error instanceof RecipeSearchCapError)) throw error;
      dependsOn.push(id);
      continue;
    }
    if (other.verdict !== main.verdict || !sameArray(other.shape, main.shape)) dependsOn.push(id);
  }
  return dependsOn;
}

/**
 * Plan from the current item to the target. Throws `ExplorationCapError`
 * when the state space exceeds the cap. With `checkDependence: false` the
 * result's `dependsOn` is empty and `dependenceChecked` tells whether that
 * empty list means independence; `checkDependence` runs the check later.
 */
export function solve(state: ItemState, target: Target, assumptions: Assumptions, inventory: PrismInventory, options: SolveOptions = {}): SolveResult {
  const index = options.index ?? gameIndex;
  const result = solveCore(index, state, target, assumptions, inventory, mainOptions(options));
  const check = options.checkDependence ?? true;
  const main: DependenceMain = { verdict: result.verdict, shape: result.shape };
  const { checkDependence: _check, ...rest } = options;
  const dependsOn = check ? checkDependence(state, target, assumptions, inventory, main, { ...rest, index }) : [];
  return { ...result, dependsOn, dependenceChecked: check || !needsDependenceCheck(result), ...estimatesOf(result) };
}
