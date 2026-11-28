// Almost-sure reachability: the states from which some policy reaches the
// goal with certainty while using only allowed actions. Weights play no part:
// an outcome counts when its probability is positive.
//
// Start with W = every state. Repeat until stable: restrict each state to
// its allowed actions whose every successor is in W, then set W to the states
// that can reach the goal through those actions.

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

export function almostSureWinning(mdp: Mdp, allowed: ActionFilter): WinningSet {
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
