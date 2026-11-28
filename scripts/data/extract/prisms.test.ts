import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  affixMatchesFilter,
  assertPrismTable,
  checkOperationCoverage,
  classifyRecipe,
  derivePrisms,
  describeFilter,
  EXPECTED_PRISM_FILTERS,
  extractCube,
  loadCubeRecipes,
  loadName,
  operationNames,
  parseRecipe,
  prismsForAffix,
  recipeDir,
  selectorToFilter,
  type AffixFilter,
  type ClassifiedRecipe,
  type Prism,
  type RawRecipe,
  type RawSelector,
} from './prisms.ts';
import { readJsonFile } from './json.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/mini', import.meta.url));

const AGG = 'X2_HoradricCube_TuningStone_1';
const PRAG = 'X2_HoradricCube_TuningStone_4';
const CHROM = 'X2_HoradricCube_TuningStone_5';
const MAT_A = 'X2_HoradricCube_CraftingMaterial_A';
const MAT_C = 'X2_HoradricCube_CraftingMaterial_C';

const F_AGG: AffixFilter = { kind: 'category', category: 0 };
const F_PRAG: AffixFilter = { kind: 'skillTag', tag: 'HoradricCube_Utility_Mobility' };
const F_CHROM: AffixFilter = { kind: 'affixTag', tag: 'Cube_Resistances' };

const FIXTURE_TABLE = new Map<string, AffixFilter>([
  ['Aggressive Tuning Prism', F_AGG],
  ['Pragmatic Tuning Prism', F_PRAG],
  ['Chromatic Tuning Prism', F_CHROM],
]);

const sel = (type: number, o: Partial<RawSelector> = {}): RawSelector => ({
  type,
  category: -1,
  skillTag: null,
  affixTag: null,
  ...o,
});
const ANY = sel(0);
const S_AGG = sel(1, { category: 0 });
const S_PRAG = sel(4, { category: 2, skillTag: 'HoradricCube_Utility_Mobility' });
const S_CHROM = sel(5, { category: 0, affixTag: 'Cube_Resistances' });

const recipe = (o: Partial<RawRecipe>): RawRecipe => ({
  id: 'R',
  recipeType: 18,
  action: 1,
  scope: 0,
  minQuality: 1,
  maxQuality: 5,
  ingredients: [MAT_C, MAT_A],
  host: ANY,
  target: ANY,
  bundled: [],
  ...o,
});

describe('selectorToFilter', () => {
  it('reads only the field the selector type names', () => {
    expect(selectorToFilter(ANY, 'x')).toEqual({ kind: 'any' });
    expect(selectorToFilter(sel(0, { category: 0 }), 'x')).toEqual({ kind: 'any' });
    expect(selectorToFilter(S_AGG, 'x')).toEqual(F_AGG);
    // The Utility host selector carries category 2, which a skill-tag selector ignores.
    expect(selectorToFilter(S_PRAG, 'x')).toEqual(F_PRAG);
    expect(selectorToFilter(S_CHROM, 'x')).toEqual(F_CHROM);
  });

  it('fails on unknown types and on selectors missing their field', () => {
    expect(() => selectorToFilter(sel(9), 'ctx')).toThrow(/ctx: unknown affix selector type 9/);
    expect(() => selectorToFilter(sel(1), 'ctx')).toThrow(/without a category/);
    expect(() => selectorToFilter(sel(4), 'ctx')).toThrow(/without a tag/);
    expect(() => selectorToFilter(sel(5), 'ctx')).toThrow(/without a tag/);
  });
});

describe('classifyRecipe', () => {
  it('Add Affix: the prism filters the new affix (target selector)', () => {
    expect(
      classifyRecipe(recipe({ action: 0, minQuality: 0, ingredients: [MAT_A, AGG], host: ANY, target: S_AGG })),
    ).toMatchObject({ operation: 'addAffix', prismItem: AGG, filter: F_AGG, minQuality: 0, maxQuality: 5 });
    expect(classifyRecipe(recipe({ action: 0 }))).toMatchObject({ operation: 'addAffix', prismItem: null });
  });

  it('Remove Affix: the prism filters the source row (host selector)', () => {
    expect(classifyRecipe(recipe({ action: 7, maxQuality: 4, ingredients: [MAT_C, PRAG], host: S_PRAG }))).toMatchObject(
      { operation: 'removeAffix', prismItem: PRAG, filter: F_PRAG, maxQuality: 4 },
    );
    expect(classifyRecipe(recipe({ action: 7 }))).toMatchObject({ operation: 'removeAffix', prismItem: null });
  });

  it('a reroll to the same filter is Focused, a reroll to any affix is Chaotic', () => {
    expect(
      classifyRecipe(recipe({ ingredients: [MAT_C, CHROM], host: S_CHROM, target: sel(5, { affixTag: 'Cube_Resistances' }) })),
    ).toMatchObject({ operation: 'focusedReroll', prismItem: CHROM, filter: F_CHROM });
    expect(classifyRecipe(recipe({ ingredients: [MAT_C, CHROM], host: S_CHROM, target: ANY }))).toMatchObject({
      operation: 'chaoticReroll',
      prismItem: CHROM,
      filter: F_CHROM,
    });
    expect(classifyRecipe(recipe({}))).toMatchObject({ operation: 'chaoticReroll', prismItem: null, filter: { kind: 'any' } });
  });

  it('leaves out-of-scope recipes unclassified', () => {
    const focused = { ingredients: [MAT_C, AGG], host: S_AGG, target: S_AGG };
    expect(classifyRecipe(recipe(focused))).not.toBeNull();
    // A reroll whose destination is narrower than its source (one resistance).
    expect(
      classifyRecipe(recipe({ ...focused, host: S_CHROM, target: sel(4, { skillTag: 'Affix_Resistance_Fire' }) })),
    ).toBeNull();
    // Unique-only variant.
    expect(classifyRecipe(recipe({ ...focused, minQuality: 6, maxQuality: 6 }))).toBeNull();
    // An ingredient that is not a Cube material (a gem).
    expect(classifyRecipe(recipe({ ...focused, ingredients: [MAT_C, AGG, 'Gem_Ruby_06'] }))).toBeNull();
    expect(classifyRecipe(recipe({ ...focused, ingredients: [MAT_C, ''] }))).toBeNull();
    // Whole-item scope (talismans), bundles, other actions, no selectors.
    expect(classifyRecipe(recipe({ ...focused, scope: 1 }))).toBeNull();
    expect(classifyRecipe(recipe({ ...focused, recipeType: 21 }))).toBeNull();
    expect(classifyRecipe(recipe({ ...focused, action: 6 }))).toBeNull();
    expect(classifyRecipe(recipe({ ...focused, action: null }))).toBeNull();
    expect(classifyRecipe(recipe({ ...focused, host: null }))).toBeNull();
  });

  it('fails when a prism and its filter disagree', () => {
    expect(() => classifyRecipe(recipe({ ingredients: [MAT_C, AGG, PRAG], host: S_AGG }))).toThrow(/more than one prism/);
    expect(() => classifyRecipe(recipe({ ingredients: [MAT_C, AGG], host: ANY }))).toThrow(/selects any affix/);
    expect(() => classifyRecipe(recipe({ host: S_AGG }))).toThrow(/narrows to eCategory 0 without a prism/);
  });
});

describe('affix matching and prism overlap', () => {
  const prisms: Prism[] = [
    { id: AGG, name: 'Aggressive Tuning Prism', filter: F_AGG },
    { id: PRAG, name: 'Pragmatic Tuning Prism', filter: F_PRAG },
    { id: CHROM, name: 'Chromatic Tuning Prism', filter: F_CHROM },
  ];

  it('matches category, skill tag and affix tag filters', () => {
    const affix = { eCategory: 1, skillTags: ['HoradricCube_Utility_Mobility'], affixTags: ['Cube_Resistances'] };
    expect(affixMatchesFilter({ kind: 'any' }, affix)).toBe(true);
    expect(affixMatchesFilter(F_AGG, affix)).toBe(false);
    expect(affixMatchesFilter({ kind: 'category', category: 1 }, affix)).toBe(true);
    expect(affixMatchesFilter(F_PRAG, affix)).toBe(true);
    expect(affixMatchesFilter(F_CHROM, affix)).toBe(true);
    expect(affixMatchesFilter(F_PRAG, { ...affix, skillTags: [] })).toBe(false);
  });

  it('one affix can match two prisms', () => {
    // Thorns: Aggressive (category 0) and Pragmatic (skill tag).
    expect(prismsForAffix({ eCategory: 0, skillTags: ['HoradricCube_Utility_Mobility'], affixTags: [] }, prisms)).toEqual([
      AGG,
      PRAG,
    ]);
    expect(prismsForAffix({ eCategory: 0, skillTags: [], affixTags: [] }, prisms)).toEqual([AGG]);
    expect(prismsForAffix({ eCategory: 3, skillTags: [], affixTags: [] }, prisms)).toEqual([]);
  });

  it('describes every filter kind', () => {
    expect([{ kind: 'any' } as const, F_AGG, F_PRAG, F_CHROM].map(describeFilter)).toEqual([
      'any affix',
      'eCategory 0',
      'skill tag HoradricCube_Utility_Mobility',
      'affix tag Cube_Resistances',
    ]);
  });
});

const classified = (operation: ClassifiedRecipe['operation'], prismItem: string | null, filter: AffixFilter, id = `${operation}_${prismItem}`): ClassifiedRecipe => ({
  id,
  operation,
  prismItem,
  filter,
  minQuality: 1,
  maxQuality: 5,
});

describe('derivePrisms', () => {
  const names = new Map([
    [AGG, 'Aggressive Tuning Prism'],
    [PRAG, 'Pragmatic Tuning Prism'],
  ]);

  it('collects one prism per prism item with the shared filter', () => {
    const prisms = derivePrisms(
      [
        classified('removeAffix', PRAG, F_PRAG),
        classified('addAffix', AGG, F_AGG),
        classified('focusedReroll', AGG, F_AGG),
        classified('addAffix', null, { kind: 'any' }),
      ],
      names,
    );
    expect(prisms).toEqual([
      { id: AGG, name: 'Aggressive Tuning Prism', filter: F_AGG },
      { id: PRAG, name: 'Pragmatic Tuning Prism', filter: F_PRAG },
    ]);
  });

  it('fails when two recipes give one prism different filters', () => {
    expect(() =>
      derivePrisms([classified('addAffix', AGG, F_AGG), classified('removeAffix', AGG, F_PRAG)], names),
    ).toThrow(/Prism X2_HoradricCube_TuningStone_1: addAffix_.* selects eCategory 0 but removeAffix_.* selects skill tag/);
  });

  it('fails when a prism has no English name', () => {
    expect(() => derivePrisms([classified('addAffix', CHROM, F_CHROM)], names)).toThrow(/no English name/);
  });
});

describe('assertPrismTable', () => {
  const prisms: Prism[] = [
    { id: AGG, name: 'Aggressive Tuning Prism', filter: F_AGG },
    { id: PRAG, name: 'Pragmatic Tuning Prism', filter: F_PRAG },
    { id: CHROM, name: 'Chromatic Tuning Prism', filter: F_CHROM },
  ];

  it('passes for exactly the expected table', () => {
    expect(() => assertPrismTable(prisms, FIXTURE_TABLE)).not.toThrow();
  });

  it('fails on a missing, extra, mismatched or duplicated prism', () => {
    expect(() => assertPrismTable(prisms.slice(1), FIXTURE_TABLE)).toThrow(/missing Aggressive Tuning Prism/);
    expect(() => assertPrismTable([...prisms, { id: 'X', name: 'Kullean Tuning Prism', filter: F_AGG }], FIXTURE_TABLE)).toThrow(
      /unexpected prism Kullean Tuning Prism/,
    );
    expect(() =>
      assertPrismTable([{ ...prisms[0]!, filter: { kind: 'category', category: 2 } }, ...prisms.slice(1)], FIXTURE_TABLE),
    ).toThrow(/Aggressive Tuning Prism selects eCategory 2, expected eCategory 0/);
    expect(() => assertPrismTable([...prisms, { ...prisms[0]!, id: 'Y' }], FIXTURE_TABLE)).toThrow(/duplicate prism names/);
  });

  it('the default table is the ticket table', () => {
    expect([...EXPECTED_PRISM_FILTERS]).toEqual([
      ['Aggressive Tuning Prism', { kind: 'category', category: 0 }],
      ["Protector's Tuning Prism", { kind: 'category', category: 1 }],
      ['Resourceful Tuning Prism', { kind: 'category', category: 3 }],
      ['Pragmatic Tuning Prism', { kind: 'skillTag', tag: 'HoradricCube_Utility_Mobility' }],
      ["Adept's Tuning Prism", { kind: 'skillTag', tag: 'HoradricCube_CoreStat_SkillRank' }],
      ['Chromatic Tuning Prism', { kind: 'affixTag', tag: 'Cube_Resistances' }],
    ]);
  });
});

describe('checkOperationCoverage', () => {
  const prisms: Prism[] = [{ id: AGG, name: 'Aggressive Tuning Prism', filter: F_AGG }];
  const complete = [
    classified('addAffix', null, { kind: 'any' }),
    classified('addAffix', AGG, F_AGG),
    classified('removeAffix', null, { kind: 'any' }),
    classified('removeAffix', AGG, F_AGG),
    classified('focusedReroll', AGG, F_AGG),
    classified('chaoticReroll', null, { kind: 'any' }),
    classified('chaoticReroll', AGG, F_AGG),
  ];

  it('passes when every operation has every prism once, and no-prism exactly where optional', () => {
    expect(() => checkOperationCoverage(complete, prisms)).not.toThrow();
  });

  it('fails on a missing, duplicated or unexpected recipe', () => {
    expect(() => checkOperationCoverage(complete.slice(1), prisms)).toThrow(/addAffix: 0 recipes with no prism/);
    expect(() => checkOperationCoverage([...complete, classified('removeAffix', AGG, F_AGG, 'dup')], prisms)).toThrow(
      /removeAffix: 2 recipes with X2_HoradricCube_TuningStone_1/,
    );
    expect(() =>
      checkOperationCoverage([...complete, classified('focusedReroll', null, { kind: 'any' })], prisms),
    ).toThrow(/focusedReroll: 2 recipes, expected 1/);
  });
});

describe('operationNames', () => {
  const members = [
    classified('addAffix', null, { kind: 'any' }, 'add0'),
    classified('removeAffix', null, { kind: 'any' }, 'rem0'),
    classified('focusedReroll', AGG, F_AGG, 'foc1'),
    classified('chaoticReroll', null, { kind: 'any' }, 'cha0'),
  ];
  const bundle = (id: string, bundled: string[]): RawRecipe => recipe({ id, recipeType: 21, bundled });
  const names = new Map([
    ['B_add', 'Add Affix'],
    ['B_rem', 'Remove Affix'],
    ['B_foc', 'Focused Reroll'],
    ['B_cha', 'Chaotic Reroll'],
    ['B_mixed', 'Everything'],
  ]);
  const bundles = [
    bundle('B_add', ['add0']),
    bundle('B_rem', ['rem0']),
    // Unclassified members (gem recipes) do not stop a bundle naming its operation.
    bundle('B_foc', ['foc1', 'gem']),
    bundle('B_cha', ['cha0']),
    bundle('B_mixed', ['add0', 'rem0']),
    bundle('B_empty', ['talisman']),
    recipe({ id: 'not_a_bundle', bundled: ['add0'] }),
  ];

  it('names each operation after the one bundle that holds only its recipes', () => {
    expect(operationNames(bundles, members, names)).toEqual({
      addAffix: 'Add Affix',
      removeAffix: 'Remove Affix',
      focusedReroll: 'Focused Reroll',
      chaoticReroll: 'Chaotic Reroll',
    });
  });

  it('fails when an operation has no bundle, two bundles or an unnamed bundle', () => {
    expect(() => operationNames(bundles.slice(1), members, names)).toThrow(/addAffix: named by 0 bundles/);
    expect(() => operationNames([...bundles, bundle('B_add2', ['add0'])], members, names)).toThrow(
      /addAffix: named by 2 bundles \(B_add, B_add2\)/,
    );
    const unnamed = new Map(names);
    unnamed.delete('B_cha');
    expect(() => operationNames(bundles, members, unnamed)).toThrow(/Recipe B_cha: no English name/);
  });
});

describe('fixture d4data', () => {
  it('parses a recipe file, including its quality range and ingredients', () => {
    const id = 'X2_Recipe_HoradricCube_RemoveAffix_Utility';
    expect(parseRecipe(id, readJsonFile(path.join(recipeDir(FIXTURE), `${id}.rcp.json`)))).toEqual({
      id,
      recipeType: 18,
      action: 7,
      scope: 0,
      minQuality: 0,
      maxQuality: 4,
      ingredients: [MAT_C, MAT_A, PRAG],
      host: S_PRAG,
      target: ANY,
      bundled: [],
    });
  });

  it('a recipe without a modification or quality requirement parses with open bounds', () => {
    expect(parseRecipe('B', { eRecipeType: 21, arBundledRecipes: [{ name: 'A' }, null] })).toMatchObject({
      action: null,
      host: null,
      minQuality: 0,
      maxQuality: Number.POSITIVE_INFINITY,
      bundled: ['A'],
    });
  });

  it('loads every Horadric Cube recipe file', () => {
    expect(loadCubeRecipes(FIXTURE)).toHaveLength(23);
  });

  it('reads English names with client markup stripped', () => {
    expect(loadName(FIXTURE, `Item_${AGG}`)).toBe('Aggressive Tuning Prism');
    expect(loadName(FIXTURE, 'Item_Missing')).toBeUndefined();
  });

  it('extracts prisms, operation names and the classified recipes', () => {
    const cube = extractCube(FIXTURE, FIXTURE_TABLE);
    expect(cube.prisms).toEqual([
      { id: AGG, name: 'Aggressive Tuning Prism', filter: F_AGG },
      { id: PRAG, name: 'Pragmatic Tuning Prism', filter: F_PRAG },
      { id: CHROM, name: 'Chromatic Tuning Prism', filter: F_CHROM },
    ]);
    expect(cube.operationNames).toEqual({
      addAffix: 'Add Affix',
      removeAffix: 'Remove Affix',
      focusedReroll: 'Focused Reroll',
      chaoticReroll: 'Chaotic Reroll',
    });
    const summary = cube.recipes.map((r) => `${r.operation}:${r.prismItem ?? '-'}`).sort();
    expect(summary).toEqual(
      [
        'addAffix:-',
        `addAffix:${AGG}`,
        `addAffix:${PRAG}`,
        `addAffix:${CHROM}`,
        'removeAffix:-',
        `removeAffix:${AGG}`,
        `removeAffix:${PRAG}`,
        `removeAffix:${CHROM}`,
        `focusedReroll:${AGG}`,
        `focusedReroll:${PRAG}`,
        `focusedReroll:${CHROM}`,
        'chaoticReroll:-',
        `chaoticReroll:${AGG}`,
        `chaoticReroll:${PRAG}`,
        `chaoticReroll:${CHROM}`,
      ].sort(),
    );
  });

  it('fails against the ticket table, which names six prisms', () => {
    expect(() => extractCube(FIXTURE)).toThrow(/missing Protector's Tuning Prism/);
  });
});
