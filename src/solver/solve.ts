// The solver's entry point: from the current item, the target, the assumption
// settings and the prism inventory to a verdict and the recommended route.
//
// - Done: the target is already met.
// - Impossible: the item or target fails a check up front, or no sequence of
//   legal actions reaches the goal even with every prism.
// - Safe: a route that never changes a kept row (a row whose affix is in the
//   target, including one obtained along the way) reaches the goal with
//   certainty, using the prisms at hand.
// - Safe if you farm: such a route exists only with prisms the player does
//   not have. The verdict names the smallest set of missing prisms (singles
//   first, then pairs, and so on) and lists the risky alternatives with the
//   prisms at hand separately.
// - Risky: no safe route; the routes are ranked by estimated chance of loss.
//
// Prism counts are read only as available or not: a prism is available when
// its count is positive or left blank. A positive count lower than the
// expected consumption never changes the verdict or the route; it only adds
// a non-blocking shortfall warning.
//
// The graph is explored through the safe actions with the prisms at hand
// first. Only when that is not safe is it extended with the unsafe actions
// (for the risky routes) and with every prism, safe actions first (for the
// prisms to farm); the graph with every action and every prism is explored
// only for a risky route that needs a missing prism. So prisms the player
// lacks, and unsafe actions, cannot push a safe solve over the state cap.
//
// The possibility assumptions (`families`, `chaoticDestination`) are
// re-solved with their alternative value (`checkDependence`); when the
// verdict or the next step changes, or the re-solve hits the state cap, the
// result depends on them. Any other error of the re-solve is a bug and
// propagates. `solve` runs the check by default; the page runs it as a
// separate request after the main result is shown.
//
// A safe result carries its policy as plain data (`policy`), so the page can
// follow it after an anticipated outcome (`followPlan`). The context depends
// on the item only through its item type, so the solve that confirms a
// followed step is a plain fresh solve from the new item.
//
// A safe route whose estimated operations exceed `EXPENSIVE_ROUTE_OPERATIONS`
// carries a cost warning: the verdict stays safe, and the warning names the
// prisms at zero whose availability alone would make the route cheaper.

import { gameIndex, type GameIndex } from '../data/gameData.ts';
import type { Action, RulesContext } from '../rules/actions.ts';
import { ASSUMPTIONS, ASSUMPTION_IDS, POSSIBILITY_ASSUMPTIONS, alternativeValue } from '../rules/assumptions.ts';
import { checkItemState } from '../rules/state.ts';
import { checkTarget, isGoalMet } from '../rules/target.ts';
import { isPrismAvailable, type AssumptionId, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { actionKey, buildContext, toAbstract, type AbstractActionAnalysis, type AbstractContext } from './abstract.ts';
import { planSafe, policyUse, safeOperationsFrom, type SafePlan } from './cost.ts';
import { ExplorationCapError, GraphExplorer, restrictGraph, type ExploredGraph } from './explore.ts';
import { createProgressReporter, type ProgressReporter, type ProgressSink, type SolveStage } from './progress.ts';
import { planRisky, riskyRouteValues, type RiskyPlan } from './risky.ts';
import { expandRoute, nextStep, policySteps, toExpectedMaterials } from './steps.ts';
import type { CheaperPrism, CostWarning, ExpectedMaterials, PlanPolicy, PrismShortfall, RiskyRoute, SolveReason, SolveResult, VerdictKind } from './types.ts';

export interface SolveOptions {
  /** Game data; the committed Barbarian data by default. */
  index?: GameIndex;
  /** State cap of the exploration; hitting it throws `ExplorationCapError`. */
  cap?: number;
  /** Re-solve with the alternative possibility assumptions (default true). */
  checkDependence?: boolean;
  /**
   * Estimated operations above which a safe route carries a cost warning;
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
  /** Compute the cost warning (default true); the dependence check's re-solves only compare verdicts and next steps. */
  costWarning?: boolean;
  /** Where the solve reports its progress. */
  reporter?: ProgressReporter;
  /**
   * Report the at-hand risky search's running value at the start as a lower
   * bound on the shown chance: the main solve only, whose result shows it.
   */
  reportChance?: boolean;
}

/** A reporter that posts every report to `sink`; the caller (the worker) throttles. */
function reporterFor(sink: ProgressSink | undefined): ProgressReporter | undefined {
  return sink === undefined ? undefined : createProgressReporter(sink, () => 0, 0);
}

/**
 * Estimated expected crafting operations above which a safe route is
 * impractically expensive and carries a cost warning (`SolveResult.costWarning`).
 *
 * Under the kept-row model no regression case or probe is above it: the
 * route it was chosen for, case 4's pants with every prism at zero (about
 * 2,850 operations), is risky now, and the largest safe route in a seeded
 * sample of 400 random inputs was about 181 operations. So the warning
 * rarely fires in practice; the tests exercise it through a lowered
 * threshold (`SolveOptions.expensiveRouteOperations`).
 */
export const EXPENSIVE_ROUTE_OPERATIONS = 1_000;

/** Relative margin below which two estimates count as equal: the value iteration's noise, not a cheaper route. */
const CHEAPER_MARGIN = 1e-9;

/** Assumptions that only change probabilities: every number in a result rests on them. */
export const ESTIMATE_ASSUMPTIONS: readonly AssumptionId[] = ASSUMPTION_IDS.filter((id) => !ASSUMPTIONS[id].affectsPossibility);

function emptyResult(verdict: SolveResult['verdict'], reasons: readonly SolveReason[] = []): SolveResult {
  return {
    verdict,
    next: null,
    steps: [],
    policySteps: [],
    policy: null,
    materials: null,
    successChance: verdict === 'done' ? 1 : 0,
    prismShortfalls: [],
    prismsToFarm: [],
    farmOptions: [],
    routes: [],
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
export const SOLVE_PHASES = ['exploreAtHand', 'planSafe', 'exploreFull', 'farming', 'planRisky', 'routeValues', 'safeResult', 'costWarning'] as const;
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
  state: ItemState;
  inventory: PrismInventory;
  /** Enters a stage of the progress report, with the state count. */
  enter: (stage: SolveStage) => void;
  reporter: ProgressReporter | undefined;
}

/**
 * The policy table of a safe plan: its action and expected use at every
 * non-goal state it can reach, from one evaluation of the policy.
 */
function planPolicy(g: ExploredGraph, policy: readonly number[], origin: ItemState, prisms: readonly string[]): PlanPolicy {
  const use = policyUse(g, policy, g.start);
  const entries: Record<string, string> = {};
  const materials: Record<string, ExpectedMaterials> = {};
  for (const s of use.reachable) {
    if (g.goal[s] === true) continue;
    const a = g.analyses[s]?.[policy[s] ?? -1];
    const key = g.keys[s];
    if (a === undefined || key === undefined) continue;
    entries[key] = actionKey(a.action);
    const u = use.at(s);
    materials[key] = toExpectedMaterials(u.operations, u.prisms, u.materials);
  }
  return { origin, prisms: [...prisms].sort(), entries, materials };
}

function safeResult(core: Core, g: ExploredGraph, plan: SafePlan, prisms: readonly string[]): SolveResult {
  return core.time('safeResult', () => {
    const { policy } = plan.ssp;
    return buildSafeResult(core.actx, core.state, core.inventory, g, policy, planPolicy(g, policy, core.state, prisms));
  });
}

/**
 * The safe result of a stationary safe `policy` on graph `g`, explored from
 * `state` under `actx`, with the plan's policy table: the next step, the
 * route, every policy step, the materials from the table at the start, and
 * the warnings. The verdict is `safe`; a caller that needs prisms sets the
 * rest. A fresh solve and a followed step both build their result here.
 */
export function buildSafeResult(
  actx: AbstractContext,
  state: ItemState,
  inventory: PrismInventory,
  g: ExploredGraph,
  policy: readonly number[],
  table: PlanPolicy,
): SolveResult {
  const a = g.analyses[g.start]?.[policy[g.start] ?? -1];
  if (a === undefined) throw new Error('the safe plan has no action at the start');
  const materials = table.materials[g.keys[g.start] ?? ''];
  if (materials === undefined) throw new Error('the plan has no expected use at the start');
  const next = nextStep(actx, state, a);
  const ctx = { state, step: next };
  const all = policySteps(g, policy, ctx);
  return {
    ...emptyResult('safe'),
    next,
    steps: expandRoute(g, policy, { next: ctx }),
    policySteps: all,
    policy: table,
    materials,
    successChance: 1,
    prismShortfalls: prismShortfalls(inventory, materials),
  };
}

/**
 * The cost warning for a route of `operations` estimated operations, or null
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
 * The prisms of `candidates` whose availability alone, added to `prisms`,
 * lowers the expected operations of the safe plan on `base` (the safe-only
 * graph with `prisms`), best first: one safe plan per prism on the
 * safe-only graph with every prism (`fullSafe`) restricted to `prisms` and
 * that prism. Only its expected operations from the start are needed, so it
 * is costed by `safeOperationsFrom`, which gives `planSafe`'s value there
 * without iterating the states the plan cannot reach. A restriction with no
 * action beyond `base` is `base` itself (it holds `base`, and both are the
 * states reachable from the start through the same filter), so it is
 * skipped.
 */
export function cheaperPrisms(fullSafe: ExploredGraph, base: { g: ExploredGraph; plan: SafePlan }, prisms: readonly string[], candidates: readonly string[]): CheaperPrism[] {
  const operations = base.plan.ssp.operations[base.g.start] ?? Infinity;
  const baseActions = actionCount(base.g);
  const out: CheaperPrism[] = [];
  for (const prism of candidates) {
    const set = new Set([...prisms, prism]);
    const g = restrictGraph(fullSafe, (a) => a.prism === null || set.has(a.prism));
    if (actionCount(g) === baseActions) continue;
    const ops = safeOperationsFrom(g, g.start);
    if (ops !== null && ops < operations * (1 - CHEAPER_MARGIN)) out.push({ prism, operations: ops });
  }
  return out.sort((x, y) => x.operations - y.operations || x.prism.localeCompare(y.prism));
}

interface RankedRoute {
  route: RiskyRoute;
  /** Index of the first action at the start. */
  first: number;
}

function riskyRoutes(core: Core, g: ExploredGraph, plan: RiskyPlan): RankedRoute[] {
  core.enter('riskyCost');
  return core.time('routeValues', () => rankRoutes(core, g, plan));
}

function rankRoutes(core: Core, g: ExploredGraph, plan: RiskyPlan): RankedRoute[] {
  const { reporter } = core;
  let sweeps = 0;
  return riskyRouteValues(g, plan, reporter === undefined ? undefined : () => reporter.pass(++sweeps)).map((r) => {
    const a = g.analyses[g.start]?.[r.first];
    if (a === undefined) throw new Error(`no action ${r.first} at the start`);
    const next = nextStep(core.actx, core.state, a);
    const route: RiskyRoute = {
      next,
      successChance: r.successChance,
      lossChance: r.lossChance,
      materials: toExpectedMaterials(r.operations, r.prisms, r.materials),
      steps: expandRoute(g, plan.policy, { first: r.first, lost: (s) => plan.lost[s] === true, next: { state: core.state, step: next } }),
    };
    return { route, first: r.first };
  });
}

function riskyResult(core: Core, g: ExploredGraph, plan: RiskyPlan): SolveResult | null {
  const ranked = riskyRoutes(core, g, plan);
  const best = ranked[0];
  if (best === undefined) return null;
  const { route } = best;
  const all = policySteps(g, plan.policy, { state: core.state, step: route.next }, best.first);
  return {
    ...emptyResult('risky'),
    next: route.next,
    steps: route.steps,
    policySteps: all,
    materials: route.materials,
    successChance: route.successChance,
    prismShortfalls: prismShortfalls(core.inventory, route.materials),
    routes: ranked.map((r) => r.route),
  };
}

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
  const core: Core = { time, actx, state, inventory, enter, reporter };
  const risky = (g: ExploredGraph, chance: boolean) => planRisky(g, reporter === undefined ? undefined : { reporter, ...(chance ? { chanceAt: g.start } : {}) });
  const inHand = missing.length === 0 ? undefined : usable(available);
  const safeOnly = (keep?: (a: AbstractActionAnalysis) => boolean) => (a: AbstractActionAnalysis) => a.safe && (keep === undefined || keep(a));

  enter('safeSearch');
  const safeAtHandGraph = time('exploreAtHand', () => explorer.graph(safeOnly(inHand)));
  const safeAtHand = time('planSafe', () => planSafe(safeAtHandGraph));

  // The cost warning of a safe result on `plan` over graph `g`, which uses
  // `prisms`; the candidates are the other missing prisms. The safe-only
  // graph with every prism is explored only for an expensive route with a
  // candidate (the farming analysis may have explored it already); past the
  // state cap the prisms are not evaluated (`cheaperWith` is null).
  let fullSafeGraph: ExploredGraph | null = null;
  const threshold = options.expensiveRouteOperations ?? EXPENSIVE_ROUTE_OPERATIONS;
  const withWarning = (result: SolveResult, plan: SafePlan, g: ExploredGraph, prisms: readonly string[]): SolveResult => {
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
      return cheaperPrisms(fullSafeGraph, { g, plan }, prisms, candidates);
    });
    return { ...result, costWarning: costWarningFor(operations, cheaperWith, threshold) };
  };

  if (safeAtHand.win.win[safeAtHandGraph.start] === true) {
    return withWarning(safeResult(core, safeAtHandGraph, safeAtHand, available), safeAtHand, safeAtHandGraph, available);
  }

  // Not safe with the prisms at hand: the risky search needs the unsafe
  // actions too, and the farming analysis needs every prism.
  enter('allRoutes');
  const atHand = time('exploreAtHand', () => explorer.graph(inHand));
  const riskyAtHand = time('planRisky', () => risky(atHand, options.reportChance === true));

  if (missing.length > 0) enter('prisms');
  const fullSafe = missing.length === 0 ? null : time('exploreFull', () => explorer.graph(safeOnly()));
  const fullSafePlan = fullSafe === null ? null : time('planSafe', () => planSafe(fullSafe));
  fullSafeGraph = fullSafe;
  if (fullSafe !== null && fullSafePlan?.win.win[fullSafe.start] === true) {
    const options = time('farming', () =>
      smallestSets(missing, (set) => {
        if (set.length === missing.length) return { g: fullSafe, plan: fullSafePlan };
        const g = restrictGraph(fullSafe, usable([...available, ...set]));
        const plan = planSafe(g);
        return plan.win.win[g.start] === true ? { g, plan } : null;
      }),
    );
    const cost = (o: (typeof options)[number]): [number, number] => [o.value.plan.ssp.operations[o.value.g.start] ?? Infinity, o.value.plan.ssp.prisms[o.value.g.start] ?? Infinity];
    const ranked = [...options].sort((x, y) => {
      const [xo, xp] = cost(x);
      const [yo, yp] = cost(y);
      return xo - yo || xp - yp;
    });
    const best = ranked[0];
    if (best !== undefined) {
      const prisms = [...available, ...best.set];
      return {
        ...withWarning(safeResult(core, best.value.g, best.value.plan, prisms), best.value.plan, best.value.g, prisms),
        verdict: 'safeNeedsPrisms',
        prismsToFarm: best.set,
        farmOptions: ranked.map((o) => o.set),
        routes: riskyRoutes(core, atHand, riskyAtHand).map((r) => r.route),
      };
    }
  }

  const atHandResult = riskyResult(core, atHand, riskyAtHand);
  if (atHandResult !== null) return atHandResult;

  // Only a risky route that needs a prism the player lacks is left: that
  // takes every action with every prism.
  if (missing.length > 0) {
    enter('allRoutes');
    const full = time('exploreFull', () => explorer.graph());
    const fullRisky = time('planRisky', () => risky(full, false));
    if ((fullRisky.success[full.start] ?? 0) <= 0) return emptyResult('impossible', [{ kind: 'unreachable' }]);
    enter('prisms');
    const options = time('farming', () =>
      smallestSets(missing, (set) => {
        const g = set.length === missing.length ? full : restrictGraph(full, usable([...available, ...set]));
        const plan = set.length === missing.length ? fullRisky : risky(g, false);
        if ((plan.success[g.start] ?? 0) <= 0) return null;
        return riskyResult(core, g, plan);
      }),
    );
    const ranked = [...options].sort(
      (x, y) => y.value.successChance - x.value.successChance || (x.value.materials?.operations ?? 0) - (y.value.materials?.operations ?? 0),
    );
    const best = ranked[0];
    if (best !== undefined) return { ...best.value, prismsToFarm: best.set, farmOptions: ranked.map((o) => o.set) };
  }
  return emptyResult('impossible', [{ kind: 'unreachable' }]);
}

/** The core options of a main solve: its progress reporter, and the chance bound reported. */
function mainOptions(options: Omit<SolveOptions, 'checkDependence'>): CoreOptions {
  const reporter = reporterFor(options.progress);
  return { ...options, ...(reporter === undefined ? {} : { reporter }), reportChance: true };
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

function estimatesOf(result: SolveResult): Pick<SolveResult, 'estimates' | 'estimateAssumptions'> {
  const estimates = result.verdict !== 'done' && result.verdict !== 'impossible';
  return { estimates, estimateAssumptions: estimates ? ESTIMATE_ASSUMPTIONS : [] };
}

/** The two next actions are the same, or both absent. */
export function sameNextAction(a: Action | null, b: Action | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The part of a main result the dependence check compares against. */
export interface DependenceMain {
  verdict: VerdictKind;
  /** The main result's next action, or null. */
  next: Action | null;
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
 * one's alternative value; when the verdict or the next step changes, or the
 * re-solve hits the state cap, the result depends on it. Any other error of
 * a re-solve propagates.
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
      // The alternative can explore more states than the main solve (and hit
      // the cap). The main result stands; independence is not shown, so the
      // result is marked as depending on the rule. Anything else is a bug.
      if (!(error instanceof ExplorationCapError)) throw error;
      dependsOn.push(id);
      continue;
    }
    if (other.verdict !== main.verdict || !sameNextAction(other.next?.action ?? null, main.next)) dependsOn.push(id);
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
  const main: DependenceMain = { verdict: result.verdict, next: result.next?.action ?? null };
  const { checkDependence: _check, ...rest } = options;
  const dependsOn = check ? checkDependence(state, target, assumptions, inventory, main, { ...rest, index }) : [];
  return { ...result, dependsOn, dependenceChecked: check || !needsDependenceCheck(result), ...estimatesOf(result) };
}
