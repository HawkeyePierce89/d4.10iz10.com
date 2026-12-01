// Seeded random solver inputs for property and exactness tests. Not imported
// by app code.

import { gameIndex } from '../data/gameData.ts';
import { ASSUMPTION_IDS, ASSUMPTIONS } from '../rules/assumptions.ts';
import { makeRow } from '../rules/state.ts';
import { MAX_ROWS, type Assumptions, type ItemState, type PrismInventory, type Row, type Target } from '../rules/types.ts';
import type { Rng } from './prng.ts';

export interface Start {
  state: ItemState;
  target: Target;
}

/**
 * A random legal item with a random target on the same item type; one row at
 * most is enchanted. The item type is random unless given. The rarity is
 * drawn independently of the row count, as the player selects it, so a
 * four-row item may be non-Legendary.
 */
export function randomStart(rng: Rng, itemType: string = rng.pick(gameIndex.itemTypes).id): Start {
  const legal = gameIndex.legalAffixes(itemType).map((a) => a.name);
  const affixes = rng.sample(legal, rng.int(0, MAX_ROWS));
  const enchanted = affixes.length > 0 && rng.chance(0.3) ? rng.int(0, affixes.length - 1) : -1;
  const rows: Row[] = affixes.map((affix, i) => makeRow(affix, { enchanted: i === enchanted }));
  const state: ItemState = { itemType, rarity: rng.chance(0.3) ? 'legendary' : 'nonLegendary', rows };
  // Targets mix affixes already on the item with new ones.
  const fromItem = rng.sample(affixes, rng.int(0, affixes.length));
  const others = rng.sample(
    legal.filter((a) => !affixes.includes(a)),
    rng.int(fromItem.length === 0 ? 1 : 0, MAX_ROWS - fromItem.length),
  );
  return { state, target: { affixes: [...fromItem, ...others].slice(0, MAX_ROWS) } };
}

/**
 * A full (four-row) item whose target keeps two or three of its rows and
 * replaces the others: the kept rows leave few safe actions, so these starts
 * reach the risky and farming paths far more often than `randomStart`. The
 * rarity is drawn independently, so half of them are non-Legendary, where
 * Remove Affix is available.
 */
export function randomKeptStart(rng: Rng, itemType: string): Start {
  const legal = gameIndex.legalAffixes(itemType).map((a) => a.name);
  const affixes = rng.sample(legal, MAX_ROWS);
  const kept = rng.int(2, 3);
  const rows: Row[] = affixes.map((affix) => makeRow(affix));
  const others = rng.sample(
    legal.filter((a) => !affixes.includes(a)),
    MAX_ROWS - kept,
  );
  const rarity = rng.chance(0.5) ? 'legendary' : 'nonLegendary';
  return { state: { itemType, rarity, rows }, target: { affixes: [...affixes.slice(0, kept), ...others] } };
}

/**
 * A random prism inventory: each prism is zero with the given chance, else
 * blank (null) or a positive count, evenly. Blank is stored as null rather
 * than left out, so the inventory survives a JSON round trip unchanged.
 */
export function randomInventory(rng: Rng, zeroChance = 1 / 3): PrismInventory {
  return Object.fromEntries(gameIndex.prisms.map((p) => [p.id, rng.chance(zeroChance) ? 0 : rng.chance(0.5) ? null : rng.int(1, 9)]));
}

/** Random assumptions: every assumption takes one of its registered choices. */
export function randomAssumptions(rng: Rng): Assumptions {
  const picked: Record<string, unknown> = {};
  for (const id of ASSUMPTION_IDS) {
    const choices: readonly { value: unknown }[] = ASSUMPTIONS[id].choices;
    picked[id] = rng.pick(choices).value;
  }
  return picked as unknown as Assumptions;
}
