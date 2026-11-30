// The unrestricted optimal policy π* of a solve, the way `solveCore` finds
// it: the safe plan with the prisms at hand; else the cheapest smallest set
// of prisms to farm; else the risky plan with the prisms at hand; else the
// risky plan of the cheapest smallest set of prisms to farm. For the list
// tests. Not imported by app code.

import { gameIndex } from '../data/gameData.ts';
import { checkItemState } from '../rules/state.ts';
import { checkTarget, isGoalMet } from '../rules/target.ts';
import { isPrismAvailable, type Assumptions, type ItemState, type PrismInventory, type Target } from '../rules/types.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { buildContext, toAbstract, type AbstractActionAnalysis } from './abstract.ts';
import { planSafe } from './cost.ts';
import { GraphExplorer, restrictGraph, type ExploredGraph } from './explore.ts';
import { planRisky, type RiskyPlan } from './risky.ts';
import { smallestSets } from './solve.ts';
import type { SelectionInput } from './strategy.ts';

export interface OptimalPolicy {
  kind: 'safe' | 'risky';
  g: ExploredGraph;
  /** Action index per state of `g`; -1 where the route ends. */
  policy: readonly number[];
  state: ItemState;
  /** The risky plan the policy comes from; null for a safe policy. */
  risky: RiskyPlan | null;
}

export interface PolicyInput {
  state: ItemState;
  target: Target;
  inventory: PrismInventory;
  assumptions?: Assumptions;
}

/** π* of the input, or null when the solve is done or impossible. */
export function optimalPolicy(input: PolicyInput): OptimalPolicy | null {
  const { state, target, inventory } = input;
  const assumptions = input.assumptions ?? DEFAULT_ASSUMPTIONS;
  if (checkItemState(gameIndex, state).length > 0 || isGoalMet(state, target)) return null;
  if (checkTarget(gameIndex, state, target, assumptions).length > 0) return null;
  const all = gameIndex.prisms.map((p) => p.id);
  const available = all.filter((p) => isPrismAvailable(inventory, p));
  const missing = all.filter((p) => !isPrismAvailable(inventory, p));
  const actx = buildContext({ index: gameIndex, assumptions }, state, target, all);
  const explorer = new GraphExplorer(actx, toAbstract(actx, state));
  const usable = (prisms: readonly string[]) => {
    const set = new Set(prisms);
    return (a: { prism: string | null }) => a.prism === null || set.has(a.prism);
  };
  const inHand = usable(available);
  const safeOnly = (keep?: (a: AbstractActionAnalysis) => boolean) => (a: AbstractActionAnalysis) => a.safe && (keep === undefined || keep(a));

  const safeAtHand = explorer.graph(safeOnly(inHand));
  const safePlan = planSafe(safeAtHand);
  if (safePlan.win.win[safeAtHand.start] === true) return { kind: 'safe', g: safeAtHand, policy: safePlan.ssp.policy, state, risky: null };

  if (missing.length > 0) {
    const fullSafe = explorer.graph(safeOnly());
    const fullPlan = planSafe(fullSafe);
    if (fullPlan.win.win[fullSafe.start] === true) {
      const options = smallestSets(missing, (set) => {
        if (set.length === missing.length) return { g: fullSafe, plan: fullPlan };
        const g = restrictGraph(fullSafe, usable([...available, ...set]));
        const plan = planSafe(g);
        return plan.win.win[g.start] === true ? { g, plan } : null;
      });
      const cost = (o: (typeof options)[number]): [number, number] => [o.value.plan.ssp.operations[o.value.g.start] ?? Infinity, o.value.plan.ssp.prisms[o.value.g.start] ?? Infinity];
      const best = [...options].sort((x, y) => {
        const [xo, xp] = cost(x);
        const [yo, yp] = cost(y);
        return xo - yo || xp - yp;
      })[0];
      if (best !== undefined) return { kind: 'safe', g: best.value.g, policy: best.value.plan.ssp.policy, state, risky: null };
    }
  }

  const atHand = explorer.graph(inHand);
  const plan = planRisky(atHand);
  if ((plan.success[atHand.start] ?? 0) > 0) return { kind: 'risky', g: atHand, policy: plan.policy, state, risky: plan };
  if (missing.length === 0) return null;
  const full = explorer.graph();
  const options = smallestSets(missing, (set) => {
    const g = set.length === missing.length ? full : restrictGraph(full, usable([...available, ...set]));
    const p = planRisky(g);
    return (p.success[g.start] ?? 0) > 0 ? { g, plan: p } : null;
  });
  // As `solveCore`: the highest chance, then π*'s expected operations.
  const chance = (o: (typeof options)[number]): number => o.value.plan.success[o.value.g.start] ?? 0;
  const operations = (o: (typeof options)[number]): number => o.value.plan.ssp.operations[o.value.g.start] ?? Infinity;
  const best = [...options].sort((x, y) => chance(y) - chance(x) || operations(x) - operations(y))[0];
  return best === undefined ? null : { kind: 'risky', g: best.value.g, policy: best.value.plan.policy, state, risky: best.value.plan };
}

/** The selection's input for π*: its graph, policy and plan (the safe plan rebuilt on its graph). */
export function selectionInput(p: OptimalPolicy): SelectionInput {
  return {
    g: p.g,
    plan: p.risky === null ? { kind: 'safe', plan: planSafe(p.g) } : { kind: 'risky', plan: p.risky },
    concreteStart: p.state,
  };
}

/**
 * The risky π* with the prisms at hand alone (the at-hand alternative of a
 * safe-if-you-farm result), or null when it reaches nothing.
 */
export function atHandRiskyPolicy(input: PolicyInput): OptimalPolicy | null {
  const { state, target, inventory } = input;
  const assumptions = input.assumptions ?? DEFAULT_ASSUMPTIONS;
  const all = gameIndex.prisms.map((p) => p.id);
  const available = new Set(all.filter((p) => isPrismAvailable(inventory, p)));
  const actx = buildContext({ index: gameIndex, assumptions }, state, target, all);
  const g = new GraphExplorer(actx, toAbstract(actx, state)).graph((a) => a.prism === null || available.has(a.prism));
  const plan = planRisky(g);
  return (plan.success[g.start] ?? 0) > 0 ? { kind: 'risky', g, policy: plan.policy, state, risky: plan } : null;
}
