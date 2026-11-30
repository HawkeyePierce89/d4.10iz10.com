// Risky mode: every legal action is allowed, and an outcome that changes a
// kept row is an absorbing failure.
//
// Stage one maximises the estimated probability of reaching the goal without
// failure. Stage two minimises cost (operations, then prisms) over the
// actions that are optimal for stage one. For cost, a route ends at the goal,
// at a failure, or at a lost state (one from which the goal is out of reach).
// Every action costs at least one operation, so a finite-cost policy ends
// with certainty; a policy that ends while using only probability-optimal
// actions reaches the goal with the optimal probability.
//
// Routes are the legal first actions at the start, each followed by the
// optimal policy. They are sorted by estimated chance of loss, then by cost
// (operations, then prisms).

import { backwardOrder, ConvergenceError, lexicographicSsp, MAX_SWEEPS, policyValuesOf, SELF_LOOP_ONLY, type PolicyCost, type SspResult } from './cost.ts';
import type { ExploredGraph } from './explore.ts';
import { FAIL, type Mdp, type MdpAction } from './mdp.ts';
import type { ProgressReporter } from './progress.ts';
import { almostSureWinning, mdpEdges, policyReachable, reachesGoalByAnyAction } from './winning.ts';

const TOLERANCE = 1e-13;
/** Relative tolerance under which a success chance counts as optimal. */
export const OPTIMAL = 1e-9;

/** Success value of the action given the state values, self-loop folded in; null for an action that only repeats its state. */
function foldedQ(s: number, a: MdpAction, v: Float64Array): number | null {
  let self = 0;
  let rest = 0;
  for (const o of a.outcomes) {
    if (o.to === s) self += o.probability;
    else if (o.to !== FAIL) rest += o.probability * (v[o.to] ?? 0);
  }
  if (self >= SELF_LOOP_ONLY) return null;
  return rest / (1 - self);
}

/**
 * The maximal probability of reaching the goal without failure, per state.
 * States that reach it with certainty are found exactly by the almost-sure
 * fixpoint, states that cannot reach it exactly by graph search; the rest by
 * Gauss-Seidel value iteration from below, closest to the goal first.
 * `onSweep` is called after every sweep with its number (from 1) and the
 * values so far, which only grow and never exceed the result.
 */
export function maxSuccessProbability(mdp: Mdp, onSweep?: (sweep: number, values: Float64Array) => void): Float64Array {
  const n = mdp.goal.length;
  const edges = mdpEdges(mdp);
  const sure = almostSureWinning(mdp, () => true, edges).win;
  const can = reachesGoalByAnyAction(mdp, edges);
  const v = new Float64Array(n);
  for (let s = 0; s < n; s++) if (sure[s] === true) v[s] = 1;

  // Predecessor states of each state, self-loops left out, in ascending order.
  const preds: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < n; t++) {
    const list = preds[t] as number[];
    for (let j = edges.inStart[t] as number; j < (edges.inStart[t + 1] as number); j++) {
      const s = edges.actState[edges.inAct[j] as number] as number;
      if (s !== t && list[list.length - 1] !== s) list.push(s);
    }
  }
  const order = backwardOrder(preds, sure, (s) => can[s] === true);

  for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
    let delta = 0;
    for (const s of order) {
      let best = 0;
      for (const a of mdp.actions[s] ?? []) {
        const q = foldedQ(s, a, v);
        if (q !== null && q > best) best = q;
      }
      delta = Math.max(delta, Math.abs(best - (v[s] ?? 0)));
      v[s] = best;
    }
    if (onSweep !== undefined) onSweep(sweep + 1, v);
    if (delta <= TOLERANCE) return v;
  }
  throw new ConvergenceError('success probability');
}

/** An action of the cost MDP: failures go to the sink, and `loss` is its chance of ending the route lost. */
export interface RiskyMdpAction extends MdpAction {
  loss: number;
}

export interface RiskyMdp extends Mdp {
  actions: readonly (readonly RiskyMdpAction[])[];
}

export interface RiskyPlan {
  /** Maximal success probability per state. */
  success: Float64Array;
  /** Non-goal states the goal is out of reach from. */
  lost: readonly boolean[];
  /**
   * The cost MDP: the graph with failure as an extra absorbing state (index
   * `sink`) and goal and lost states absorbing.
   */
  costMdp: RiskyMdp;
  sink: number;
  /** Probability-optimal actions per state. */
  optimal: readonly (readonly number[])[];
  ssp: SspResult;
  /** Chosen action per state; -1 where the route has ended. */
  policy: readonly number[];
}

/** How a risky search reports progress. */
export interface RiskyProgress {
  reporter: ProgressReporter;
  /**
   * The state whose running success value is reported as a lower bound on
   * the chance the page will show; only the main solve's at-hand search sets
   * it. Every other search reports the pass alone.
   */
  chanceAt?: number;
}

/** The `riskyChance` and `riskyCost` stages of a risky search, with the pass of each iteration. */
export function planRisky(mdp: Mdp, report?: RiskyProgress): RiskyPlan {
  const n = mdp.goal.length;
  const reporter = report?.reporter;
  const chanceAt = report?.chanceAt;
  reporter?.stage('riskyChance');
  const success = maxSuccessProbability(
    mdp,
    reporter === undefined ? undefined : (sweep, v) => reporter.pass(sweep, chanceAt === undefined ? undefined : v[chanceAt]),
  );
  reporter?.stage('riskyCost');
  const lost = mdp.goal.map((g, s) => g !== true && (success[s] ?? 0) <= 0);
  const sink = n;
  const ends = (t: number): boolean => t === FAIL || lost[t] === true;

  const actions: RiskyMdpAction[][] = [];
  const optimal: number[][] = [];
  for (let s = 0; s < n; s++) {
    const list: RiskyMdpAction[] = [];
    const best: number[] = [];
    if (mdp.goal[s] !== true && lost[s] !== true) {
      const vs = success[s] ?? 0;
      (mdp.actions[s] ?? []).forEach((a, i) => {
        list.push({
          ...a,
          outcomes: a.outcomes.map((o) => ({ to: o.to === FAIL ? sink : o.to, probability: o.probability })),
          loss: a.outcomes.reduce((acc, o) => acc + (ends(o.to) ? o.probability : 0), 0),
        });
        const q = foldedQ(s, a, success);
        if (q !== null && q >= vs - OPTIMAL * Math.max(1, vs)) best.push(i);
      });
    }
    actions.push(list);
    optimal.push(best);
  }
  actions.push([]);
  optimal.push([]);
  const costMdp: RiskyMdp = { goal: [...mdp.goal.map((g, s) => g || lost[s] === true), true], actions };
  let sweeps = 0;
  const ssp = lexicographicSsp(costMdp, optimal, reporter === undefined ? undefined : () => reporter.pass(++sweeps));

  // Every live state has a probability-optimal action with finite cost (see
  // the header), so a live state without one is a solver fault, not a case
  // to paper over.
  const policy = [...ssp.policy];
  for (let s = 0; s < n; s++) {
    if (costMdp.goal[s] !== true && (policy[s] ?? -1) < 0) throw new Error(`the risky plan left live state ${s} without an action`);
  }
  policy[sink] = -1;
  return { success, lost, costMdp, sink, optimal, ssp, policy };
}

export interface RouteValue {
  /** Index of the first action at the start. */
  first: number;
  successChance: number;
  lossChance: number;
  operations: number;
  prisms: number;
  /** Per material key, as in `Materials`. */
  materials: Record<string, number>;
}

/** States from which the policy can lead back to `start` (with positive probability). */
function returnsTo(mdp: RiskyMdp, policy: readonly number[], start: number): boolean[] {
  const preds: number[][] = Array.from({ length: mdp.goal.length }, () => []);
  mdp.actions.forEach((list, s) => {
    const a = list[policy[s] ?? -1];
    if (a === undefined || mdp.goal[s] === true) return;
    for (const o of a.outcomes) if (o.probability > 0 && o.to !== s) preds[o.to]?.push(s);
  });
  const back = new Array<boolean>(mdp.goal.length).fill(false);
  const queue = [start];
  while (queue.length > 0) {
    const t = queue.pop() as number;
    for (const s of preds[t] ?? []) {
      if (back[s] === true) continue;
      back[s] = true;
      queue.push(s);
    }
  }
  return back;
}

interface PolicyTotals {
  loss: Float64Array;
  operations: Float64Array;
  prisms: Float64Array;
  byKey: ReadonlyMap<string, Float64Array>;
}

function policyTotals(mdp: RiskyMdp, policy: readonly number[], keys: readonly string[], onSweep?: () => void, only?: ReadonlySet<number>): PolicyTotals {
  const costs: PolicyCost[] = [
    { name: 'loss', cost: (a) => (a as RiskyMdpAction).loss },
    { name: 'operations', cost: (a) => a.operations },
    { name: 'prisms', cost: (a) => a.prisms },
    ...keys.map((k) => ({ name: k, cost: (a: MdpAction) => a.materials[k] ?? 0 })),
  ];
  const [loss, operations, prisms, ...byKey] = policyValuesOf(mdp, policy, costs, only, onSweep) as [Float64Array, Float64Array, Float64Array, ...Float64Array[]];
  return { loss, operations, prisms, byKey: new Map(keys.map((k, i) => [k, byKey[i] as Float64Array] as const)) };
}

/** A stationary policy on a risky plan's cost MDP, evaluated from a start. */
export interface RiskyPolicyUse {
  /** The chance the route reaches the goal; 0 when it does not end with certainty. */
  successChance: number;
  /** Expected operations to the end of the route (goal, failure or a lost state); Infinity when it may never end. */
  operations: number;
  prisms: number;
  /** Per material key, as in `Materials`; only the materials the policy uses. */
  materials: Record<string, number>;
}

/**
 * Evaluates any stationary policy (an action index per state of the cost
 * MDP, -1 where the route ends) from `start`, over the states it reaches:
 * its chance of reaching the goal and its expected use to the end of the
 * route. A policy that may loop forever gets Infinity operations and chance
 * 0; one whose evaluation does not settle throws `ConvergenceError`.
 */
export function riskyPolicyUse(plan: RiskyPlan, policy: readonly number[], start: number, onSweep?: () => void): RiskyPolicyUse {
  const { costMdp } = plan;
  const reachable = policyReachable(costMdp, policy, start);
  const keySet = new Set<string>();
  for (const s of reachable) {
    const a = costMdp.goal[s] === true ? undefined : costMdp.actions[s]?.[policy[s] ?? -1];
    if (a !== undefined) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keySet.add(k);
  }
  const keys = [...keySet].sort();
  const totals = policyTotals(costMdp, policy, keys, onSweep, new Set(reachable));
  const operations = totals.operations[start] ?? Infinity;
  const materials: Record<string, number> = {};
  for (const [k, values] of totals.byKey) {
    const v = values[start] ?? 0;
    if (v > 0) materials[k] = v;
  }
  return {
    successChance: Number.isFinite(operations) ? Math.min(1, Math.max(0, 1 - (totals.loss[start] ?? 1))) : 0,
    operations,
    prisms: totals.prisms[start] ?? Infinity,
    materials,
  };
}

/**
 * Every legal first action at `start`, followed by the risky policy, with its
 * estimated chance of loss and expected material use, best first. A first
 * action that can only repeat the start is left out. Whenever the item comes
 * back to the start, the first action is repeated, as the route's steps show.
 * `onSweep` is called after every sweep of the policy evaluations: the
 * policy's own, and one per first action that can come back to the start.
 */
export function riskyRouteValues(g: ExploredGraph, plan: RiskyPlan, onSweep?: () => void): RouteValue[] {
  const start = g.start;
  const { costMdp, policy } = plan;
  if (costMdp.goal[start] === true) return [];
  const keySet = new Set<string>();
  costMdp.actions.forEach((list, s) => {
    const a = list[policy[s] ?? -1];
    if (a !== undefined) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keySet.add(k);
  });
  for (const a of costMdp.actions[start] ?? []) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keySet.add(k);
  const keys = [...keySet].sort();

  const base = policyTotals(costMdp, policy, keys, onSweep);
  const back = returnsTo(costMdp, policy, start);

  const routes: RouteValue[] = [];
  (costMdp.actions[start] ?? []).forEach((a, first) => {
    let self = 0;
    for (const o of a.outcomes) if (o.to === start) self += o.probability;
    if (self >= SELF_LOOP_ONLY) return;
    let expect: (own: number, values: Float64Array) => number;
    let totals = base;
    if (a.outcomes.some((o) => o.to !== start && o.probability > 0 && back[o.to] === true)) {
      // The route can come back to the start later: evaluate it with the first action fixed there.
      const p = [...policy];
      p[start] = first;
      try {
        totals = policyTotals(costMdp, p, keys, onSweep);
      } catch (error) {
        // Repeating this first action never ends the route: it is no route.
        if (error instanceof ConvergenceError) return;
        throw error;
      }
      expect = (_own, values) => values[start] ?? 0;
    } else {
      const scale = 1 / (1 - self);
      expect = (own, values) => {
        let total = own;
        for (const o of a.outcomes) if (o.to !== start && o.probability > 0) total += o.probability * (values[o.to] ?? 0);
        return total * scale;
      };
    }
    const materials: Record<string, number> = {};
    for (const [k, values] of totals.byKey) {
      const v = expect(a.materials[k] ?? 0, values);
      if (v > 0) materials[k] = v;
    }
    const lossChance = Math.min(1, Math.max(0, expect(a.loss, totals.loss)));
    routes.push({
      first,
      successChance: 1 - lossChance,
      lossChance,
      operations: expect(a.operations, totals.operations),
      prisms: expect(a.prisms, totals.prisms),
      materials,
    });
  });
  const close = (x: number, y: number): boolean => Math.abs(x - y) <= OPTIMAL * Math.max(1, Math.abs(x), Math.abs(y));
  return routes
    .filter((r) => r.successChance > 0)
    .sort((x, y) => {
      if (!close(x.lossChance, y.lossChance)) return x.lossChance - y.lossChance;
      if (!close(x.operations, y.operations)) return x.operations - y.operations;
      if (!close(x.prisms, y.prisms)) return x.prisms - y.prisms;
      return 0;
    });
}
