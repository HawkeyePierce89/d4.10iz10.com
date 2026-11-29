// The v1 solver's almost-sure fixpoint and value iteration, kept verbatim as
// the reference the faster versions are tested against (bit for bit). Not
// imported by app code.

import { ConvergenceError, MAX_SWEEPS, SELF_LOOP_ONLY, type ExpectedUse, type SspResult } from './cost.ts';
import { FAIL, type Mdp, type MdpAction } from './mdp.ts';
import { policyReachable, reachesGoal, type ActionFilter, type WinningSet } from './winning.ts';

const TOLERANCE = 1e-10;
const TIE = 1e-9;

function successors(a: MdpAction): number[] {
  return a.outcomes.filter((o) => o.probability > 0).map((o) => o.to);
}

export function referenceAlmostSureWinning(mdp: Mdp, allowed: ActionFilter): WinningSet {
  const n = mdp.goal.length;
  let win = new Array<boolean>(n).fill(true);
  let acts: number[][] = [];
  for (;;) {
    acts = [];
    for (let s = 0; s < n; s++) {
      const list: number[] = [];
      if (win[s] === true && mdp.goal[s] !== true) {
        (mdp.actions[s] ?? []).forEach((a, i) => {
          if (allowed(s, a) && successors(a).every((t) => t !== FAIL && win[t] === true)) list.push(i);
        });
      }
      acts.push(list);
    }
    const reach = reachesGoal(mdp, acts);
    const next = reach.map((r, s) => r && win[s] === true);
    if (next.every((v, s) => v === win[s])) break;
    win = next;
  }
  return { win, actions: win.map((w, s) => (w ? (acts[s] ?? []) : [])) };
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
function backwardOrder(preds: readonly (readonly number[])[], seeds: readonly boolean[], include: (s: number) => boolean = () => true): number[] {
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

/**
 * Lexicographic search over the allowed actions: operations first, then
 * prisms. Among actions still tied, the lowest `preference` wins.
 */
export function referenceLexicographicSsp(mdp: Mdp, allowed: readonly (readonly number[])[]): SspResult {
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

/**
 * Expected material use from `start` under a proper policy. Materials the
 * policy never uses from `start` are left out.
 */
export function referenceEvaluatePolicy(mdp: Mdp, policy: readonly number[], start: number): ExpectedUse {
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

