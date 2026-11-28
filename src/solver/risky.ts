// Risky mode: every legal action is allowed, and an outcome that changes a
// protected row is an absorbing failure.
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
// optimal policy. They are sorted by estimated chance of loss, then by cost.

import { ConvergenceError, lexicographicSsp, policyValues, type SspResult } from './cost.ts';
import type { ExploredGraph } from './explore.ts';
import { FAIL, type Mdp, type MdpAction } from './mdp.ts';
import { almostSureWinning, reachesGoal } from './winning.ts';

const TOLERANCE = 1e-13;
const OPTIMAL = 1e-9;
const SELF_LOOP_ONLY = 1 - 1e-12;
const MAX_SWEEPS = 200_000;

interface Folded {
  /** Success value of the action given the state values; null for an action that only repeats its state. */
  q: number | null;
}

function foldedQ(s: number, a: MdpAction, v: Float64Array): Folded {
  let self = 0;
  let rest = 0;
  for (const o of a.outcomes) {
    if (o.to === s) self += o.probability;
    else if (o.to !== FAIL) rest += o.probability * (v[o.to] ?? 0);
  }
  if (self >= SELF_LOOP_ONLY) return { q: null };
  return { q: rest / (1 - self) };
}

/**
 * The maximal probability of reaching the goal without failure, per state.
 * States that reach it with certainty are found exactly by the almost-sure
 * fixpoint, states that cannot reach it exactly by graph search; the rest by
 * Gauss-Seidel value iteration from below, closest to the goal first.
 */
export function maxSuccessProbability(mdp: Mdp): Float64Array {
  const n = mdp.goal.length;
  const sure = almostSureWinning(mdp, () => true).win;
  const can = reachesGoal(
    mdp,
    mdp.actions.map((list) => list.map((_, i) => i)),
  );
  const v = new Float64Array(n);
  for (let s = 0; s < n; s++) if (sure[s] === true) v[s] = 1;

  const preds: number[][] = Array.from({ length: n }, () => []);
  mdp.actions.forEach((list, s) => {
    for (const a of list) for (const o of a.outcomes) if (o.to !== FAIL && o.to !== s && o.probability > 0) preds[o.to]?.push(s);
  });
  const seen = sure.map((w) => w);
  const order: number[] = [];
  let frontier = sure.flatMap((w, s) => (w ? [s] : []));
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const t of frontier) {
      for (const s of preds[t] ?? []) {
        if (seen[s] === true || can[s] !== true) continue;
        seen[s] = true;
        order.push(s);
        next.push(s);
      }
    }
    frontier = next;
  }

  for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
    let delta = 0;
    for (const s of order) {
      let best = 0;
      for (const a of mdp.actions[s] ?? []) {
        const { q } = foldedQ(s, a, v);
        if (q !== null && q > best) best = q;
      }
      delta = Math.max(delta, Math.abs(best - (v[s] ?? 0)));
      v[s] = best;
    }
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

export function planRisky(mdp: Mdp): RiskyPlan {
  const n = mdp.goal.length;
  const success = maxSuccessProbability(mdp);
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
        const { q } = foldedQ(s, a, success);
        if (q !== null && q >= vs - OPTIMAL * Math.max(1, vs)) best.push(i);
      });
    }
    actions.push(list);
    optimal.push(best);
  }
  actions.push([]);
  optimal.push([]);
  const costMdp: RiskyMdp = { goal: [...mdp.goal.map((g, s) => g || lost[s] === true), true], actions };
  const ssp = lexicographicSsp(costMdp, optimal);

  // Numerical safety net: a live state the cost search left without an
  // action takes its most successful action.
  const policy = [...ssp.policy];
  for (let s = 0; s < n; s++) {
    if (costMdp.goal[s] === true || (policy[s] ?? -1) >= 0) continue;
    let bestQ = -1;
    (mdp.actions[s] ?? []).forEach((a, i) => {
      const { q } = foldedQ(s, a, success);
      if (q !== null && q > bestQ) {
        bestQ = q;
        policy[s] = i;
      }
    });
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

/**
 * Every legal first action at `start`, followed by the risky policy, with its
 * estimated chance of loss and expected material use, best first. A first
 * action that can only repeat the start is left out. A repeated start
 * repeats the first action.
 */
export function riskyRouteValues(g: ExploredGraph, plan: RiskyPlan): RouteValue[] {
  const start = g.start;
  const { costMdp, policy } = plan;
  if (costMdp.goal[start] === true) return [];
  const keys = new Set<string>();
  costMdp.actions.forEach((list, s) => {
    const a = list[policy[s] ?? -1];
    if (a !== undefined) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keys.add(k);
  });
  for (const a of costMdp.actions[start] ?? []) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keys.add(k);

  const loss = policyValues(costMdp, policy, (a) => (a as RiskyMdpAction).loss, 'loss');
  const operations = policyValues(costMdp, policy, (a) => a.operations, 'operations');
  const prisms = policyValues(costMdp, policy, (a) => a.prisms, 'prisms');
  const byKey = new Map([...keys].sort().map((k) => [k, policyValues(costMdp, policy, (a) => a.materials[k] ?? 0, k)] as const));

  const routes: RouteValue[] = [];
  (costMdp.actions[start] ?? []).forEach((a, first) => {
    let self = 0;
    for (const o of a.outcomes) if (o.to === start) self += o.probability;
    if (self >= SELF_LOOP_ONLY) return;
    const scale = 1 / (1 - self);
    const expect = (own: number, values: Float64Array): number => {
      let total = own;
      for (const o of a.outcomes) if (o.to !== start && o.probability > 0) total += o.probability * (values[o.to] ?? 0);
      return total * scale;
    };
    const materials: Record<string, number> = {};
    for (const [k, values] of byKey) {
      const v = expect(a.materials[k] ?? 0, values);
      if (v > 0) materials[k] = v;
    }
    const lossChance = Math.min(1, Math.max(0, expect(a.loss, loss)));
    routes.push({
      first,
      successChance: 1 - lossChance,
      lossChance,
      operations: expect(a.operations, operations),
      prisms: expect(a.prisms, prisms),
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
