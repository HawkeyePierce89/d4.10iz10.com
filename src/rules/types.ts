// Core types of the rules layer. Pure data: no React, no UI imports, and no
// game-specific names. Affixes are identified by their English display name,
// which is unique per item type in the generated data file.

/**
 * Item rarity as the rules see it. Magic and Rare are one "non-Legendary"
 * class because no operation behaves differently between them (a flagged
 * assumption of the plan).
 */
export type Rarity = 'nonLegendary' | 'legendary';

/** Most affix rows an item can hold. */
export const MAX_ROWS = 4;

export interface Row {
  /** Affix display name. */
  affix: string;
  /** The row holds the item's Occultist slot. The Cube skips it. */
  enchanted: boolean;
}

export interface ItemState {
  itemType: string;
  rarity: Rarity;
  /** Up to four rows, in the order the player entered them. */
  rows: readonly Row[];
}

/**
 * The wanted affixes, by display name. A row whose affix is in the target is
 * kept: no safe step may change it.
 */
export interface Target {
  affixes: readonly string[];
}

/**
 * Prism counts by prism id. A missing entry or null means "left blank".
 * The solver reads counts only as available or not (see `isPrismAvailable`).
 */
export type PrismInventory = Readonly<Record<string, number | null | undefined>>;

export type ChaoticDestination = 'data' | 'differentCategory';
export type SourceRowProbability = 'uniform' | 'worstCase';
export type WeightModel = 'nWeight' | 'uniform';

export interface Assumptions {
  /** Two affixes of the same `gbidAffixFamily` cannot coexist on one item. */
  families: boolean;
  /** Where a Chaotic Reroll draws its new affix from. */
  chaoticDestination: ChaoticDestination;
  /** How the Cube picks the source row among the matching ones. */
  sourceRowProbability: SourceRowProbability;
  /** Roll weights inside a pool. */
  weights: WeightModel;
  /** How many random options one Occultist enchant shows, besides "keep". */
  occultistOffer: number;
}

export type AssumptionId = keyof Assumptions;

/** A prism counts as available when its count is positive or left blank. */
export function isPrismAvailable(inventory: PrismInventory, prismId: string): boolean {
  const count = inventory[prismId];
  return count === undefined || count === null || count > 0;
}
