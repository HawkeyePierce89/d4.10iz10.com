import { describe, expect, it } from 'vitest';
import type { GameData } from '../../src/data/schema.ts';
import type { NameOutcome } from './extract/names.ts';
import { assertValid, TICKET_EXPECTATIONS, validateGameData, ValidationError, type ValidationExpectations, type ValidationInput } from './validate.ts';

const EXPECT: ValidationExpectations = {
  activeAffixCount: 3,
  requiredNames: ['Life On Hit', 'Armor'],
  variantCounts: { 'Life On Hit': 2 },
};

const named = (id: string, name: string): NameOutcome => ({ id, resolved: { name, nameSource: 'label', label: id } });

function valid(): ValidationInput {
  const data: GameData = {
    schemaVersion: 1,
    d4data: { repo: 'r', commit: 'c', build: 'b' },
    prisms: [{ id: 'P', name: 'Prism', sourceRecipes: ['R'] }],
    operations: [{ id: 'addAffix', name: 'Add Affix' }],
    recipes: [{ id: 'R', operation: 'addAffix', prism: 'P', minQuality: 0, maxQuality: 5 }],
    itemTypes: [{ id: 'Helm', name: 'Helm' }],
    affixes: [
      { name: 'Armor', variants: [{ id: 'armor', itemTypes: ['Helm'], weight: 1, prisms: ['P'], family: null, category: 1, nameSource: 'label' }] },
      {
        name: 'Life On Hit',
        variants: [
          { id: 'loh', itemTypes: ['Helm'], weight: 1, prisms: ['P'], family: 'F', category: 1, nameSource: 'label' },
          { id: 'loh2', itemTypes: ['Helm'], weight: 1, prisms: ['P'], family: 'F', category: 1, nameSource: 'label' },
        ],
      },
    ],
  };
  return { activeNames: [named('armor', 'Armor'), named('loh', 'Life On Hit'), named('loh2', 'Life On Hit')], data };
}

describe('validateGameData', () => {
  it('accepts valid data', () => {
    expect(validateGameData(valid(), EXPECT)).toEqual([]);
    expect(() => assertValid(valid(), EXPECT)).not.toThrow();
  });

  it('rejects an affix with no display name', () => {
    const input = valid();
    input.activeNames = [...input.activeNames.slice(0, 2), { id: 'loh2', resolved: null, error: 'no label' }];
    expect(validateGameData(input, EXPECT)).toEqual([
      'affix loh2 has no display name (no label)',
      'Life On Hit has 1 variants before item-type matching, expected 2',
    ]);
    const blank = valid();
    blank.data.affixes[0]!.name = ' ';
    expect(validateGameData(blank, EXPECT)).toContain('an affix entry has no display name (armor)');
  });

  it('rejects an affix with no prism or no item type, and unknown references', () => {
    const input = valid();
    const v = input.data.affixes[0]!.variants[0]!;
    v.prisms = [];
    v.itemTypes = [];
    expect(validateGameData(input, EXPECT)).toEqual(['affix armor (Armor) has no prism', 'affix armor (Armor) has no item type']);
    v.prisms = ['Q'];
    v.itemTypes = ['Boots'];
    expect(validateGameData(input, EXPECT)).toEqual(['affix armor names unknown prism Q', 'affix armor names unknown item type Boots']);
  });

  it('rejects a missing or inexact regression name', () => {
    const input = valid();
    input.data.affixes[1]!.name = 'Life on Hit';
    expect(validateGameData(input, EXPECT)).toContain('required name "Life On Hit" is not exact: "Life on Hit"');
    input.data.affixes[1]!.name = 'Something Else';
    expect(validateGameData(input, EXPECT)).toContain('required name "Life On Hit" is missing');
  });

  it('rejects the wrong number of active affixes or variants', () => {
    const input = valid();
    input.activeNames = [...input.activeNames, named('loh3', 'Life On Hit')];
    expect(validateGameData(input, EXPECT)).toEqual([
      '4 active affixes, expected 3',
      'Life On Hit has 3 variants before item-type matching, expected 2',
    ]);
  });

  it('rejects duplicates, empty entries and unnamed item types or prisms', () => {
    const input = valid();
    input.data.affixes.push({ name: 'Armor', variants: [] });
    input.data.affixes[1]!.variants[1]!.id = 'loh';
    input.data.itemTypes[0]!.name = '';
    input.data.prisms[0]!.name = '';
    expect(validateGameData(input, EXPECT)).toEqual([
      'variant loh appears twice',
      'duplicate affix entry Armor',
      'affix Armor has no variants',
      'item type Helm has no name',
      'prism P has no name',
    ]);
  });

  it('rejects a recipe with a non-finite quality bound, which JSON would write as null', () => {
    const input = valid();
    input.data.recipes[0]!.maxQuality = Number.POSITIVE_INFINITY;
    expect(validateGameData(input, EXPECT)).toEqual(['recipe R has a non-finite quality bound (0..Infinity)']);
  });

  it('reports every problem in one ValidationError', () => {
    const input = valid();
    input.data.affixes = [];
    try {
      assertValid(input, EXPECT);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).problems).toEqual(['required name "Life On Hit" is missing', 'required name "Armor" is missing']);
      expect((err as Error).message).toMatch(/failed validation:\n {2}- required name "Life On Hit" is missing/);
    }
  });

  it("defaults to the ticket's checks", () => {
    expect(TICKET_EXPECTATIONS.activeAffixCount).toBe(108);
    expect(TICKET_EXPECTATIONS.variantCounts).toEqual({ 'Life On Hit': 3, 'Weapon Damage': 19 });
    expect(TICKET_EXPECTATIONS.requiredNames).toHaveLength(24);
    expect(TICKET_EXPECTATIONS.requiredNames).toContain('to War Cry');
    expect(validateGameData(valid())).toContain('3 active affixes, expected 108');
  });
});
