// Target checks: whether the goal is met, and why a target cannot be reached.
//
// The target is met once every target affix is present. Rows left over when
// the target has fewer than four affixes are "don't care" (a flagged
// assumption of the plan).

import type { GameIndex } from '../data/gameData.ts';
import { MAX_ROWS, type AssumptionId, type Assumptions, type ItemState, type Target } from './types.ts';

export type ImpossibilityReason =
  | { kind: 'notLegal'; affix: string; itemType: string }
  | { kind: 'familyConflict'; affixes: readonly [string, string]; family: string; assumption: AssumptionId }
  | { kind: 'tooManyAffixes'; count: number; max: number }
  | { kind: 'duplicateTarget'; affix: string };

export function isGoalMet(state: ItemState, target: Target): boolean {
  return target.affixes.every((affix) => state.rows.some((r) => r.affix === affix));
}

/**
 * Reasons the target cannot be reached from the state; empty when nothing
 * rules it out up front: an affix not legal on the item type, an affix
 * listed twice, more affixes than an item holds, or (under the families
 * assumption) two target affixes of one family.
 */
export function checkTarget(index: GameIndex, state: ItemState, target: Target, assumptions: Assumptions): ImpossibilityReason[] {
  const reasons: ImpossibilityReason[] = [];
  const seen = new Set<string>();
  for (const affix of target.affixes) {
    if (seen.has(affix)) reasons.push({ kind: 'duplicateTarget', affix });
    seen.add(affix);
    if (index.variantFor(state.itemType, affix) === undefined) reasons.push({ kind: 'notLegal', affix, itemType: state.itemType });
  }

  if (assumptions.families) {
    const byFamily = new Map<string, string>();
    for (const affix of seen) {
      const family = index.variantFor(state.itemType, affix)?.family ?? null;
      if (family === null) continue;
      const other = byFamily.get(family);
      if (other === undefined) byFamily.set(family, affix);
      else reasons.push({ kind: 'familyConflict', affixes: [other, affix], family, assumption: 'families' });
    }
  }

  if (seen.size > MAX_ROWS) reasons.push({ kind: 'tooManyAffixes', count: seen.size, max: MAX_ROWS });
  return reasons;
}
