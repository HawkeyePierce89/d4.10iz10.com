// Following a solved safe plan after an anticipated outcome, without solving
// again. The result's policy table (`SolveResult.policy`) names the
// policy's action at every state it can reach, keyed in the context built on
// the plan's origin, and its expected use from there. `followPlan` rebuilds
// that context, maps the new item into it and explores only the policy's
// action at each state it can still reach (`explorePolicy`), instead of
// every legal action. The result is built on the same path as a fresh safe
// result (`buildSafeResult`).
//
// Two shortcuts keep it within the main thread's budget, both exact:
// - The graph holds one action per state, from a policy that reaches the
//   goal with certainty from every state of its table. So the graph is
//   winning exactly when every non-goal state in it kept its action, which
//   is what `planSafe` would find, without its fixpoints and cost search.
// - The expected use comes from the table: the solve that made the plan
//   evaluated the policy at every state it can reach. Evaluating it again
//   from the new start gives the same values up to the iteration's tolerance.
//
// The followed result has no risky alternatives (`routes` is empty) and its
// dependence check has not run for the new item. Its cost warning carries
// the re-evaluated operations and the plan's prisms that would make the
// route cheaper (`cheaperWith`, with their estimates from the plan's origin),
// keeping only those still below the re-evaluated operations. When the plan
// had no warning, no prism was costed for it, so a followed step has none
// either rather than claim that no prism helps. The context depends on the
// origin only through its item type, so the page confirms a followed step
// with a plain solve of the new item, which agrees with it.
//
// It returns null, and the page solves normally, only when the plan cannot
// be followed: the verdict is not safe, the item type differs (or the item is
// not a valid item at all), the policy has no action for the new state (an
// outcome off the plan, or the goal), or a prism the remaining policy needs
// is gone. A row that becomes kept along the way is part of the plan: the
// policy never changes it, so it never causes a fallback.

import { gameIndex, type GameIndex } from '../data/gameData.ts';
import { checkItemState } from '../rules/state.ts';
import { isPrismAvailable, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { buildContext, stateKey, toAbstract, type AbstractContext, type AbstractState } from './abstract.ts';
import { ExplorationCapError, explorePolicy, type ExploredGraph } from './explore.ts';
import { buildSafeResult, costWarningFor, ESTIMATE_ASSUMPTIONS } from './solve.ts';
import type { SolveResult } from './types.ts';

export interface FollowOptions {
  /** Game data; the committed Barbarian data by default. */
  index?: GameIndex;
  /**
   * Estimated operations above which the followed route carries a cost
   * warning; `EXPENSIVE_ROUTE_OPERATIONS` by default. Pass the plan's solve
   * threshold. The page never sets it: tests lower it to exercise the warning.
   */
  expensiveRouteOperations?: number;
}

/** The solve a followed step continues. */
export interface FollowedPlan {
  target: Target;
  assumptions: Assumptions;
  result: SolveResult;
}

function mapped(actx: AbstractContext, state: ItemState): AbstractState | null {
  try {
    return toAbstract(actx, state);
  } catch {
    return null;
  }
}

/**
 * The previous safe plan followed from `item`, the outcome of its next step
 * (or of any later step it can reach); null when it cannot be followed.
 */
export function followPlan(prev: FollowedPlan, item: ItemState, inventory: PrismInventory, options: FollowOptions = {}): SolveResult | null {
  const { result, target, assumptions } = prev;
  const { policy } = result;
  if ((result.verdict !== 'safe' && result.verdict !== 'safeNeedsPrisms') || policy === null) return null;
  if (item.itemType !== policy.origin.itemType) return null;
  const index = options.index ?? gameIndex;
  if (checkItemState(index, item).length > 0) return null;

  let actx: AbstractContext;
  try {
    actx = buildContext({ index, assumptions }, policy.origin, target, index.prisms.map((p) => p.id));
  } catch {
    return null;
  }
  const start = mapped(actx, item);
  if (start === null) return null;
  if (policy.entries[stateKey(start)] === undefined) return null;

  const farm = new Set(result.prismsToFarm);
  const usable = (prism: string | null) => prism === null || farm.has(prism) || isPrismAvailable(inventory, prism);
  let g: ExploredGraph;
  try {
    g = explorePolicy(actx, start, (key) => policy.entries[key], { keep: (a) => usable(a.prism) });
  } catch (error) {
    // The policy reaches no more states than the solve that made it explored,
    // so the default cap is not expected here; if it is hit, the normal solve
    // reports it. Anything else is a bug and propagates.
    if (error instanceof ExplorationCapError) return null;
    throw error;
  }
  // Winning exactly when no state the policy can reach lost its action.
  if (g.goal.some((goal, s) => !goal && (g.actions[s]?.length ?? 0) === 0)) return null;
  const policyActions = g.goal.map((goal) => (goal ? -1 : 0));

  const followed = buildSafeResult(actx, item, inventory, g, policyActions, policy);
  const operations = followed.materials?.operations ?? 0;
  const warning = result.costWarning;
  return {
    ...followed,
    costWarning: warning === null ? null : costWarningFor(operations, warning.cheaperWith?.filter((c) => c.operations < operations) ?? null, options.expensiveRouteOperations),
    verdict: result.verdict,
    prismsToFarm: result.prismsToFarm,
    farmOptions: result.farmOptions,
    routes: [],
    dependsOn: result.dependsOn,
    dependenceChecked: false,
    estimates: true,
    estimateAssumptions: ESTIMATE_ASSUMPTIONS,
  };
}
