// Item-state helpers: construction, consistency checks and a stable key.

import type { GameIndex } from '../data/gameData.ts';
import { MAX_ROWS, type ItemState, type Row } from './types.ts';

export function makeRow(affix: string, flags: Partial<Omit<Row, 'affix'>> = {}): Row {
  return { affix, ga: flags.ga ?? false, enchanted: flags.enchanted ?? false, manualProtect: flags.manualProtect ?? false };
}

/** The Occultist slot: index of the enchanted row, or null when the slot is free. */
export function enchantedRow(state: ItemState): number | null {
  const i = state.rows.findIndex((r) => r.enchanted);
  return i < 0 ? null : i;
}

export type StateProblem =
  | { kind: 'unknownItemType'; itemType: string }
  | { kind: 'tooManyRows'; count: number }
  | { kind: 'illegalAffix'; affix: string }
  | { kind: 'duplicateAffix'; affix: string }
  | { kind: 'severalEnchanted'; count: number }
  | { kind: 'fullButNotLegendary' };

/**
 * Consistency of a hand-entered item against the confirmed rules: at most
 * four rows, every affix legal on the item type, no affix twice, one
 * Occultist slot at most, and four affixes make the item Legendary.
 */
export function checkItemState(index: GameIndex, state: ItemState): StateProblem[] {
  const problems: StateProblem[] = [];
  if (index.itemType(state.itemType) === undefined) problems.push({ kind: 'unknownItemType', itemType: state.itemType });
  if (state.rows.length > MAX_ROWS) problems.push({ kind: 'tooManyRows', count: state.rows.length });
  const seen = new Set<string>();
  for (const row of state.rows) {
    if (index.variantFor(state.itemType, row.affix) === undefined) problems.push({ kind: 'illegalAffix', affix: row.affix });
    if (seen.has(row.affix)) problems.push({ kind: 'duplicateAffix', affix: row.affix });
    seen.add(row.affix);
  }
  const enchanted = state.rows.filter((r) => r.enchanted).length;
  if (enchanted > 1) problems.push({ kind: 'severalEnchanted', count: enchanted });
  if (state.rows.length >= MAX_ROWS && state.rarity !== 'legendary') problems.push({ kind: 'fullButNotLegendary' });
  return problems;
}

/** A canonical string for a state; equal states give equal keys. */
export function stateKey(state: ItemState): string {
  const rows = state.rows.map((r) => `${r.affix}|${r.ga ? 'g' : ''}${r.enchanted ? 'e' : ''}${r.manualProtect ? 'p' : ''}`);
  return `${state.itemType}#${state.rarity}#${rows.join(';')}`;
}
