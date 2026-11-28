// Target checks: whether the goal is met, and why a target cannot be reached.
//
// The target is met once every target affix is present, with GA where the
// target requires it. Rows left over when the target has fewer than four
// affixes are "don't care" (a flagged assumption of the plan).

import type { GameIndex } from '../data/gameData.ts';
import { classifyRows, targetEntry } from './classify.ts';
import { MAX_ROWS, type AssumptionId, type Assumptions, type ItemState, type Target } from './types.ts';

export type ImpossibilityReason =
  | { kind: 'notLegal'; affix: string; itemType: string }
  | { kind: 'gaMissing'; affix: string }
  | { kind: 'familyConflict'; affixes: readonly [string, string]; family: string; assumption: AssumptionId }
  | { kind: 'tooManyAffixes'; count: number; max: number }
  | { kind: 'duplicateTarget'; affix: string };

export function isGoalMet(state: ItemState, target: Target): boolean {
  return target.affixes.every((t) => state.rows.some((r) => r.affix === t.affix && (!t.ga || r.ga)));
}

/**
 * Reasons the target cannot be reached from the state; empty when nothing
 * rules it out up front. No operation creates a GA, so a must-be-GA affix
 * needs a GA row of that affix already on the item.
 */
export function checkTarget(index: GameIndex, state: ItemState, target: Target, assumptions: Assumptions): ImpossibilityReason[] {
  const reasons: ImpossibilityReason[] = [];
  const seen = new Set<string>();
  for (const t of target.affixes) {
    if (seen.has(t.affix)) reasons.push({ kind: 'duplicateTarget', affix: t.affix });
    seen.add(t.affix);
    if (index.variantFor(state.itemType, t.affix) === undefined) reasons.push({ kind: 'notLegal', affix: t.affix, itemType: state.itemType });
    if (t.ga && !state.rows.some((r) => r.affix === t.affix && r.ga)) reasons.push({ kind: 'gaMissing', affix: t.affix });
  }

  const classes = classifyRows(state, target);
  const protectedExtra = state.rows.filter((r, i) => classes[i]?.protected === true && targetEntry(target, r.affix) === undefined);

  if (assumptions.families) {
    // Affixes that must coexist at the end: the target and the protected rows outside it.
    const mustCoexist = [...new Set([...target.affixes.map((t) => t.affix), ...protectedExtra.map((r) => r.affix)])];
    const byFamily = new Map<string, string>();
    for (const affix of mustCoexist) {
      const family = index.variantFor(state.itemType, affix)?.family ?? null;
      if (family === null) continue;
      const other = byFamily.get(family);
      if (other === undefined) byFamily.set(family, affix);
      else reasons.push({ kind: 'familyConflict', affixes: [other, affix], family, assumption: 'families' });
    }
  }

  const count = seen.size + protectedExtra.length;
  if (count > MAX_ROWS) reasons.push({ kind: 'tooManyAffixes', count, max: MAX_ROWS });
  return reasons;
}
