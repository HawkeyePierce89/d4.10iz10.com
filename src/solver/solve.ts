// The solver's entry point: from the current item, the target, the assumption
// settings and the prism inventory to a verdict and the recommended route.
//
// - Done: the target is already met.
// - Impossible: the item or target fails a check up front, or no sequence of
//   legal actions reaches the goal even with every prism.
// - Safe: a route that never changes a protected row reaches the goal with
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

import { gameIndex, type GameIndex } from '../data/gameData.ts';
import type { Action, RulesContext } from '../rules/actions.ts';
import { ASSUMPTIONS, ASSUMPTION_IDS, POSSIBILITY_ASSUMPTIONS, alternativeValue } from '../rules/assumptions.ts';
import { checkItemState } from '../rules/state.ts';
import { checkTarget, isGoalMet } from '../rules/target.ts';
import { isPrismAvailable, type AssumptionId, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { buildContext, toAbstract, type AbstractActionAnalysis, type AbstractContext } from './abstract.ts';
import { evaluatePolicy, planSafe, type SafePlan } from './cost.ts';
import { ExplorationCapError, GraphExplorer, restrictGraph, type ExploredGraph } from './explore.ts';
import { planRisky, riskyRouteValues, type RiskyPlan } from './risky.ts';
import { expandRoute, nextStep, policySteps, readyRowWarnings, toExpectedMaterials } from './steps.ts';
import type { ExpectedMaterials, PrismShortfall, RiskyRoute, SolveReason, SolveResult, VerdictKind } from './types.ts';

export interface SolveOptions {
  /** Game data; the committed Barbarian data by default. */
  index?: GameIndex;
  /** State cap of the exploration; hitting it throws `ExplorationCapError`. */
  cap?: number;
  /** Re-solve with the alternative possibility assumptions (default true). */
  checkDependence?: boolean;
}

/** Assumptions that only change probabilities: every number in a result rests on them. */
export const ESTIMATE_ASSUMPTIONS: readonly AssumptionId[] = ASSUMPTION_IDS.filter((id) => !ASSUMPTIONS[id].affectsPossibility);

function emptyResult(verdict: SolveResult['verdict'], reasons: readonly SolveReason[] = []): SolveResult {
  return {
    verdict,
    next: null,
    steps: [],
    policySteps: [],
    materials: null,
    successChance: verdict === 'done' ? 1 : 0,
    readyRowWarnings: [],
    prismShortfalls: [],
    prismsToFarm: [],
    farmOptions: [],
    routes: [],
    reasons,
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
export const SOLVE_PHASES = ['exploreAtHand', 'planSafe', 'exploreFull', 'farming', 'planRisky', 'routeValues', 'safeResult'] as const;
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
}

function safeResult(core: Core, g: ExploredGraph, plan: SafePlan): SolveResult {
  return core.time('safeResult', () => buildSafeResult(core, g, plan));
}

function buildSafeResult(core: Core, g: ExploredGraph, plan: SafePlan): SolveResult {
  const { policy } = plan.ssp;
  const a = g.analyses[g.start]?.[policy[g.start] ?? -1];
  if (a === undefined) throw new Error('the safe plan has no action at the start');
  const next = nextStep(core.actx, core.state, a);
  const ctx = { state: core.state, step: next };
  const use = evaluatePolicy(g, policy, g.start);
  const materials = toExpectedMaterials(use.operations, use.prisms, use.materials);
  const all = policySteps(g, policy, ctx);
  return {
    ...emptyResult('safe'),
    next,
    steps: expandRoute(g, policy, { next: ctx }),
    policySteps: all,
    materials,
    successChance: 1,
    readyRowWarnings: readyRowWarnings(all),
    prismShortfalls: prismShortfalls(core.inventory, materials),
  };
}

interface RankedRoute {
  route: RiskyRoute;
  /** Index of the first action at the start. */
  first: number;
}

function riskyRoutes(core: Core, g: ExploredGraph, plan: RiskyPlan): RankedRoute[] {
  return core.time('routeValues', () => rankRoutes(core, g, plan));
}

function rankRoutes(core: Core, g: ExploredGraph, plan: RiskyPlan): RankedRoute[] {
  return riskyRouteValues(g, plan).map((r) => {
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
    readyRowWarnings: readyRowWarnings(all),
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
  cap: number | undefined,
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
  if (start === null) throw new Error('the current item does not match its own context');
  const usable = (prisms: readonly string[]) => {
    const set = new Set(prisms);
    return (a: { prism: string | null }) => a.prism === null || set.has(a.prism);
  };
  const core: Core = { time, actx, state, inventory };

  // Every graph comes from one explorer, so each extends the states and
  // actions the earlier ones built. `planSafe` only uses safe actions, so it
  // runs on graphs explored through safe actions alone.
  const explorer = new GraphExplorer(actx, start, cap);
  const inHand = missing.length === 0 ? undefined : usable(available);
  const safeOnly = (keep?: (a: AbstractActionAnalysis) => boolean) => (a: AbstractActionAnalysis) => a.safe && (keep === undefined || keep(a));

  const safeAtHandGraph = time('exploreAtHand', () => explorer.graph(safeOnly(inHand)));
  const safeAtHand = time('planSafe', () => planSafe(safeAtHandGraph));
  if (safeAtHand.win.win[safeAtHandGraph.start] === true) return safeResult(core, safeAtHandGraph, safeAtHand);

  // Not safe with the prisms at hand: the risky search needs the unsafe
  // actions too, and the farming analysis needs every prism.
  const atHand = time('exploreAtHand', () => explorer.graph(inHand));
  const riskyAtHand = time('planRisky', () => planRisky(atHand));

  const fullSafe = missing.length === 0 ? null : time('exploreFull', () => explorer.graph(safeOnly()));
  const fullSafePlan = fullSafe === null ? null : time('planSafe', () => planSafe(fullSafe));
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
      return {
        ...safeResult(core, best.value.g, best.value.plan),
        verdict: 'safeNeedsPrisms',
        prismsToFarm: best.set,
        farmOptions: ranked.map((o) => o.set),
        routes: riskyRoutes(core, atHand, riskyAtHand).map((r) => r.route),
      };
    }
  }

  const risky = riskyResult(core, atHand, riskyAtHand);
  if (risky !== null) return risky;

  // Only a risky route that needs a prism the player lacks is left: that
  // takes every action with every prism.
  if (missing.length > 0) {
    const full = time('exploreFull', () => explorer.graph());
    const fullRisky = time('planRisky', () => planRisky(full));
    if ((fullRisky.success[full.start] ?? 0) <= 0) return emptyResult('impossible', [{ kind: 'unreachable' }]);
    const options = time('farming', () =>
      smallestSets(missing, (set) => {
        const g = set.length === missing.length ? full : restrictGraph(full, usable([...available, ...set]));
        const plan = set.length === missing.length ? fullRisky : planRisky(g);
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
  const result = solveCore(options.index ?? gameIndex, state, target, assumptions, inventory, options.cap, phaseClock(phases));
  return { result: { ...result, dependsOn: [], dependenceChecked: !needsDependenceCheck(result), ...estimatesOf(result) }, phases };
}

function estimatesOf(result: SolveResult): Pick<SolveResult, 'estimates' | 'estimateAssumptions'> {
  const estimates = result.verdict !== 'done' && result.verdict !== 'impossible';
  return { estimates, estimateAssumptions: estimates ? ESTIMATE_ASSUMPTIONS : [] };
}

function sameNext(a: Action | null, b: Action | null): boolean {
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
  for (const id of POSSIBILITY_ASSUMPTIONS) {
    const alternative = alternativeValue(id, assumptions[id]);
    if (alternative === undefined) continue;
    let other: SolveResult;
    try {
      other = solveCore(index, state, target, { ...assumptions, [id]: alternative }, inventory, options.cap);
    } catch (error) {
      // The alternative can explore more states than the main solve (and hit
      // the cap). The main result stands; independence is not shown, so the
      // result is marked as depending on the rule. Anything else is a bug.
      if (!(error instanceof ExplorationCapError)) throw error;
      dependsOn.push(id);
      continue;
    }
    if (other.verdict !== main.verdict || !sameNext(other.next?.action ?? null, main.next)) dependsOn.push(id);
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
  const result = solveCore(index, state, target, assumptions, inventory, options.cap);
  const check = options.checkDependence ?? true;
  const main: DependenceMain = { verdict: result.verdict, next: result.next?.action ?? null };
  const cap = options.cap === undefined ? {} : { cap: options.cap };
  const dependsOn = check ? checkDependence(state, target, assumptions, inventory, main, { index, ...cap }) : [];
  return { ...result, dependsOn, dependenceChecked: check || !needsDependenceCheck(result), ...estimatesOf(result) };
}
