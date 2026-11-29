// Row classification against the target.
//
// A row is kept when its affix is in the target; every other row is
// expendable. A safe route never changes a kept row, and that includes a row
// that becomes kept along the way, when a step rolls a target affix.

import type { ItemState, Row, Target } from './types.ts';

export interface RowClass {
  /** The row's affix is one of the target affixes, so no safe step may change it. */
  kept: boolean;
}

export function inTarget(target: Target, affix: string): boolean {
  return target.affixes.includes(affix);
}

export function classifyRow(row: Row, target: Target): RowClass {
  return { kept: inTarget(target, row.affix) };
}

export function classifyRows(state: ItemState, target: Target): RowClass[] {
  return state.rows.map((row) => classifyRow(row, target));
}
