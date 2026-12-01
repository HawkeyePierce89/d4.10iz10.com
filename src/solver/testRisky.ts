// Test-only evaluation of any stationary policy on a risky plan's cost MDP
// (the tests check `planRisky`'s policy against others with it).

import { policyValuesOf, type PolicyCost } from './cost.ts';
import type { MdpAction } from './mdp.ts';
import type { RiskyMdp, RiskyMdpAction, RiskyPlan } from './risky.ts';
import { policyReachable } from './winning.ts';

interface PolicyTotals {
  loss: Float64Array;
  operations: Float64Array;
  prisms: Float64Array;
  byKey: ReadonlyMap<string, Float64Array>;
}

function policyTotals(mdp: RiskyMdp, policy: readonly number[], keys: readonly string[], only?: ReadonlySet<number>): PolicyTotals {
  const costs: PolicyCost[] = [
    { name: 'loss', cost: (a) => (a as RiskyMdpAction).loss },
    { name: 'operations', cost: (a) => a.operations },
    { name: 'prisms', cost: (a) => a.prisms },
    ...keys.map((k) => ({ name: k, cost: (a: MdpAction) => a.materials[k] ?? 0 })),
  ];
  const [loss, operations, prisms, ...byKey] = policyValuesOf(mdp, policy, costs, only) as [Float64Array, Float64Array, Float64Array, ...Float64Array[]];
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
export function riskyPolicyUse(plan: RiskyPlan, policy: readonly number[], start: number): RiskyPolicyUse {
  const { costMdp } = plan;
  const reachable = policyReachable(costMdp, policy, start);
  const keySet = new Set<string>();
  for (const s of reachable) {
    const a = costMdp.goal[s] === true ? undefined : costMdp.actions[s]?.[policy[s] ?? -1];
    if (a !== undefined) for (const [k, amount] of Object.entries(a.materials)) if (amount > 0) keySet.add(k);
  }
  const keys = [...keySet].sort();
  const totals = policyTotals(costMdp, policy, keys, new Set(reachable));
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
