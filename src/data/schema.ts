// Shape of the generated game-data file (`src/data/generated/barbarian.json`).
// Written by `npm run data:generate` (scripts/data/generate.ts) and read by
// the site through gameData.ts. Types only, plus the schema version, so the
// Node pipeline and the browser bundle can both import it.

/** Bumped whenever the shape below changes incompatibly. */
export const SCHEMA_VERSION = 1;

export type OperationId = 'addAffix' | 'removeAffix' | 'focusedReroll' | 'chaoticReroll';

/** Where a display name came from: a label of its own, or an inference (see the pipeline). */
export type NameSource = 'label' | 'inferred';

export interface D4DataSource {
  repo: string;
  commit: string;
  /** Game build the commit was extracted from, e.g. `3.2.4.74043`. */
  build: string;
}

export interface PrismData {
  /** Item name, e.g. `X2_HoradricCube_TuningStone_1`. */
  id: string;
  /** English name as the client shows it. */
  name: string;
  /** Ids of the recipes that consume this prism. */
  sourceRecipes: string[];
}

export interface OperationData {
  id: OperationId;
  /** English name as the client shows it, e.g. "Focused Reroll". */
  name: string;
  /** Whether the operation also exists without a prism. */
  prismOptional: boolean;
}

export interface RecipeData {
  id: string;
  operation: OperationId;
  /** Prism id, or null for the no-prism variant. */
  prism: string | null;
  /** Item quality range the recipe accepts, as stored in the recipe. */
  minQuality: number;
  maxQuality: number;
}

export interface ItemTypeData {
  id: string;
  /** English name from the game's item-type string list. */
  name: string;
}

export interface AffixVariantData {
  /** Internal affix id (the affix file name). */
  id: string;
  /** Item-type ids this variant can roll on. */
  itemTypes: string[];
  /** Roll weight inside a pool (`nWeight`). */
  weight: number;
  /** Prism ids whose filter selects this variant. */
  prisms: string[];
  /** `gbidAffixFamily`, or null. */
  family: string | null;
  /** `eCategory`. */
  category: number;
  nameSource: NameSource;
}

/** One entry per display name; the variant is picked by item type. */
export interface AffixEntry {
  /** English display name, exactly as the client shows it. */
  name: string;
  variants: AffixVariantData[];
}

export interface GameData {
  schemaVersion: number;
  d4data: D4DataSource;
  prisms: PrismData[];
  operations: OperationData[];
  recipes: RecipeData[];
  itemTypes: ItemTypeData[];
  affixes: AffixEntry[];
}
