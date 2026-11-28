// Pinned source of the game data. Everything the data pipeline reads comes
// from this one commit of DiabloTools/d4data, fetched sparsely into a cache
// directory outside the repository (see fetch.ts).

export const D4DATA_REPO_URL = 'https://github.com/DiabloTools/d4data.git';

/** "Rebuilt JSON 3.2.4.74043", 2026-10-29. */
export const D4DATA_COMMIT = '75e619f0d90a0951945747f45feef59c076a5db0';

/** Game build the pinned commit was extracted from (its `buildVersion.txt`). */
export const D4DATA_EXPECTED_BUILD = '3.2.4.74043';

/** Default cache location, relative to the home directory. `$D4DATA_DIR` overrides it. */
export const D4DATA_DEFAULT_CACHE_SUBDIR = '.cache/d4-cube-planner/d4data';

const STRING_LIST_DIR = '/json/enUS_Text/meta/StringList';

/**
 * Sparse-checkout patterns (non-cone, gitignore syntax, anchored at the
 * repository root). Only these paths are ever materialised; the rest of the
 * ~10 GB repository stays as unfetched blobs.
 */
export const D4DATA_SPARSE_PATHS: readonly string[] = [
  '/buildVersion.txt',

  // Game definitions.
  '/json/base/meta/Affix/*.aff.json',
  '/json/base/meta/ItemType/*.itt.json',
  '/json/base/meta/Recipe/*HoradricCube*',
  // Cube ingredients (prisms are the X2_HoradricCube_TuningStone_* items).
  '/json/base/meta/Item/X2_HoradricCube_*.itm.json',

  // English text.
  `${STRING_LIST_DIR}/AttributeDescriptions.stl.json`,
  // Damage-type (Damage_<Type>) and resource (Resource_Type_<Name>) parameter text.
  `${STRING_LIST_DIR}/UIToolTips.stl.json`,
  `${STRING_LIST_DIR}/Power_*.stl.json`,
  `${STRING_LIST_DIR}/SkillTags.stl.json`,
  // Recipe names and prism / ingredient names.
  `${STRING_LIST_DIR}/Recipe_*HoradricCube*.stl.json`,
  `${STRING_LIST_DIR}/Item_X2_HoradricCube_*.stl.json`,
  `${STRING_LIST_DIR}/ItemType_*.stl.json`,

  // Lookup tables.
  '/json/CoreTOC_flat.json',
  '/json/GBID.json',
  '/json/base/meta/GameBalance/DataAttributes.gam.json',
  '/json/base/meta/Global/ui.glo.json',
  '/attributes.json',
];

/**
 * The 15 item types a Barbarian can equip, identified by their ItemType file
 * name (`json/base/meta/ItemType/<id>.itt.json`).
 */
export const BARBARIAN_ITEM_TYPE_IDS: readonly string[] = [
  'Helm',
  'ChestArmor',
  'Gloves',
  'Legs',
  'Boots',
  'Amulet',
  'Ring',
  'Axe',
  'Mace',
  'Sword',
  'Flail',
  'Axe2H',
  'Mace2H',
  'Sword2H',
  'Polearm',
];

/** Index of the Barbarian in per-class arrays such as `fAllowedForPlayerClass`. */
export const BARBARIAN_CLASS_INDEX = 2;
