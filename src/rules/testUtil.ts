// Shared helpers for the rules and solver tests. Not imported by app code.

import { gameIndex } from '../data/gameData.ts';
import type { RulesContext } from './actions.ts';
import { DEFAULT_ASSUMPTIONS } from './assumptions.ts';
import { makeRow } from './state.ts';
import type { Assumptions, ItemState, Rarity, Row, Target } from './types.ts';

export function prismId(name: string): string {
  const prism = gameIndex.prisms.find((p) => p.name === name);
  if (prism === undefined) throw new Error(`no prism ${name}`);
  return prism.id;
}

export function ctxWith(overrides: Partial<Assumptions> = {}): RulesContext {
  return { index: gameIndex, assumptions: { ...DEFAULT_ASSUMPTIONS, ...overrides } };
}

/** A row spec: an affix name, optionally with the `+ench` suffix. */
export function row(spec: string): Row {
  const [affix = '', ...flags] = spec.split('+');
  return makeRow(affix, { enchanted: flags.includes('ench') });
}

/** An item; non-Legendary unless `rarity` says otherwise, whatever its row count. */
export function item(itemType: string, rows: string[], rarity: Rarity = 'nonLegendary'): ItemState {
  return { itemType, rarity, rows: rows.map(row) };
}

/** A target: the wanted affix names. */
export function target(...affixes: string[]): Target {
  return { affixes };
}
