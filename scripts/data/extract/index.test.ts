import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RawAffix } from './affixes.ts';
import { collectVariants, extractAll } from './index.ts';
import type { AffixFilter, Prism } from './prisms.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/mini', import.meta.url));
const AGG = 'X2_HoradricCube_TuningStone_1';
const PRAG = 'X2_HoradricCube_TuningStone_4';
const CHROM = 'X2_HoradricCube_TuningStone_5';
const FIXTURE_TABLE = new Map<string, AffixFilter>([
  ['Aggressive Tuning Prism', { kind: 'category', category: 0 }],
  ['Pragmatic Tuning Prism', { kind: 'skillTag', tag: 'HoradricCube_Utility_Mobility' }],
  ['Chromatic Tuning Prism', { kind: 'affixTag', tag: 'Cube_Resistances' }],
]);

describe('collectVariants', () => {
  it('records weight, family, category, prisms and item types, and drops affixes with no item type', () => {
    const affix: RawAffix = {
      id: 'Thorns',
      eAffixType: 2,
      eMagicType: 0,
      bIsTemperedAffix: false,
      dwFlags: 1027,
      fAllowedForPlayerClass: [0, 0, 1],
      nWeight: 80,
      arAllowedItemLabels: [16],
      eCategory: 0,
      family: 'Thorns',
      skillTags: [],
      affixTags: [],
      attributes: [{ eAttribute: 374, nParam: -1 }],
    };
    const prisms: Prism[] = [{ id: AGG, name: 'Aggressive Tuning Prism', filter: { kind: 'category', category: 0 } }];
    const helm = { id: 'Helm', labels: [16, 54], usableByClass: [1, 1, 1] };
    const result = collectVariants([affix, { ...affix, id: 'ShieldOnly', arAllowedItemLabels: [15] }], [helm], prisms);
    expect(result).toEqual({
      variants: [
        {
          id: 'Thorns',
          weight: 80,
          family: 'Thorns',
          category: 0,
          prisms: [AGG],
          itemTypes: ['Helm'],
          attributes: [{ eAttribute: 374, nParam: -1 }],
        },
      ],
      droppedNoItemType: ['ShieldOnly'],
    });
  });
});

describe('extractAll on the fixture d4data', () => {
  const x = extractAll(FIXTURE, {
    itemTypeIds: ['Helm', 'Boots', 'Amulet', 'Axe', 'Axe2H'],
    expectedPrisms: FIXTURE_TABLE,
  });

  it('counts active affixes before item-type matching and drops the unusable weapon damage', () => {
    expect(x.activeAffixCount).toBe(6);
    expect(x.droppedNoItemType).toEqual(['Weapon_Damage_Dagger']);
  });

  it('produces one record per variant with its prisms and item types', () => {
    const byId = Object.fromEntries(x.variants.map((v) => [v.id, v]));
    expect(Object.keys(byId)).toEqual(['MovementSpeed', 'Resistance_Fire', 'ResourceGen', 'Thorns', 'Weapon_Damage_Axe']);
    expect(byId['Thorns']).toMatchObject({ weight: 80, family: 'Thorns', category: 0, prisms: [AGG, PRAG], itemTypes: ['Helm', 'Boots'] });
    expect(byId['Resistance_Fire']).toMatchObject({
      family: 'Resistance_Single',
      category: 1,
      prisms: [CHROM],
      itemTypes: ['Helm', 'Boots', 'Amulet'],
    });
    expect(byId['MovementSpeed']).toMatchObject({ category: 2, prisms: [PRAG], itemTypes: ['Boots'] });
    // No fixture prism selects category 3; the validator (Task 4) rejects that, extraction does not.
    expect(byId['ResourceGen']).toMatchObject({ prisms: [], itemTypes: ['Amulet'] });
    // AND label matching: the one-handed axe gets it, the two-handed axe does not.
    expect(byId['Weapon_Damage_Axe']).toMatchObject({ weight: 200, prisms: [AGG], itemTypes: ['Axe'] });
  });

  it('defaults to the Barbarian item types, which the fixture does not fully provide', () => {
    expect(() => extractAll(FIXTURE, { expectedPrisms: FIXTURE_TABLE })).toThrow(/ItemType ChestArmor/);
  });
});
