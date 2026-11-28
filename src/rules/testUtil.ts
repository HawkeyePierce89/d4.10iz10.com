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

/** A row spec: an affix name, optionally with `+ga`, `+ench` and `+prot` suffixes. */
export function row(spec: string): Row {
  const [affix = '', ...flags] = spec.split('+');
  return makeRow(affix, { ga: flags.includes('ga'), enchanted: flags.includes('ench'), manualProtect: flags.includes('prot') });
}

export function item(itemType: string, rows: string[], rarity?: Rarity): ItemState {
  return { itemType, rarity: rarity ?? (rows.length >= 4 ? 'legendary' : 'nonLegendary'), rows: rows.map(row) };
}

/** A target spec: affix names, `+ga` for must-be-GA. */
export function target(...specs: string[]): Target {
  return {
    affixes: specs.map((s) => {
      const [affix = '', flag] = s.split('+');
      return { affix, ga: flag === 'ga' };
    }),
  };
}
