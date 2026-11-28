// Row classification against the target.
//
// - Protected: a GA row whose affix is in the target, or a row the player
//   marked by hand. A safe route never changes a protected row.
// - Ready: an unprotected row that already satisfies its target entry (the
//   affix is in the target, with GA when the target requires it). Hitting a
//   ready row is not a loss of the target outright, but it throws away
//   progress, so the solver avoids it when it can and warns when it cannot.
//
// The two never overlap: a protected row is reported as protected only, so
// a GA target row (protected) is never also a ready row. Manual protection
// only marks a row as protected; it never makes it ready.

import type { ItemState, Row, Target, TargetAffix } from './types.ts';

export type ProtectionReason = 'gaTarget' | 'manual';

export interface RowClass {
  protected: boolean;
  /** Why the row is protected; both reasons can hold. */
  protectionReasons: readonly ProtectionReason[];
  ready: boolean;
  /** The row's affix is one of the target affixes. */
  inTarget: boolean;
}

export function targetEntry(target: Target, affix: string): TargetAffix | undefined {
  return target.affixes.find((t) => t.affix === affix);
}

export function classifyRow(row: Row, target: Target): RowClass {
  const entry = targetEntry(target, row.affix);
  const inTarget = entry !== undefined;
  const reasons: ProtectionReason[] = [];
  if (inTarget && row.ga) reasons.push('gaTarget');
  if (row.manualProtect) reasons.push('manual');
  const isProtected = reasons.length > 0;
  return {
    protected: isProtected,
    protectionReasons: reasons,
    ready: !isProtected && entry !== undefined && (!entry.ga || row.ga),
    inTarget,
  };
}

export function classifyRows(state: ItemState, target: Target): RowClass[] {
  return state.rows.map((row) => classifyRow(row, target));
}
