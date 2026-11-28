// Horadric Cube recipes (`json/base/meta/Recipe/*HoradricCube*.rcp.json`):
// classification into the four affix operations, the affix filter of each
// Tuning Prism, and the English prism and operation names.
//
// Everything is read from the recipe data. The only hand-written table is
// EXPECTED_PRISM_FILTERS, the ticket's prism table, which the derived result
// must equal exactly.

import path from 'node:path';
import type { RawAffix } from './affixes.ts';
import {
  arrayField,
  asRecord,
  DataFormatError,
  isRecord,
  listDataFiles,
  numberField,
  parseStringList,
  readJsonFile,
  refName,
  refNameList,
  stripMarkup,
  type JsonRecord,
} from './json.ts';

export type Operation = 'addAffix' | 'removeAffix' | 'focusedReroll' | 'chaoticReroll';

export const OPERATIONS: readonly Operation[] = ['addAffix', 'removeAffix', 'focusedReroll', 'chaoticReroll'];

/** Operations whose recipes also exist without a prism. */
export const PRISM_OPTIONAL: Readonly<Record<Operation, boolean>> = {
  addAffix: true,
  removeAffix: true,
  focusedReroll: false,
  chaoticReroll: true,
};

/** `eRecipeType` values. */
export const RECIPE_TYPE = { ITEM_MODIFICATION: 18, BUNDLE: 21 } as const;

/** `tItemModificationDescription.eItemModificationAction` values. */
export const MODIFICATION_ACTION = { ADD_AFFIX: 0, CHANGE_AFFIX: 1, REMOVE_AFFIX: 7 } as const;

/** `eAffixSelectorType` values and the selector field each one reads. */
export const AFFIX_SELECTOR_TYPE = { ANY: 0, CATEGORY: 1, SKILL_TAG: 4, AFFIX_TAG: 5 } as const;

/**
 * Highest item quality level of the regular (Magic, Rare, Legendary) recipes.
 * Recipes that only accept higher levels are the Unique variants, which v1
 * leaves out.
 */
export const MAX_REGULAR_QUALITY = 5;

/** Item-name prefix of every Horadric Cube material, prisms included. */
export const CUBE_MATERIAL_PREFIX = 'X2_HoradricCube_';
/** Item-name prefix of the Tuning Prisms. */
export const PRISM_ITEM_PREFIX = 'X2_HoradricCube_TuningStone_';

export type AffixFilter =
  | { kind: 'any' }
  | { kind: 'category'; category: number }
  | { kind: 'skillTag'; tag: string }
  | { kind: 'affixTag'; tag: string };

/** An affix selector as stored in the recipe, before interpretation. */
export interface RawSelector {
  type: number;
  category: number;
  skillTag: string | null;
  affixTag: string | null;
}

export interface RawRecipe {
  id: string;
  recipeType: number;
  /** Null when the recipe has no item modification (bundles, vendors). */
  action: number | null;
  scope: number | null;
  minQuality: number;
  maxQuality: number;
  /** Ingredient item names; an ingredient without an item is `''`. */
  ingredients: string[];
  host: RawSelector | null;
  target: RawSelector | null;
  /** `arBundledRecipes` names (bundles only). */
  bundled: string[];
}

function parseSelector(value: unknown, context: string): RawSelector | null {
  if (!isRecord(value)) return null;
  return {
    type: numberField(value, 'eAffixSelectorType', context),
    category: numberField(value, 'eAffixCategory', context),
    skillTag: refName(value['gbidAffixSkillTag'], `${context}.gbidAffixSkillTag`),
    affixTag: refName(value['gbidAffixTag'], `${context}.gbidAffixTag`),
  };
}

export function parseRecipe(id: string, json: unknown): RawRecipe {
  const ctx = `Recipe ${id}`;
  const d = asRecord(json, ctx);
  const ingredients = arrayField(d, 'arIngredients', ctx).map(
    (raw, i) => refName(asRecord(raw, `${ctx} arIngredients[${i}]`)['snoItem'], `${ctx} arIngredients[${i}]`) ?? '',
  );
  const mod = d['tItemModificationDescription'];
  let action: number | null = null;
  let scope: number | null = null;
  let host: RawSelector | null = null;
  let target: RawSelector | null = null;
  let minQuality = 0;
  let maxQuality = Number.POSITIVE_INFINITY;
  if (isRecord(mod)) {
    const mctx = `${ctx} tItemModificationDescription`;
    action = numberField(mod, 'eItemModificationAction', mctx);
    scope = numberField(mod, 'eAffixModificationScope', mctx);
    host = parseSelector(mod['tHostItemAffixSelector'], `${mctx}.tHostItemAffixSelector`);
    target = parseSelector(mod['tTargetItemAffixSelector'], `${mctx}.tTargetItemAffixSelector`);
    const hostDesc = mod['tHostItemDescription'];
    const req: JsonRecord | null = isRecord(hostDesc) && isRecord(hostDesc['tRequirements']) ? hostDesc['tRequirements'] : null;
    if (req && req['bDefineItemQualityLevelRequirement']) {
      minQuality = numberField(req, 'eMinItemQualityLevel', `${mctx} requirements`);
      maxQuality = numberField(req, 'eMaxItemQualityLevel', `${mctx} requirements`);
    }
  }
  return {
    id,
    recipeType: numberField(d, 'eRecipeType', ctx),
    action,
    scope,
    minQuality,
    maxQuality,
    ingredients,
    host,
    target,
    bundled: refNameList(d, 'arBundledRecipes', ctx),
  };
}

/** Interprets a selector: the selector type decides which one field is read. */
export function selectorToFilter(sel: RawSelector, context: string): AffixFilter {
  switch (sel.type) {
    case AFFIX_SELECTOR_TYPE.ANY:
      return { kind: 'any' };
    case AFFIX_SELECTOR_TYPE.CATEGORY:
      if (sel.category < 0) throw new DataFormatError(context, 'category selector without a category');
      return { kind: 'category', category: sel.category };
    case AFFIX_SELECTOR_TYPE.SKILL_TAG:
      if (sel.skillTag === null) throw new DataFormatError(context, 'skill-tag selector without a tag');
      return { kind: 'skillTag', tag: sel.skillTag };
    case AFFIX_SELECTOR_TYPE.AFFIX_TAG:
      if (sel.affixTag === null) throw new DataFormatError(context, 'affix-tag selector without a tag');
      return { kind: 'affixTag', tag: sel.affixTag };
    default:
      throw new DataFormatError(context, `unknown affix selector type ${sel.type}`);
  }
}

export function filtersEqual(a: AffixFilter, b: AffixFilter): boolean {
  switch (a.kind) {
    case 'any':
      return b.kind === 'any';
    case 'category':
      return b.kind === 'category' && a.category === b.category;
    case 'skillTag':
      return b.kind === 'skillTag' && a.tag === b.tag;
    case 'affixTag':
      return b.kind === 'affixTag' && a.tag === b.tag;
  }
}

export function describeFilter(f: AffixFilter): string {
  switch (f.kind) {
    case 'any':
      return 'any affix';
    case 'category':
      return `eCategory ${f.category}`;
    case 'skillTag':
      return `skill tag ${f.tag}`;
    case 'affixTag':
      return `affix tag ${f.tag}`;
  }
}

export function affixMatchesFilter(
  filter: AffixFilter,
  affix: Pick<RawAffix, 'eCategory' | 'skillTags' | 'affixTags'>,
): boolean {
  switch (filter.kind) {
    case 'any':
      return true;
    case 'category':
      return affix.eCategory === filter.category;
    case 'skillTag':
      return affix.skillTags.includes(filter.tag);
    case 'affixTag':
      return affix.affixTags.includes(filter.tag);
  }
}

export interface ClassifiedRecipe {
  id: string;
  operation: Operation;
  /** Prism item name, or null for the no-prism variant. */
  prismItem: string | null;
  /** Which affixes the prism (or its absence) selects. */
  filter: AffixFilter;
  minQuality: number;
  maxQuality: number;
}

export function isCubeMaterial(item: string): boolean {
  return item.startsWith(CUBE_MATERIAL_PREFIX);
}

export function isPrismItem(item: string): boolean {
  return item.startsWith(PRISM_ITEM_PREFIX);
}

/**
 * Classifies a Cube recipe as one of the four affix operations, or returns
 * null when it is out of scope: not an item modification, a whole-item scope
 * (talismans), Unique-only, an ingredient that is not a Cube material (the
 * gem recipes that target one resistance), a focused reroll whose
 * destination is narrower than its source, or another action.
 *
 * For Add Affix the prism filters the new affix (the target selector); for
 * Remove and both rerolls it filters the source row (the host selector).
 */
export function classifyRecipe(recipe: RawRecipe): ClassifiedRecipe | null {
  if (recipe.recipeType !== RECIPE_TYPE.ITEM_MODIFICATION || recipe.scope !== 0) return null;
  if (recipe.minQuality > MAX_REGULAR_QUALITY) return null;
  if (!recipe.ingredients.every(isCubeMaterial)) return null;
  const { host, target } = recipe;
  if (host === null || target === null) return null;
  const ctx = `Recipe ${recipe.id}`;

  let operation: Operation;
  let filter: AffixFilter;
  const hostFilter = (): AffixFilter => selectorToFilter(host, `${ctx} host selector`);
  const targetFilter = (): AffixFilter => selectorToFilter(target, `${ctx} target selector`);
  switch (recipe.action) {
    case MODIFICATION_ACTION.ADD_AFFIX:
      operation = 'addAffix';
      filter = targetFilter();
      break;
    case MODIFICATION_ACTION.REMOVE_AFFIX:
      operation = 'removeAffix';
      filter = hostFilter();
      break;
    case MODIFICATION_ACTION.CHANGE_AFFIX: {
      const from = hostFilter();
      const to = targetFilter();
      if (to.kind === 'any') operation = 'chaoticReroll';
      else if (filtersEqual(from, to)) operation = 'focusedReroll';
      else return null;
      filter = from;
      break;
    }
    default:
      return null;
  }

  const prisms = recipe.ingredients.filter(isPrismItem);
  if (prisms.length > 1) throw new DataFormatError(ctx, `more than one prism: ${prisms.join(', ')}`);
  const prismItem = prisms[0] ?? null;
  if ((prismItem === null) !== (filter.kind === 'any')) {
    throw new DataFormatError(
      ctx,
      prismItem === null ? `narrows to ${describeFilter(filter)} without a prism` : `prism ${prismItem} selects any affix`,
    );
  }
  return { id: recipe.id, operation, prismItem, filter, minQuality: recipe.minQuality, maxQuality: recipe.maxQuality };
}

export interface Prism {
  /** Item name of the prism, e.g. `X2_HoradricCube_TuningStone_1`. */
  id: string;
  /** English name as the client shows it. */
  name: string;
  filter: AffixFilter;
}

/**
 * One prism per prism item used by the classified recipes, with the filter
 * those recipes apply. Every recipe using a prism must apply the same filter.
 */
export function derivePrisms(
  recipes: readonly ClassifiedRecipe[],
  prismNames: ReadonlyMap<string, string>,
): Prism[] {
  const byItem = new Map<string, { filter: AffixFilter; from: string }>();
  for (const r of recipes) {
    if (r.prismItem === null) continue;
    const seen = byItem.get(r.prismItem);
    if (seen === undefined) {
      byItem.set(r.prismItem, { filter: r.filter, from: r.id });
    } else if (!filtersEqual(seen.filter, r.filter)) {
      throw new DataFormatError(
        `Prism ${r.prismItem}`,
        `${seen.from} selects ${describeFilter(seen.filter)} but ${r.id} selects ${describeFilter(r.filter)}`,
      );
    }
  }
  return [...byItem.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, { filter }]) => {
      const name = prismNames.get(id);
      if (name === undefined || name === '') throw new DataFormatError(`Prism ${id}`, 'no English name');
      return { id, name, filter };
    });
}

/**
 * Every operation must exist with every prism exactly once, and once without
 * a prism exactly when the prism is optional for it.
 */
export function checkOperationCoverage(recipes: readonly ClassifiedRecipe[], prisms: readonly Prism[]): void {
  for (const op of OPERATIONS) {
    const ofOp = recipes.filter((r) => r.operation === op);
    const keys = [...prisms.map((p) => p.id), ...(PRISM_OPTIONAL[op] ? [null] : [])];
    for (const key of keys) {
      const count = ofOp.filter((r) => r.prismItem === key).length;
      if (count !== 1) {
        throw new DataFormatError(`Operation ${op}`, `${count} recipes with ${key ?? 'no prism'}, expected 1`);
      }
    }
    if (ofOp.length !== keys.length) {
      throw new DataFormatError(`Operation ${op}`, `${ofOp.length} recipes, expected ${keys.length}`);
    }
  }
}

/** The ticket's prism table, keyed by English prism name. */
export const EXPECTED_PRISM_FILTERS: ReadonlyMap<string, AffixFilter> = new Map<string, AffixFilter>([
  ['Aggressive Tuning Prism', { kind: 'category', category: 0 }],
  ["Protector's Tuning Prism", { kind: 'category', category: 1 }],
  ['Resourceful Tuning Prism', { kind: 'category', category: 3 }],
  ['Pragmatic Tuning Prism', { kind: 'skillTag', tag: 'HoradricCube_Utility_Mobility' }],
  ["Adept's Tuning Prism", { kind: 'skillTag', tag: 'HoradricCube_CoreStat_SkillRank' }],
  ['Chromatic Tuning Prism', { kind: 'affixTag', tag: 'Cube_Resistances' }],
]);

/** Fails unless the derived prisms are exactly the expected table. */
export function assertPrismTable(
  prisms: readonly Prism[],
  expected: ReadonlyMap<string, AffixFilter> = EXPECTED_PRISM_FILTERS,
): void {
  const problems: string[] = [];
  const names = new Set(prisms.map((p) => p.name));
  for (const [name, filter] of expected) {
    const prism = prisms.find((p) => p.name === name);
    if (prism === undefined) problems.push(`missing ${name}`);
    else if (!filtersEqual(prism.filter, filter)) {
      problems.push(`${name} selects ${describeFilter(prism.filter)}, expected ${describeFilter(filter)}`);
    }
  }
  for (const name of names) if (!expected.has(name)) problems.push(`unexpected prism ${name}`);
  if (names.size !== prisms.length) problems.push('duplicate prism names');
  if (problems.length > 0) throw new DataFormatError('Prism table', problems.join('; '));
}

/** Prism ids whose filter matches the affix, in prism order. */
export function prismsForAffix(
  affix: Pick<RawAffix, 'eCategory' | 'skillTags' | 'affixTags'>,
  prisms: readonly Prism[],
): string[] {
  return prisms.filter((p) => affixMatchesFilter(p.filter, affix)).map((p) => p.id);
}

/**
 * The English operation names come from the bundle recipes the client lists
 * ("Add Affix", "Focused Reroll", ...). A bundle names an operation when all
 * of its classified members belong to that operation; each operation must be
 * named by exactly one bundle.
 */
export function operationNames(
  allRecipes: readonly RawRecipe[],
  classified: readonly ClassifiedRecipe[],
  recipeNames: ReadonlyMap<string, string>,
): Record<Operation, string> {
  const opById = new Map(classified.map((r) => [r.id, r.operation]));
  const found = new Map<Operation, string[]>();
  for (const bundle of allRecipes) {
    if (bundle.recipeType !== RECIPE_TYPE.BUNDLE) continue;
    const ops = new Set(bundle.bundled.map((id) => opById.get(id)).filter((o) => o !== undefined));
    const [op] = ops;
    if (ops.size !== 1 || op === undefined) continue;
    found.set(op, [...(found.get(op) ?? []), bundle.id]);
  }
  const names: Partial<Record<Operation, string>> = {};
  for (const op of OPERATIONS) {
    const bundles = found.get(op) ?? [];
    if (bundles.length !== 1 || bundles[0] === undefined) {
      throw new DataFormatError(`Operation ${op}`, `named by ${bundles.length} bundles (${bundles.join(', ')}), expected 1`);
    }
    const name = recipeNames.get(bundles[0]);
    if (name === undefined || name === '') throw new DataFormatError(`Recipe ${bundles[0]}`, 'no English name');
    names[op] = name;
  }
  return names as Record<Operation, string>;
}

export function recipeDir(d4dataRoot: string): string {
  return path.join(d4dataRoot, 'json', 'base', 'meta', 'Recipe');
}

export function stringListDir(d4dataRoot: string): string {
  return path.join(d4dataRoot, 'json', 'enUS_Text', 'meta', 'StringList');
}

export function loadCubeRecipes(d4dataRoot: string): RawRecipe[] {
  return listDataFiles(recipeDir(d4dataRoot), '.rcp.json')
    .filter(([id]) => id.includes('HoradricCube'))
    .map(([id, file]) => parseRecipe(id, readJsonFile(file)));
}

/**
 * The `Name` entry of `<StringList>/<stringListId>.stl.json` with client
 * markup removed, or undefined when the file or entry does not exist.
 */
export function loadName(d4dataRoot: string, stringListId: string): string | undefined {
  const file = path.join(stringListDir(d4dataRoot), `${stringListId}.stl.json`);
  let json: unknown;
  try {
    json = readJsonFile(file);
  } catch {
    return undefined;
  }
  const text = parseStringList(json, `StringList ${stringListId}`).get('Name');
  return text === undefined ? undefined : stripMarkup(text);
}

export interface CubeData {
  prisms: Prism[];
  operationNames: Record<Operation, string>;
  recipes: ClassifiedRecipe[];
}

/** Reads the Cube recipes and derives prisms, operations and names, checking them all. */
export function extractCube(d4dataRoot: string, expected: ReadonlyMap<string, AffixFilter> = EXPECTED_PRISM_FILTERS): CubeData {
  const all = loadCubeRecipes(d4dataRoot);
  const classified = all.map(classifyRecipe).filter((r): r is ClassifiedRecipe => r !== null);

  const prismNames = new Map<string, string>();
  for (const item of new Set(classified.map((r) => r.prismItem).filter((p) => p !== null))) {
    const name = loadName(d4dataRoot, `Item_${item}`);
    if (name !== undefined) prismNames.set(item, name);
  }
  const prisms = derivePrisms(classified, prismNames);
  assertPrismTable(prisms, expected);
  checkOperationCoverage(classified, prisms);

  // Only bundles name what the client shows; the individual recipes' own
  // labels are internal and inconsistent (the Chromatic focused reroll is
  // labelled "Affix: Offensive to Offensive").
  const recipeNames = new Map<string, string>();
  for (const r of all) {
    if (r.recipeType !== RECIPE_TYPE.BUNDLE) continue;
    const name = loadName(d4dataRoot, `Recipe_${r.id}`);
    if (name !== undefined) recipeNames.set(r.id, name);
  }
  return { prisms, operationNames: operationNames(all, classified, recipeNames), recipes: classified };
}
