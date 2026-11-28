// The committed game data and the indexes the rules layer and UI read it
// through. Nothing here is game-specific: every name and number comes from
// the generated file.

import rawData from './generated/barbarian.json';
import type { AffixEntry, AffixVariantData, GameData, ItemTypeData, PrismData } from './schema.ts';

/** An affix as it exists on one item type: its display name and the variant that rolls there. */
export interface LegalAffix {
  name: string;
  variant: AffixVariantData;
}

/** One member of a roll pool. */
export interface PoolMember {
  name: string;
  variantId: string;
  weight: number;
}

export interface GameIndex {
  data: GameData;
  /** Version string for anything persisted against this data (session storage). */
  dataVersion: string;
  itemTypes: readonly ItemTypeData[];
  prisms: readonly PrismData[];
  itemType(id: string): ItemTypeData | undefined;
  prism(id: string): PrismData | undefined;
  /** Affix entry by display name. */
  affix(name: string): AffixEntry | undefined;
  /** Affixes legal on an item type, sorted by name. Empty for an unknown item type. */
  legalAffixes(itemTypeId: string): readonly LegalAffix[];
  /** The variant of a display name that rolls on an item type. */
  variantFor(itemTypeId: string, name: string): AffixVariantData | undefined;
  /** Roll pool on an item type: all legal affixes for null, else those the prism selects. */
  pool(itemTypeId: string, prismId: string | null): readonly PoolMember[];
}

export function buildIndex(data: GameData): GameIndex {
  const itemTypes = new Map(data.itemTypes.map((t) => [t.id, t]));
  const prisms = new Map(data.prisms.map((p) => [p.id, p]));
  const affixes = new Map(data.affixes.map((a) => [a.name, a]));

  const legal = new Map<string, LegalAffix[]>();
  const variants = new Map<string, Map<string, AffixVariantData>>();
  for (const t of data.itemTypes) {
    legal.set(t.id, []);
    variants.set(t.id, new Map());
  }
  for (const entry of data.affixes) {
    for (const variant of entry.variants) {
      for (const t of variant.itemTypes) {
        const byName = variants.get(t);
        if (byName === undefined) throw new Error(`variant ${variant.id} names unknown item type ${t}`);
        if (byName.has(entry.name)) throw new Error(`${entry.name} has two variants on ${t}`);
        byName.set(entry.name, variant);
        legal.get(t)?.push({ name: entry.name, variant });
      }
    }
  }

  const pools = new Map<string, PoolMember[]>();
  const poolKey = (t: string, p: string | null): string => `${t}\u0000${p ?? ''}`;
  for (const [t, list] of legal) {
    const toMember = (a: LegalAffix): PoolMember => ({ name: a.name, variantId: a.variant.id, weight: a.variant.weight });
    pools.set(poolKey(t, null), list.map(toMember));
    for (const p of data.prisms) {
      pools.set(poolKey(t, p.id), list.filter((a) => a.variant.prisms.includes(p.id)).map(toMember));
    }
  }

  return {
    data,
    dataVersion: `${data.schemaVersion}-${data.d4data.build}-${data.d4data.commit.slice(0, 12)}`,
    itemTypes: data.itemTypes,
    prisms: data.prisms,
    itemType: (id) => itemTypes.get(id),
    prism: (id) => prisms.get(id),
    affix: (name) => affixes.get(name),
    legalAffixes: (t) => legal.get(t) ?? [],
    variantFor: (t, name) => variants.get(t)?.get(name),
    pool: (t, p) => pools.get(poolKey(t, p)) ?? [],
  };
}

/** The committed Barbarian data. */
export const gameData: GameData = rawData as GameData;

export const gameIndex: GameIndex = buildIndex(gameData);
