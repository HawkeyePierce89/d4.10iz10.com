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

import { backwardOrder, ConvergenceError, lexicographicSsp, MAX_SWEEPS, SELF_LOOP_ONLY, type SspResult } from './cost.ts';
import { FAIL, type Mdp, type MdpAction } from './mdp.ts';
import type { ProgressReporter } from './progress.ts';
import { almostSureWinning, mdpEdges, reachesGoalByAnyAction } from './winning.ts';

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

/** The `riskyChance` and `riskyCost` stages of a risky search, with the pass of each iteration. */
export function planRisky(mdp: Mdp, reporter?: ProgressReporter): RiskyPlan {
  const n = mdp.goal.length;
  reporter?.stage('riskyChance');
  const success = maxSuccessProbability(mdp, reporter === undefined ? undefined : (sweep) => reporter.pass(sweep));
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
