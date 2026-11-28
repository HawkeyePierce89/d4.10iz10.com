// Joins affixes, item types and prisms into the per-variant records the
// generator turns into the site's data file. A variant is one internal affix;
// Task 4 groups variants that share a display name.

import { BARBARIAN_CLASS_INDEX, BARBARIAN_ITEM_TYPE_IDS } from '../config.ts';
import { loadActiveAffixes, type AffixAttribute, type RawAffix } from './affixes.ts';
import { itemTypesForAffix, loadItemTypes, type RawItemType } from './itemTypes.ts';
import {
  EXPECTED_PRISM_FILTERS,
  extractCube,
  prismsForAffix,
  type AffixFilter,
  type CubeData,
  type Prism,
} from './prisms.ts';

export interface AffixVariant {
  /** Internal affix id (the affix file name). */
  id: string;
  weight: number;
  /** `gbidAffixFamily` name, or null. */
  family: string | null;
  category: number;
  /** Ids of the prisms whose filter selects this affix. */
  prisms: string[];
  /** Ids of the class's item types this affix can roll on. */
  itemTypes: string[];
  attributes: AffixAttribute[];
}

export interface VariantCollection {
  variants: AffixVariant[];
  /** Active affixes that roll on none of the class's item types. */
  droppedNoItemType: string[];
}

export function collectVariants(
  affixes: readonly RawAffix[],
  itemTypes: readonly RawItemType[],
  prisms: readonly Prism[],
): VariantCollection {
  const variants: AffixVariant[] = [];
  const droppedNoItemType: string[] = [];
  for (const affix of affixes) {
    const types = itemTypesForAffix(affix, itemTypes);
    if (types.length === 0) {
      droppedNoItemType.push(affix.id);
      continue;
    }
    variants.push({
      id: affix.id,
      weight: affix.nWeight,
      family: affix.family,
      category: affix.eCategory,
      prisms: prismsForAffix(affix, prisms),
      itemTypes: types,
      attributes: affix.attributes,
    });
  }
  return { variants, droppedNoItemType };
}

export interface Extraction extends VariantCollection {
  cube: CubeData;
  itemTypes: RawItemType[];
  /** Number of active affixes before item-type matching. */
  activeAffixCount: number;
  /** Every active affix, before item-type matching (names are resolved for all of them). */
  activeAffixes: RawAffix[];
}

export interface ExtractOptions {
  classIndex?: number;
  itemTypeIds?: readonly string[];
  /** Prism table the derived prisms must equal; defaults to the ticket's. */
  expectedPrisms?: ReadonlyMap<string, AffixFilter>;
}

/** Runs the whole extraction against a d4data checkout root. */
export function extractAll(d4dataRoot: string, options: ExtractOptions = {}): Extraction {
  const classIndex = options.classIndex ?? BARBARIAN_CLASS_INDEX;
  const itemTypeIds = options.itemTypeIds ?? BARBARIAN_ITEM_TYPE_IDS;
  const cube = extractCube(d4dataRoot, options.expectedPrisms ?? EXPECTED_PRISM_FILTERS);
  const itemTypes = loadItemTypes(d4dataRoot, itemTypeIds, classIndex);
  const affixes = loadActiveAffixes(d4dataRoot, classIndex);
  return {
    cube,
    itemTypes,
    activeAffixCount: affixes.length,
    activeAffixes: affixes,
    ...collectVariants(affixes, itemTypes, cube.prisms),
  };
}
