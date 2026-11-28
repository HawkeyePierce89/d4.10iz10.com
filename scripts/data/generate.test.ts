import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { SCHEMA_VERSION } from '../../src/data/schema.ts';
import type { AffixVariant } from './extract/index.ts';
import type { AffixFilter } from './extract/prisms.ts';
import { extractAll } from './extract/index.ts';
import { assembleGameData, buildGameData, formatGameData, generate, groupByDisplayName, OUTPUT_FILE } from './generate.ts';
import { validateGameData, ValidationError, type ValidationExpectations } from './validate.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/mini', import.meta.url));
const SOURCE = { repo: 'https://example.invalid/d4data.git', commit: 'abc', build: '9.9.9' };
const AGG = 'X2_HoradricCube_TuningStone_1';
const PRAG = 'X2_HoradricCube_TuningStone_4';
const CHROM = 'X2_HoradricCube_TuningStone_5';
const EXTRACT = {
  itemTypeIds: ['Helm', 'Boots', 'Amulet', 'Axe', 'Axe2H'],
  expectedPrisms: new Map<string, AffixFilter>([
    ['Aggressive Tuning Prism', { kind: 'category', category: 0 }],
    ['Pragmatic Tuning Prism', { kind: 'skillTag', tag: 'HoradricCube_Utility_Mobility' }],
    ['Chromatic Tuning Prism', { kind: 'affixTag', tag: 'Cube_Resistances' }],
  ]),
};
const FIXTURE_EXPECT: ValidationExpectations = {
  activeAffixCount: 6,
  requiredNames: ['Fire Resistance', 'Thorns', 'Weapon Damage'],
  variantCounts: { 'Weapon Damage': 2 },
};

describe('groupByDisplayName', () => {
  const variant = (id: string): AffixVariant => ({
    id,
    weight: 1,
    family: null,
    category: 0,
    prisms: ['P'],
    itemTypes: ['T'],
    attributes: [{ eAttribute: 1, nParam: -1 }],
  });

  it('makes one entry per name, sorted, with sorted variants and without attributes; unnamed variants are left out', () => {
    const names = new Map([
      ['b2', { name: 'Beta', nameSource: 'label' as const, label: 'x' }],
      ['b1', { name: 'Beta', nameSource: 'label' as const, label: 'x' }],
      ['a', { name: 'Alpha', nameSource: 'inferred' as const, label: 'y' }],
    ]);
    const entries = groupByDisplayName([variant('b2'), variant('a'), variant('b1'), variant('nameless')], names);
    expect(entries.map((e) => [e.name, e.variants.map((v) => v.id)])).toEqual([
      ['Alpha', ['a']],
      ['Beta', ['b1', 'b2']],
    ]);
    expect(entries[0]?.variants[0]).toEqual({
      id: 'a',
      itemTypes: ['T'],
      weight: 1,
      prisms: ['P'],
      family: null,
      category: 0,
      nameSource: 'inferred',
    });
  });
});

describe('buildGameData on the fixture d4data', () => {
  const input = buildGameData(FIXTURE, SOURCE, EXTRACT);
  const { data } = input;

  it('resolves names for every active affix, including the ones no item type takes', () => {
    expect(input.activeNames.map((o) => [o.id, o.resolved?.name])).toEqual([
      ['MovementSpeed', 'Movement Speed'],
      ['Resistance_Fire', 'Fire Resistance'],
      ['ResourceGen', 'Resource Generation'],
      ['Thorns', 'Thorns'],
      ['Weapon_Damage_Axe', 'Weapon Damage'],
      ['Weapon_Damage_Dagger', 'Weapon Damage'],
    ]);
  });

  it('writes the source block, prisms with their recipes, operations, recipes and item types', () => {
    expect(data.schemaVersion).toBe(SCHEMA_VERSION);
    expect(data.d4data).toEqual(SOURCE);
    expect(data.prisms.map((p) => [p.id, p.name])).toEqual([
      [AGG, 'Aggressive Tuning Prism'],
      [PRAG, 'Pragmatic Tuning Prism'],
      [CHROM, 'Chromatic Tuning Prism'],
    ]);
    const agg = data.prisms[0]!;
    expect(agg.sourceRecipes.length).toBe(4);
    expect(agg.sourceRecipes).toEqual([...agg.sourceRecipes].sort());
    expect(data.operations).toEqual([
      { id: 'addAffix', name: 'Add Affix', prismOptional: true },
      { id: 'removeAffix', name: 'Remove Affix', prismOptional: true },
      { id: 'focusedReroll', name: 'Focused Reroll', prismOptional: false },
      { id: 'chaoticReroll', name: 'Chaotic Reroll', prismOptional: true },
    ]);
    expect(data.recipes.every((r) => r.prism === null || data.prisms.some((p) => p.id === r.prism))).toBe(true);
    expect(data.itemTypes).toEqual([
      { id: 'Helm', name: 'Helm' },
      { id: 'Boots', name: 'Boots' },
      { id: 'Amulet', name: 'Amulet' },
      { id: 'Axe', name: 'Axe' },
      { id: 'Axe2H', name: 'Two-Handed Axe' },
    ]);
  });

  it('groups the variants that roll on an item type by display name', () => {
    expect(data.affixes.map((a) => [a.name, a.variants.map((v) => v.id)])).toEqual([
      ['Fire Resistance', ['Resistance_Fire']],
      ['Movement Speed', ['MovementSpeed']],
      ['Resource Generation', ['ResourceGen']],
      ['Thorns', ['Thorns']],
      ['Weapon Damage', ['Weapon_Damage_Axe']],
    ]);
  });

  it('is rejected by the validator: no fixture prism selects Resource Generation', () => {
    expect(validateGameData(input, FIXTURE_EXPECT)).toEqual(['affix ResourceGen (Resource Generation) has no prism']);
  });

  it('fails on an item type without an English name', () => {
    const x = extractAll(FIXTURE, EXTRACT);
    expect(() => assembleGameData(SOURCE, x, input.activeNames, (id) => (id === 'Boots' ? undefined : id))).toThrow(
      /ItemType Boots: no English name/,
    );
  });
});

describe('generate', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'd4-generate-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('writes nothing when validation fails', () => {
    const out = path.join(dir, 'fail', 'data.json');
    expect(() => generate(FIXTURE, SOURCE, out, { extract: EXTRACT, expected: FIXTURE_EXPECT })).toThrow(ValidationError);
    expect(() => readFileSync(out)).toThrow();
  });

  it('writes the formatted JSON when validation passes', () => {
    const out = path.join(dir, 'ok', 'data.json');
    // Without Amulet, Resource Generation (the affix no prism selects) rolls nowhere and the data is valid.
    const data = generate(FIXTURE, SOURCE, out, {
      extract: { ...EXTRACT, itemTypeIds: ['Helm', 'Boots', 'Axe', 'Axe2H'] },
      expected: FIXTURE_EXPECT,
    });
    expect(readFileSync(out, 'utf8')).toBe(formatGameData(data));
    expect(formatGameData(data).endsWith('}\n')).toBe(true);
  });

  it('targets the committed data file', () => {
    expect(path.relative(fileURLToPath(new URL('../..', import.meta.url)), OUTPUT_FILE)).toBe(
      path.join('src', 'data', 'generated', 'barbarian.json'),
    );
  });
});
