// The ticket's solver regression cases, built from the project owner's real
// items, and the acceptance probes of the fast-replanning plan. Shared by
// the regression, property, exactness and performance tests. Not imported by
// app code.

import { gameIndex } from '../data/gameData.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import type { ItemState, PrismInventory, Target } from '../rules/types.ts';

export const PRISM = {
  aggressive: prismId('Aggressive Tuning Prism'),
  protector: prismId("Protector's Tuning Prism"),
  resourceful: prismId('Resourceful Tuning Prism'),
  pragmatic: prismId('Pragmatic Tuning Prism'),
  chromatic: prismId('Chromatic Tuning Prism'),
  adept: prismId("Adept's Tuning Prism"),
} as const;

/** Every prism at zero. */
export const NO_PRISMS: PrismInventory = Object.fromEntries(gameIndex.prisms.map((p) => [p.id, 0]));

export interface RegressionCase {
  name: string;
  state: ItemState;
  target: Target;
  inventory: PrismInventory;
}

const AXE_TARGET = target('Weapon Damage', 'Maximum Life', 'Critical Strike Damage Multiplier', 'Strength');

export const CASES = {
  /** 1. Magic boots: Movement Speed (kept), Life Regeneration. */
  boots: {
    name: '1 magic boots',
    state: item('Boots', ['Movement Speed', 'Life Regeneration']),
    target: target('Movement Speed', 'Strength', 'Fury Regeneration', 'to War Cry'),
    inventory: {},
  },
  /** 2. Rare two-handed axe with three kept rows, Adept's prisms at hand. */
  axe: {
    name: '2 rare axe, Adept’s at hand',
    state: item('Axe2H', ['Weapon Damage', 'Maximum Life', 'Critical Strike Damage Multiplier']),
    target: AXE_TARGET,
    inventory: { [PRISM.adept]: 5 },
  },
  /** 2. The same axe with zero Adept's prisms. */
  axeNoAdept: {
    name: '2 rare axe, no Adept’s',
    state: item('Axe2H', ['Weapon Damage', 'Maximum Life', 'Critical Strike Damage Multiplier']),
    target: AXE_TARGET,
    inventory: { [PRISM.adept]: 0 },
  },
  /** 2. The same axe with another row already enchanted and zero Adept's prisms. */
  axeEnchantedNoAdept: {
    name: '2 rare axe, a row enchanted, no Adept’s',
    state: item('Axe2H', ['Weapon Damage', 'Maximum Life+ench', 'Critical Strike Damage Multiplier']),
    target: AXE_TARGET,
    inventory: { [PRISM.adept]: 0 },
  },
  /** 3. Rare amulet whose target holds an affix that is not legal on amulets. */
  amulet: {
    name: '3 rare amulet',
    state: item('Amulet', ['Maximum Resource', 'All Damage Multiplier', 'Resistance to All Elements']),
    target: target('Vulnerable Damage Multiplier', 'Critical Strike Damage Multiplier', 'Critical Strike Chance', 'Resource Generation'),
    inventory: {},
  },
  /** 4. Legendary pants. */
  pants: {
    name: '4 legendary pants',
    state: item('Legs', ['Strength', 'Maximum Life', 'Life on Kill', 'Healing Received'], 'legendary'),
    target: target('Strength', 'Fury Regeneration', 'Armor', 'Resistance to All Elements'),
    inventory: {},
  },
  /** 5. Rare ring. */
  ring: {
    name: '5 rare ring',
    state: item('Ring', ['Strength', 'Attack Speed', 'Fire Resistance']),
    target: target('Critical Strike Chance', 'Vulnerable Damage Multiplier', 'Critical Strike Damage Multiplier', 'Cooldown Reduction'),
    inventory: {},
  },
  /** 6. Rare boots with three unwanted affixes, of three different prism sets. */
  junkBoots: {
    name: '6 rare boots, three unwanted affixes',
    state: item('Boots', ['Armor', 'Impairment Reduction', 'Fire Resistance']),
    target: target('Movement Speed', 'Strength', 'Fury Regeneration', 'to War Cry'),
    inventory: {},
  },
  /** 7. A target with two skill-rank affixes. */
  skillRanks: {
    name: '7 two skill ranks',
    state: item('Boots', ['Movement Speed']),
    target: target('Movement Speed', 'to War Cry', 'to Kick'),
    inventory: {},
  },
  /**
   * 8. The player's rare ring with four affixes, none of them wanted: the
   * fourth affix does not make it Legendary, so Remove Affix stays available.
   * Every prism at hand.
   */
  rareRing: {
    name: '8 rare ring, four affixes',
    state: item('Ring', ['Strength', 'Maximum Life', 'Life on Kill', 'Fire Resistance'], 'nonLegendary'),
    target: target('Critical Strike Chance', 'Critical Strike Damage Multiplier', 'Vulnerable Damage Multiplier', 'Cooldown Reduction'),
    inventory: {},
  },
} satisfies Record<string, RegressionCase>;

export const ALL_CASES: readonly RegressionCase[] = Object.values(CASES);

/**
 * Acceptance probes of the fast-replanning plan: slow v1 solves the solver
 * speed-up is measured on, and that the exactness corpus pins.
 */
export const PROBES = {
  /** Case 5 with every prism at zero. */
  ringNoPrisms: { ...CASES.ring, name: 'probe: 5 rare ring, no prisms', inventory: NO_PRISMS },
  /** Case 4 with every prism at zero. */
  pantsNoPrisms: { ...CASES.pants, name: 'probe: 4 legendary pants, no prisms', inventory: NO_PRISMS },
  /** An empty amulet with four affixes legal on amulets; v1 finds a safe route. */
  emptyAmulet: {
    name: 'probe: empty amulet, four-affix target',
    state: item('Amulet', []),
    target: target('Critical Strike Chance', 'Critical Strike Damage Multiplier', 'Vulnerable Damage Multiplier', 'Cooldown Reduction'),
    inventory: {},
  },
} satisfies Record<string, RegressionCase>;

export const ALL_PROBES: readonly RegressionCase[] = Object.values(PROBES);
