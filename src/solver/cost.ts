// Expected material use: a lexicographic stochastic shortest path search by
// value iteration, then an evaluation of the chosen policy.
//
// Stage one minimises the expected number of crafting operations (each Cube
// craft or Occultist enchant counts as one). Stage two minimises expected
// prisms consumed, over only the actions that are optimal for stage one.
// Every action costs at least one operation, so every policy that is greedy
// for stage one is proper; stage two can therefore not pick a policy that
// loops forever even though some of its actions cost no prism.
//
// An action that can return to its own state is used with its self-loop
// folded in (cost / (1 − p_self), other outcomes renormalised), which is exact
// for a stationary policy and makes the iteration converge much faster.

import { FAIL, type Materials, type Mdp, type MdpAction } from './mdp.ts';
import { almostSureWinning, policyReachable, reachesGoal, type WinningSet } from './winning.ts';

/** An action that repeats its state with at least this probability only repeats it. */
export const SELF_LOOP_ONLY = 1 - 1e-12;
const TOLERANCE = 1e-10;
const TIE = 1e-9;
export const MAX_SWEEPS = 200_000;

export class ConvergenceError extends Error {
  constructor(what: string) {
    super(`value iteration did not converge (${what})`);
    this.name = 'ConvergenceError';
  }
}

/**
 * Allowed actions per state in compressed form, self-loops folded in. The
 * structure does not depend on the cost, so one compiled MDP serves several
 * cost functions: `actCost` holds one row of `actId.length` costs per cost.
 */
interface Compiled {
  /** Per state, [actStart[s], actStart[s+1]) indexes its compiled actions. */
  actStart: Int32Array;
  /** MDP action index of each compiled action. */
  actId: Int32Array;
  /** Per cost function c, the folded cost of compiled action k at c * actId.length + k. */
  actCost: Float64Array;
  /** Per compiled action, [outStart[k], outStart[k+1]) indexes its outcomes. */
  outStart: Int32Array;
  outTo: Int32Array;
  outP: Float64Array;
  /** Per state t, [predStart[t], predStart[t+1]) indexes the distinct states with a compiled outcome into t. */
  predStart: Int32Array;
  pred: Int32Array;
}

type Cost = (a: MdpAction) => number;

function compile(mdp: Mdp, allowed: readonly (readonly number[])[], costs: readonly Cost[]): Compiled {
  const n = mdp.goal.length;
  // First pass: check every action and size the arrays.
  let actCount = 0;
  let outCount = 0;
  for (let s = 0; s < n; s++) {
    for (const i of allowed[s] ?? []) {
      const a = mdp.actions[s]?.[i];
      if (a === undefined) continue;
      let self = 0;
      let outs = 0;
      for (const o of a.outcomes) {
        if (o.to === FAIL && o.probability > 0) throw new Error(`action ${i} of state ${s} can fail; it cannot be costed`);
        if (o.to === s) self += o.probability;
        else if (o.probability > 0) outs++;
      }
      if (self >= SELF_LOOP_ONLY) continue;
      actCount++;
      outCount += outs;
    }
  }

  const actStart = new Int32Array(n + 1);
  const actId = new Int32Array(actCount);
  const actCost = new Float64Array(costs.length * actCount);
  const outStart = new Int32Array(actCount + 1);
  const outTo = new Int32Array(outCount);
  const outP = new Float64Array(outCount);
  const outFrom = new Int32Array(outCount);
  let k = 0;
  let j = 0;
  for (let s = 0; s < n; s++) {
    actStart[s] = k;
    for (const i of allowed[s] ?? []) {
      const a = mdp.actions[s]?.[i];
      if (a === undefined) continue;
      let self = 0;
      for (const o of a.outcomes) if (o.to === s) self += o.probability;
      if (self >= SELF_LOOP_ONLY) continue;
      const scale = 1 / (1 - self);
      for (const o of a.outcomes) {
        if (o.to === s || o.probability <= 0) continue;
        outTo[j] = o.to;
        outP[j] = o.probability * scale;
        outFrom[j] = s;
        j++;
      }
      outStart[k + 1] = j;
      actId[k] = i;
      for (let c = 0; c < costs.length; c++) actCost[c * actCount + k] = (costs[c] as Cost)(a) * scale;
      k++;
    }
  }
  actStart[n] = k;

  // Predecessor lists, each in ascending order of the source state, the
  // order the outcomes were listed in; a source is listed once.
  const predStart = new Int32Array(n + 1);
  const last = new Int32Array(n).fill(-1);
  for (let e = 0; e < outCount; e++) {
    const t = outTo[e] as number;
    const from = outFrom[e] as number;
    if (last[t] === from) continue;
    last[t] = from;
    predStart[t + 1] = (predStart[t + 1] as number) + 1;
  }
  for (let t = 0; t < n; t++) predStart[t + 1] = (predStart[t + 1] as number) + (predStart[t] as number);
  const pred = new Int32Array(predStart[n] as number);
  const fill = predStart.slice(0, n);
  last.fill(-1);
  for (let e = 0; e < outCount; e++) {
    const t = outTo[e] as number;
    const from = outFrom[e] as number;
    if (last[t] === from) continue;
    last[t] = from;
    pred[fill[t] as number] = from;
    fill[t] = (fill[t] as number) + 1;
  }
  return { actStart, actId, actCost, outStart, outTo, outP, predStart, pred };
}

/** Value of compiled action k under cost row `base` (c * actId.length). */
function qValue(c: Compiled, base: number, k: number, v: Float64Array): number {
  const { outStart, outTo, outP } = c;
  let q = c.actCost[base + k] as number;
  const end = outStart[k + 1] as number;
  for (let j = outStart[k] as number; j < end; j++) q += (outP[j] as number) * (v[outTo[j] as number] as number);
  return q;
}

/**
 * Non-goal states that can reach the goal through the compiled actions,
 * closest first. Gauss-Seidel sweeps in this order use fresh values for
 * most successors.
 */
function sweepOrder(c: Compiled, goal: readonly boolean[]): Int32Array {
  const n = goal.length;
  const seen = new Uint8Array(n);
  const order = new Int32Array(n);
  let size = 0;
  for (let s = 0; s < n; s++) if (goal[s] === true) seen[s] = 1;
  let from = 0;
  // The frontier is the goal states first, then each breadth-first layer in turn.
  const frontier: number[] = [];
  for (let s = 0; s < n; s++) if (goal[s] === true) frontier.push(s);
  const visit = (t: number): void => {
    const end = c.predStart[t + 1] as number;
    for (let i = c.predStart[t] as number; i < end; i++) {
      const s = c.pred[i] as number;
      if (seen[s] === 1) continue;
      seen[s] = 1;
      order[size++] = s;
    }
  };
  for (const t of frontier) visit(t);
  while (from < size) visit(order[from++] as number);
  return order.slice(0, size);
}

/**
 * The states that reach a seed through `preds` (predecessor lists), in
 * breadth-first order from the seeds, seeds left out; `include` filters the
 * states visited.
 */
export function backwardOrder(preds: readonly (readonly number[])[], seeds: readonly boolean[], include: (s: number) => boolean = () => true): number[] {
  const seen = seeds.map((g) => g);
  const order: number[] = [];
  let frontier = seeds.flatMap((g, s) => (g ? [s] : []));
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const t of frontier) {
      for (const s of preds[t] ?? []) {
        if (seen[s] === true || !include(s)) continue;
        seen[s] = true;
        order.push(s);
        next.push(s);
      }
    }
    frontier = next;
  }
  return order;
}

/**
 * Minimal expected cost to the goal under each cost row of the compiled MDP;
 * Infinity where the goal is out of reach. Each row is iterated as if alone:
 * it stops at the sweep where it converges, and the sweeps of the other rows
 * do not touch it.
 *
 * Costs are never negative, so the values start below the fixpoint and only
 * grow, and so does the value of every action: the value an action had when
 * it was last computed is a lower bound on its value now. An action whose
 * bound is already no better than the best value found for its state is
 * skipped; it cannot be the minimum. The previous best action is computed
 * first, so most of the others are skipped. Skipped work never changes a
 * value, so the values and the sweep count are those of plain Gauss-Seidel
 * sweeps over every action.
 */
function valueIteration(c: Compiled, goal: readonly boolean[], what: readonly string[], onSweep?: () => void): Float64Array[] {
  const n = goal.length;
  const order = sweepOrder(c, goal);
  const rows = what.length;
  const acts = c.actId.length;
  const { actStart, actCost, outStart, outTo, outP } = c;
  for (let j = 0; j < actCost.length; j++) if (!((actCost[j] as number) >= 0)) throw new Error(`negative or undefined cost in ${what.join(', ')}`);
  const values: Float64Array[] = [];
  const bound: Float64Array[] = [];
  const bestAct: Int32Array[] = [];
  /** Per state, the smallest bound among its actions other than the best one: no other action needs a look while the best value stays at or below it. */
  const otherBound: Float64Array[] = [];
  for (let r = 0; r < rows; r++) {
    const v = new Float64Array(n).fill(Infinity);
    for (let s = 0; s < n; s++) if (goal[s] === true) v[s] = 0;
    for (const s of order) v[s] = 0;
    values.push(v);
    bound.push(new Float64Array(acts).fill(-Infinity));
    bestAct.push(new Int32Array(n).fill(-1));
    otherBound.push(new Float64Array(n).fill(-Infinity));
  }
  const active: number[] = values.map((_, r) => r);
  for (let sweep = 0; sweep < MAX_SWEEPS && active.length > 0; sweep++) {
    for (let a = active.length - 1; a >= 0; a--) {
      const r = active[a] as number;
      const v = values[r] as Float64Array;
      const lower = bound[r] as Float64Array;
      const arg = bestAct[r] as Int32Array;
      const others = otherBound[r] as Float64Array;
      const base = r * acts;
      let converged = true;
      for (let i = 0; i < order.length; i++) {
        const s = order[i] as number;
        let best = Infinity;
        let pick = arg[s] as number;
        if (pick >= 0) {
          // qValue, inlined: this is the solver's innermost loop.
          let q = actCost[base + pick] as number;
          const jEnd = outStart[pick + 1] as number;
          for (let j = outStart[pick] as number; j < jEnd; j++) q += (outP[j] as number) * (v[outTo[j] as number] as number);
          best = q;
          lower[pick] = q;
        }
        if ((others[s] as number) < best) {
          const start = actStart[s] as number;
          const end = actStart[s + 1] as number;
          for (let k = start; k < end; k++) {
            if (k === pick || (lower[k] as number) >= best) continue;
            let q = actCost[base + k] as number;
            const jEnd = outStart[k + 1] as number;
            for (let j = outStart[k] as number; j < jEnd; j++) q += (outP[j] as number) * (v[outTo[j] as number] as number);
            lower[k] = q;
            if (q < best) {
              best = q;
              pick = k;
            }
          }
          let low = Infinity;
          for (let k = start; k < end; k++) if (k !== pick && (lower[k] as number) < low) low = lower[k] as number;
          others[s] = low;
          arg[s] = pick;
        }
        const old = v[s] as number;
        if (Math.abs(best - old) > TOLERANCE * Math.max(1, Math.abs(best))) converged = false;
        v[s] = best;
      }
      if (converged) active.splice(a, 1);
    }
    if (onSweep !== undefined) onSweep();
  }
  if (active.length > 0) throw new ConvergenceError(active.map((r) => what[r]).join(', '));
  return values;
}

/** Compiled actions of state s whose value is within the tie tolerance of the best. */
function optimalActions(c: Compiled, s: number, v: Float64Array): number[] {
  const best = v[s] ?? Infinity;
  const out: number[] = [];
  for (let k = c.actStart[s] ?? 0; k < (c.actStart[s + 1] ?? 0); k++) {
    if (qValue(c, 0, k, v) <= best + TIE * Math.max(1, Math.abs(best))) out.push(k);
  }
  return out;
}

export interface SspResult {
  /** Chosen MDP action index per state; -1 for goal states and states out of reach. */
  policy: readonly number[];
  /** Minimal expected operations per state. */
  operations: Float64Array;
  /** Minimal expected prisms per state, among operation-optimal policies. */
  prisms: Float64Array;
}

/**
 * Lexicographic search over the allowed actions: operations first, then
 * prisms. Among actions still tied, the lowest `preference` wins. `onSweep`
 * is called after every value-iteration sweep of either search.
 */
export function lexicographicSsp(mdp: Mdp, allowed: readonly (readonly number[])[], onSweep?: () => void): SspResult {
  const n = mdp.goal.length;
  const stage1 = compile(mdp, allowed, [(a) => a.operations]);
  const [operations] = valueIteration(stage1, mdp.goal, ['operations'], onSweep) as [Float64Array];

  const allowed2: number[][] = [];
  for (let s = 0; s < n; s++) {
    allowed2.push(Number.isFinite(operations[s] ?? Infinity) && mdp.goal[s] !== true ? optimalActions(stage1, s, operations).map((k) => stage1.actId[k] ?? -1) : []);
  }
  const stage2 = compile(mdp, allowed2, [(a) => a.prisms]);
  const [prisms] = valueIteration(stage2, mdp.goal, ['prisms'], onSweep) as [Float64Array];

  const policy: number[] = new Array<number>(n).fill(-1);
  for (let s = 0; s < n; s++) {
    if (mdp.goal[s] === true || !Number.isFinite(prisms[s] ?? Infinity)) continue;
    let pick = -1;
    for (const k of optimalActions(stage2, s, prisms)) {
      const id = stage2.actId[k] ?? -1;
      if (pick < 0 || (mdp.actions[s]?.[id]?.preference ?? 0) < (mdp.actions[s]?.[pick]?.preference ?? 0)) pick = id;
    }
    policy[s] = pick;
  }
  return { policy, operations, prisms };
}

export interface ExpectedUse {
  operations: number;
  prisms: number;
  /** Per material key (`cube`, `occultist`, each prism id). */
  materials: Materials;
}

/** Per named cost, the expected cost to the goal under a stationary policy, from one compiled policy. */
export interface PolicyCost {
  name: string;
  cost: Cost;
}

/**
 * Expected cost to the goal from every state under a stationary policy
 * (`-1` where it has no action), for each named cost; Infinity where the
 * policy does not reach the goal with certainty. The policy is compiled once
 * and every cost is iterated in the same sweeps; `onSweep` is called after
 * each.
 */
export function policyValuesOf(
  mdp: Mdp,
  policy: readonly number[],
  costs: readonly PolicyCost[],
  only?: ReadonlySet<number>,
  onSweep?: () => void,
): Float64Array[] {
  const single = policy.map((a, s) => (a >= 0 && mdp.goal[s] !== true && (only === undefined || only.has(s)) ? [a] : []));
  return valueIteration(
    compile(
      mdp,
      single,
      costs.map((c) => c.cost),
    ),
    mdp.goal,
    costs.map((c) => c.name),
    onSweep,
  );
}

/** A proper policy evaluated from a start: its expected use from every state it can reach. */
export interface PolicyUse {
  /** The states the policy can reach from the start, in ascending order. */
  reachable: readonly number[];
  /** Expected use from a reachable state; materials are those the policy uses from the start. */
  at(s: number): ExpectedUse;
}

/** Evaluates a proper policy once, from `start`, over every state it can reach. */
export function policyUse(mdp: Mdp, policy: readonly number[], start: number): PolicyUse {
  const reachable = policyReachable(mdp, policy, start);
  const keys = new Set<string>();
  for (const s of reachable) {
    const a = mdp.actions[s]?.[policy[s] ?? -1];
    if (a !== undefined) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keys.add(k);
  }
  const sorted = [...keys].sort();
  const costs: PolicyCost[] = [
    { name: 'operations', cost: (a) => a.operations },
    { name: 'prisms', cost: (a) => a.prisms },
    ...sorted.map((k) => ({ name: k, cost: (a: MdpAction) => a.materials[k] ?? 0 })),
  ];
  const values = policyValuesOf(mdp, policy, costs, new Set(reachable));
  return {
    reachable,
    at(s) {
      const value = (i: number): number => values[i]?.[s] ?? Infinity;
      const materials: Record<string, number> = {};
      sorted.forEach((k, i) => {
        materials[k] = value(i + 2);
      });
      return { operations: value(0), prisms: value(1), materials };
    },
  };
}

/**
 * Expected material use from `start` under a proper policy. Materials the
 * policy never uses from `start` are left out.
 */
export function evaluatePolicy(mdp: Mdp, policy: readonly number[], start: number): ExpectedUse {
  return policyUse(mdp, policy, start).at(start);
}

/**
 * Expected cost to the goal from every state under a stationary policy
 * (`-1` where it has no action); Infinity where the policy does not reach
 * the goal with certainty.
 */
export function policyValues(mdp: Mdp, policy: readonly number[], cost: Cost, what = 'policy'): Float64Array {
  return policyValuesOf(mdp, policy, [{ name: what, cost }])[0] as Float64Array;
}

export interface SafePlan {
  /** W: states with a safe route that reaches the goal with certainty. */
  win: WinningSet;
  /**
   * Actions the cost search chose among: strip steps where the item has no
   * kept row, else every safe action that keeps the item in W.
   */
  allowed: readonly (readonly number[])[];
  ssp: SspResult;
}

/**
 * The safe route: the almost-sure winning set over the safe actions (those
 * that cannot change a kept row), then the lexicographic cost search inside
 * it.
 *
 * An item with no kept row is stripped with Remove Affix without a prism
 * while that keeps the goal certain: a behaviour the ticket asks for, which
 * takes precedence over cost. A strip step overrides the other safe actions
 * of a state only while the combined action sets still reach the goal from
 * that state: the actions elsewhere can lead back into a strip state (an add
 * that always misses the target, say), and a forced strip there would close a
 * loop with no way out. Such overrides are dropped until none is left that
 * cuts the route off. Every allowed action keeps the item inside W, so once
 * every strip state reaches the goal, every state of W does, and the goal is
 * certain.
 */
export function planSafe(mdp: Mdp): SafePlan {
  const sets = safeAllowed(mdp);
  return { ...sets, ssp: lexicographicSsp(mdp, sets.allowed) };
}

/** The winning set of a safe plan and the actions its cost search chooses among (`planSafe`, without the search). */
function safeAllowed(mdp: Mdp): Omit<SafePlan, 'ssp'> {
  const win = almostSureWinning(mdp, (_, a) => a.safe);
  const safe = (s: number): readonly number[] => win.actions[s] ?? [];
  const forced = new Set<number>();
  const allowed: (readonly number[])[] = mdp.goal.map((_, s) => {
    const strip = safe(s).filter((i) => mdp.actions[s]?.[i]?.strip === true);
    if (strip.length === 0) return safe(s);
    forced.add(s);
    return strip;
  });
  for (;;) {
    const reach = reachesGoal(mdp, allowed);
    const cut = [...forced].filter((s) => reach[s] !== true);
    if (cut.length === 0) break;
    for (const s of cut) {
      forced.delete(s);
      allowed[s] = safe(s);
    }
  }
  return { win, allowed };
}

/**
 * The safe plan's expected operations from `start` (`planSafe(mdp).ssp.operations[start]`,
 * up to the iteration's tolerance), or null when no safe route reaches the
 * goal with certainty from it. The value of a state under the allowed
 * actions depends only on the states they can reach from it, so only those
 * are iterated, for the operations alone: often a small part of the graph,
 * and the slow-converging states elsewhere are not swept.
 */
export function safeOperationsFrom(mdp: Mdp, start: number): number | null {
  const { win, allowed } = safeAllowed(mdp);
  if (win.win[start] !== true) return null;
  const reached = new Uint8Array(mdp.goal.length);
  reached[start] = 1;
  const stack = [start];
  for (let s = stack.pop(); s !== undefined; s = stack.pop()) {
    for (const i of allowed[s] ?? []) {
      for (const o of mdp.actions[s]?.[i]?.outcomes ?? []) {
        if (o.to === FAIL || o.probability <= 0 || reached[o.to] === 1) continue;
        reached[o.to] = 1;
        stack.push(o.to);
      }
    }
  }
  const only = allowed.map((acts, s) => (reached[s] === 1 && mdp.goal[s] !== true ? acts : []));
  const [operations] = valueIteration(compile(mdp, only, [(a) => a.operations]), mdp.goal, ['operations']) as [Float64Array];
  return operations[start] ?? null;
}

/**
 * The occupation measure of a stationary policy from `start`: per state, the
 * expected number of visits before the route ends (at the goal, at FAIL, or
 * at a state where the policy has no action). A goal or end state gets the
 * chance the route ends there. Gauss-Seidel sweeps in breadth-first order
 * from the start, self-loops folded in, to the tolerance of the cost
 * iteration. The policy must end with certainty; an action that only repeats
 * its state, or an iteration that does not settle, throws.
 */
export function policyOccupation(mdp: Mdp, policy: readonly number[], start: number): Float64Array {
  const n = mdp.goal.length;
  const actionAt = (s: number): MdpAction | undefined => (mdp.goal[s] === true ? undefined : mdp.actions[s]?.[policy[s] ?? -1]);
  const order: number[] = [start];
  const seen = new Uint8Array(n);
  seen[start] = 1;
  for (let i = 0; i < order.length; i++) {
    const a = actionAt(order[i] as number);
    if (a === undefined) continue;
    for (const o of a.outcomes) {
      if (o.to === FAIL || o.probability <= 0 || seen[o.to] === 1) continue;
      seen[o.to] = 1;
      order.push(o.to);
    }
  }
  const self = new Float64Array(n);
  const inFrom: number[][] = Array.from({ length: n }, () => []);
  const inP: number[][] = Array.from({ length: n }, () => []);
  for (const s of order) {
    const a = actionAt(s);
    if (a === undefined) continue;
    for (const o of a.outcomes) {
      if (o.to === FAIL || o.probability <= 0) continue;
      if (o.to === s) self[s] = (self[s] as number) + o.probability;
      else {
        (inFrom[o.to] as number[]).push(s);
        (inP[o.to] as number[]).push(o.probability);
      }
    }
    if ((self[s] as number) >= SELF_LOOP_ONLY) throw new Error(`the policy only repeats state ${s}`);
  }
  const x = new Float64Array(n);
  for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
    let converged = true;
    for (const t of order) {
      let v = t === start ? 1 : 0;
      const from = inFrom[t] as number[];
      const p = inP[t] as number[];
      for (let j = 0; j < from.length; j++) v += (x[from[j] as number] as number) * (p[j] as number);
      v /= 1 - (self[t] as number);
      if (Math.abs(v - (x[t] as number)) > TOLERANCE * Math.max(1, Math.abs(v))) converged = false;
      x[t] = v;
    }
    if (converged) return x;
  }
  throw new ConvergenceError('occupation');
}
