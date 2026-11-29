// Almost-sure reachability: the states from which some policy reaches the
// goal with certainty while using only allowed actions. Weights play no part:
// an outcome counts when its probability is positive.
//
// The greatest fixpoint: start with W = every state and the allowed actions
// that cannot fail. Repeat until stable: W loses the states that cannot reach
// the goal through the remaining actions, and an action is dropped once a
// state it can lead to (or the state it belongs to) has left W. Only the
// actions into a state that left are touched, through the predecessor lists
// of `MdpEdges`, which every fixpoint on the same MDP can share.

import { FAIL, type Mdp, type MdpAction } from './mdp.ts';

export interface WinningSet {
  /** Membership per state. */
  win: readonly boolean[];
  /** Per state in the set, the allowed actions whose every successor stays in the set; empty elsewhere. */
  actions: readonly (readonly number[])[];
}

export type ActionFilter = (state: number, action: MdpAction) => boolean;

function successors(a: MdpAction): number[] {
  return a.outcomes.filter((o) => o.probability > 0).map((o) => o.to);
}

/**
 * The positive-probability edges of an MDP. Action i of state s has the id
 * actStart[s] + i.
 */
export interface MdpEdges {
  actStart: Int32Array;
  /** State of each action id. */
  actState: Int32Array;
  /** The action has a positive-probability outcome to FAIL. */
  canFail: Uint8Array;
  /** Per state t, [inStart[t], inStart[t+1]) indexes the ids of the actions with a positive outcome into t, ascending. */
  inStart: Int32Array;
  inAct: Int32Array;
}

export function mdpEdges(mdp: Mdp): MdpEdges {
  const n = mdp.goal.length;
  const actStart = new Int32Array(n + 1);
  for (let s = 0; s < n; s++) actStart[s + 1] = (actStart[s] as number) + (mdp.actions[s]?.length ?? 0);
  const count = actStart[n] as number;
  const actState = new Int32Array(count);
  const canFail = new Uint8Array(count);
  // Each (action, successor) pair once, in ascending action id: counted
  // first, then filled in.
  const last = new Int32Array(n).fill(-1);
  const inStart = new Int32Array(n + 1);
  for (let s = 0; s < n; s++) {
    const list = mdp.actions[s] ?? [];
    for (let i = 0; i < list.length; i++) {
      const g = (actStart[s] as number) + i;
      actState[g] = s;
      for (const o of (list[i] as MdpAction).outcomes) {
        if (o.probability <= 0) continue;
        if (o.to === FAIL) {
          canFail[g] = 1;
          continue;
        }
        if (last[o.to] === g) continue;
        last[o.to] = g;
        inStart[o.to + 1] = (inStart[o.to + 1] as number) + 1;
      }
    }
  }
  for (let t = 0; t < n; t++) inStart[t + 1] = (inStart[t + 1] as number) + (inStart[t] as number);
  const inAct = new Int32Array(inStart[n] as number);
  const fill = inStart.slice(0, n);
  last.fill(-1);
  for (let s = 0; s < n; s++) {
    const list = mdp.actions[s] ?? [];
    for (let i = 0; i < list.length; i++) {
      const g = (actStart[s] as number) + i;
      for (const o of (list[i] as MdpAction).outcomes) {
        if (o.probability <= 0 || o.to === FAIL || last[o.to] === g) continue;
        last[o.to] = g;
        inAct[fill[o.to] as number] = g;
        fill[o.to] = (fill[o.to] as number) + 1;
      }
    }
  }
  return { actStart, actState, canFail, inStart, inAct };
}

/** Marks every state that reaches a goal state through the actions with `live[id]` set. */
function reachThrough(goal: readonly boolean[], edges: MdpEdges, live: Uint8Array | null): Uint8Array {
  const n = goal.length;
  const reach = new Uint8Array(n);
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (goal[s] === true) {
      reach[s] = 1;
      stack.push(s);
    }
  }
  const { inStart, inAct, actState } = edges;
  while (stack.length > 0) {
    const t = stack.pop() as number;
    const end = inStart[t + 1] as number;
    for (let j = inStart[t] as number; j < end; j++) {
      const g = inAct[j] as number;
      if (live !== null && live[g] === 0) continue;
      const s = actState[g] as number;
      if (reach[s] === 1) continue;
      reach[s] = 1;
      stack.push(s);
    }
  }
  return reach;
}

/** States that can reach a goal state with positive probability through any action. */
export function reachesGoalByAnyAction(mdp: Mdp, edges: MdpEdges = mdpEdges(mdp)): boolean[] {
  return Array.from(reachThrough(mdp.goal, edges, null), (r) => r === 1);
}

export function almostSureWinning(mdp: Mdp, allowed: ActionFilter, edges: MdpEdges = mdpEdges(mdp)): WinningSet {
  const n = mdp.goal.length;
  const { actStart, canFail, inStart, inAct } = edges;
  const live = new Uint8Array(actStart[n] as number);
  for (let s = 0; s < n; s++) {
    if (mdp.goal[s] === true) continue;
    (mdp.actions[s] ?? []).forEach((a, i) => {
      const g = (actStart[s] as number) + i;
      if (canFail[g] === 0 && allowed(s, a)) live[g] = 1;
    });
  }
  const win = new Uint8Array(n).fill(1);
  for (;;) {
    const reach = reachThrough(mdp.goal, edges, live);
    const lost: number[] = [];
    for (let s = 0; s < n; s++) if (win[s] === 1 && reach[s] === 0) lost.push(s);
    if (lost.length === 0) break;
    for (const t of lost) {
      win[t] = 0;
      live.fill(0, actStart[t] as number, actStart[t + 1] as number);
      const end = inStart[t + 1] as number;
      for (let j = inStart[t] as number; j < end; j++) live[inAct[j] as number] = 0;
    }
  }
  const actions: number[][] = [];
  for (let s = 0; s < n; s++) {
    const list: number[] = [];
    if (win[s] === 1) {
      const base = actStart[s] as number;
      const end = actStart[s + 1] as number;
      for (let g = base; g < end; g++) if (live[g] === 1) list.push(g - base);
    }
    actions.push(list);
  }
  return { win: Array.from(win, (w) => w === 1), actions };
}

/** States that can reach a goal state with positive probability through the given actions. */
export function reachesGoal(mdp: Mdp, acts: readonly (readonly number[])[]): boolean[] {
  const n = mdp.goal.length;
  const preds: number[][] = Array.from({ length: n }, () => []);
  acts.forEach((list, s) => {
    for (const i of list) {
      const a = mdp.actions[s]?.[i];
      if (a === undefined) continue;
      for (const t of successors(a)) if (t !== FAIL && t !== s) preds[t]?.push(s);
    }
  });
  const reach = mdp.goal.map((g) => g);
  const queue = reach.flatMap((r, s) => (r ? [s] : []));
  while (queue.length > 0) {
    const t = queue.pop() as number;
    for (const s of preds[t] ?? []) {
      if (reach[s] === true) continue;
      reach[s] = true;
      queue.push(s);
    }
  }
  return reach;
}

/**
 * Whether a stationary policy reaches the goal with certainty from `start`:
 * no reachable state lacks an action or can fail, and every reachable state
 * can still reach the goal.
 */
export function policyReachesGoalSurely(mdp: Mdp, policy: readonly number[], start: number): boolean {
  const seen = new Set<number>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const s = queue.pop() as number;
    if (mdp.goal[s] === true) continue;
    const a = mdp.actions[s]?.[policy[s] ?? -1];
    if (a === undefined) return false;
    for (const t of successors(a)) {
      if (t === FAIL) return false;
      if (!seen.has(t)) {
        seen.add(t);
        queue.push(t);
      }
    }
  }
  const acts = mdp.goal.map((_, s) => (seen.has(s) && (policy[s] ?? -1) >= 0 ? [policy[s] as number] : []));
  const reach = reachesGoal(mdp, acts);
  return [...seen].every((s) => reach[s] === true);
}

/** States reachable from `start` under a policy, start included. */
export function policyReachable(mdp: Mdp, policy: readonly number[], start: number): number[] {
  const seen = new Set<number>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const s = queue.pop() as number;
    if (mdp.goal[s] === true) continue;
    const a = mdp.actions[s]?.[policy[s] ?? -1];
    if (a === undefined) continue;
    for (const t of successors(a)) {
      if (t !== FAIL && !seen.has(t)) {
        seen.add(t);
        queue.push(t);
      }
    }
  }
  return [...seen].sort((a, b) => a - b);
}
