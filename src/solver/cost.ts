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

/** Allowed actions per state in compressed form, self-loops folded in. */
interface Compiled {
  /** Per state, [actStart[s], actStart[s+1]) indexes its compiled actions. */
  actStart: Int32Array;
  /** MDP action index of each compiled action. */
  actId: Int32Array;
  actCost: Float64Array;
  /** Per compiled action, [outStart[k], outStart[k+1]) indexes its outcomes. */
  outStart: Int32Array;
  outTo: Int32Array;
  outP: Float64Array;
}

function compile(mdp: Mdp, allowed: readonly (readonly number[])[], cost: (a: MdpAction) => number): Compiled {
  const n = mdp.goal.length;
  const actStart = new Int32Array(n + 1);
  const actId: number[] = [];
  const actCost: number[] = [];
  const outStart: number[] = [0];
  const outTo: number[] = [];
  const outP: number[] = [];
  for (let s = 0; s < n; s++) {
    actStart[s] = actId.length;
    for (const i of allowed[s] ?? []) {
      const a = mdp.actions[s]?.[i];
      if (a === undefined) continue;
      let self = 0;
      for (const o of a.outcomes) {
        if (o.to === FAIL && o.probability > 0) throw new Error(`action ${i} of state ${s} can fail; it cannot be costed`);
        if (o.to === s) self += o.probability;
      }
      if (self >= SELF_LOOP_ONLY) continue;
      const scale = 1 / (1 - self);
      for (const o of a.outcomes) {
        if (o.to === s || o.probability <= 0) continue;
        outTo.push(o.to);
        outP.push(o.probability * scale);
      }
      outStart.push(outTo.length);
      actId.push(i);
      actCost.push(cost(a) * scale);
    }
  }
  actStart[n] = actId.length;
  return {
    actStart,
    actId: Int32Array.from(actId),
    actCost: Float64Array.from(actCost),
    outStart: Int32Array.from(outStart),
    outTo: Int32Array.from(outTo),
    outP: Float64Array.from(outP),
  };
}

function qValue(c: Compiled, k: number, v: Float64Array): number {
  let q = c.actCost[k] ?? 0;
  const end = c.outStart[k + 1] ?? 0;
  for (let j = c.outStart[k] ?? 0; j < end; j++) q += (c.outP[j] ?? 0) * (v[c.outTo[j] ?? 0] ?? 0);
  return q;
}

/**
 * Non-goal states that can reach the goal through the compiled actions,
 * closest first. Gauss-Seidel sweeps in this order use fresh values for
 * most successors.
 */
function sweepOrder(c: Compiled, goal: readonly boolean[]): number[] {
  const n = goal.length;
  const preds: number[][] = Array.from({ length: n }, () => []);
  for (let s = 0; s < n; s++) {
    for (let k = c.actStart[s] ?? 0; k < (c.actStart[s + 1] ?? 0); k++) {
      for (let j = c.outStart[k] ?? 0; j < (c.outStart[k + 1] ?? 0); j++) preds[c.outTo[j] ?? 0]?.push(s);
    }
  }
  return backwardOrder(preds, goal);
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

/** Minimal expected cost to the goal; Infinity where the goal is out of reach. */
function valueIteration(c: Compiled, goal: readonly boolean[], what: string): Float64Array {
  const n = goal.length;
  const order = sweepOrder(c, goal);
  const v = new Float64Array(n).fill(Infinity);
  for (let s = 0; s < n; s++) if (goal[s] === true) v[s] = 0;
  for (const s of order) v[s] = 0;
  for (let sweep = 0; sweep < MAX_SWEEPS; sweep++) {
    let converged = true;
    for (const s of order) {
      let best = Infinity;
      for (let k = c.actStart[s] ?? 0; k < (c.actStart[s + 1] ?? 0); k++) {
        const q = qValue(c, k, v);
        if (q < best) best = q;
      }
      const old = v[s] ?? 0;
      if (Math.abs(best - old) > TOLERANCE * Math.max(1, Math.abs(best))) converged = false;
      v[s] = best;
    }
    if (converged) return v;
  }
  throw new ConvergenceError(what);
}

/** Compiled actions of state s whose value is within the tie tolerance of the best. */
function optimalActions(c: Compiled, s: number, v: Float64Array): number[] {
  const best = v[s] ?? Infinity;
  const out: number[] = [];
  for (let k = c.actStart[s] ?? 0; k < (c.actStart[s + 1] ?? 0); k++) {
    if (qValue(c, k, v) <= best + TIE * Math.max(1, Math.abs(best))) out.push(k);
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
 * prisms. Among actions still tied, the lowest `preference` wins.
 */
export function lexicographicSsp(mdp: Mdp, allowed: readonly (readonly number[])[]): SspResult {
  const n = mdp.goal.length;
  const stage1 = compile(mdp, allowed, (a) => a.operations);
  const operations = valueIteration(stage1, mdp.goal, 'operations');

  const allowed2: number[][] = [];
  for (let s = 0; s < n; s++) {
    allowed2.push(Number.isFinite(operations[s] ?? Infinity) && mdp.goal[s] !== true ? optimalActions(stage1, s, operations).map((k) => stage1.actId[k] ?? -1) : []);
  }
  const stage2 = compile(mdp, allowed2, (a) => a.prisms);
  const prisms = valueIteration(stage2, mdp.goal, 'prisms');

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

/**
 * Expected material use from `start` under a proper policy. Materials the
 * policy never uses from `start` are left out.
 */
export function evaluatePolicy(mdp: Mdp, policy: readonly number[], start: number): ExpectedUse {
  const reachable = new Set(policyReachable(mdp, policy, start));
  const keys = new Set<string>();
  const single = policy.map((a, s) => (a >= 0 && reachable.has(s) && mdp.goal[s] !== true ? [a] : []));
  for (const s of reachable) {
    const a = mdp.actions[s]?.[policy[s] ?? -1];
    if (a !== undefined) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keys.add(k);
  }
  const value = (cost: (a: MdpAction) => number, what: string): number => {
    const c = compile(mdp, single, cost);
    const v = valueIteration(c, mdp.goal, what);
    return v[start] ?? Infinity;
  };
  const materials: Record<string, number> = {};
  for (const k of [...keys].sort()) materials[k] = value((a) => a.materials[k] ?? 0, k);
  return { operations: value((a) => a.operations, 'operations'), prisms: value((a) => a.prisms, 'prisms'), materials };
}

/**
 * Expected cost to the goal from every state under a stationary policy
 * (`-1` where it has no action); Infinity where the policy does not reach
 * the goal with certainty.
 */
export function policyValues(mdp: Mdp, policy: readonly number[], cost: (a: MdpAction) => number, what = 'policy'): Float64Array {
  const single = policy.map((a, s) => (a >= 0 && mdp.goal[s] !== true ? [a] : []));
  return valueIteration(compile(mdp, single, cost), mdp.goal, what);
}

export interface SafePlan {
  /** W: states with a safe route that reaches the goal with certainty. */
  win: WinningSet;
  /** W_clean: the same, with no step whose source set holds a ready row. */
  clean: WinningSet;
  /** W_held: the same, with no step whose source set holds a row that was ready at the start. */
  held: WinningSet;
  /**
   * Actions the cost search chose among: strip steps where the item has
   * nothing to keep, else clean ones in W_clean, else ones
   * that leave the rows ready at the start alone in W_held, else all safe
   * ones in W.
   */
  allowed: readonly (readonly number[])[];
  ssp: SspResult;
}

/**
 * The safe route: almost-sure winning sets, then the lexicographic cost
 * search inside them.
 *
 * An item with nothing to keep (no protected and no ready row) is stripped
 * with Remove Affix without a prism while that keeps the goal certain: a
 * behaviour the ticket asks for, which takes precedence over cost. A strip
 * step overrides the tiers below only while the combined action sets still
 * reach the goal from that state: the tier actions elsewhere can lead back
 * into a strip state (an add that always misses the target, say), and a
 * forced strip there would close a loop with no way out. Such overrides are
 * dropped until none is left that cuts the route off.
 *
 * Avoiding steps that can hit a ready row comes before
 * cost, in tiers: a state uses only clean steps when it can still finish that
 * way; otherwise only steps that leave the affixes the player has now alone
 * when it can finish that way; otherwise any safe step, with a warning.
 * W_clean ⊆ W_held ⊆ W, and each tier's actions keep the item inside its
 * set, so the tier action sets alone reach the goal with certainty. Every
 * allowed action keeps the item inside W, so once every strip state reaches
 * the goal, every state of W does, and the goal is certain.
 */
export function planSafe(mdp: Mdp): SafePlan {
  const win = almostSureWinning(mdp, (_, a) => a.safe);
  const held = almostSureWinning(mdp, (_, a) => a.safe && !a.hitsHeld);
  const clean = almostSureWinning(mdp, (_, a) => a.safe && !a.hitsReady);
  const tier = (s: number): readonly number[] => {
    if (clean.win[s] === true) return clean.actions[s] ?? [];
    if (held.win[s] === true) return held.actions[s] ?? [];
    return win.actions[s] ?? [];
  };
  const forced = new Set<number>();
  const allowed: (readonly number[])[] = mdp.goal.map((_, s) => {
    const strip = (win.actions[s] ?? []).filter((i) => mdp.actions[s]?.[i]?.strip === true);
    if (strip.length === 0) return tier(s);
    forced.add(s);
    return strip;
  });
  for (;;) {
    const reach = reachesGoal(mdp, allowed);
    const cut = [...forced].filter((s) => reach[s] !== true);
    if (cut.length === 0) break;
    for (const s of cut) {
      forced.delete(s);
      allowed[s] = tier(s);
    }
  }
  return { win, clean, held, allowed, ssp: lexicographicSsp(mdp, allowed) };
}
