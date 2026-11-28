import { describe, expect, it } from 'vitest';
import { buildIndex, gameData, gameIndex, type PoolMember } from './gameData.ts';
import { SCHEMA_VERSION, type GameData } from './schema.ts';

const WEAPONS = ['Axe', 'Mace', 'Sword', 'Flail', 'Axe2H', 'Mace2H', 'Sword2H', 'Polearm'];

function prismId(name: string): string {
  const prism = gameIndex.prisms.find((p) => p.name === name);
  if (prism === undefined) throw new Error(`no prism ${name}`);
  return prism.id;
}

const names = (pool: readonly PoolMember[]): string[] => pool.map((m) => m.name);
const total = (pool: readonly PoolMember[]): number => pool.reduce((n, m) => n + m.weight, 0);
const weightOf = (pool: readonly PoolMember[], name: string): number | undefined => pool.find((m) => m.name === name)?.weight;

describe('the committed data file', () => {
  it('records the schema version, the pinned d4data commit and the game build', () => {
    expect(gameData.schemaVersion).toBe(SCHEMA_VERSION);
    expect(gameData.d4data).toEqual({
      repo: 'https://github.com/DiabloTools/d4data.git',
      commit: '75e619f0d90a0951945747f45feef59c076a5db0',
      build: '3.2.4.74043',
    });
    expect(gameIndex.dataVersion).toBe('1-3.2.4.74043-75e619f0d90a');
  });

  it('has the six prisms, the four operations and the 15 Barbarian item types', () => {
    expect(gameData.prisms.map((p) => p.name).sort()).toEqual([
      "Adept's Tuning Prism",
      'Aggressive Tuning Prism',
      'Chromatic Tuning Prism',
      'Pragmatic Tuning Prism',
      "Protector's Tuning Prism",
      'Resourceful Tuning Prism',
    ]);
    for (const p of gameData.prisms) expect(p.sourceRecipes.length).toBeGreaterThan(0);
    expect(gameData.operations.map((o) => o.name)).toEqual(['Add Affix', 'Remove Affix', 'Focused Reroll', 'Chaotic Reroll']);
    expect(gameData.itemTypes).toHaveLength(15);
    expect(gameIndex.itemType('Legs')?.name).toBe('Pants');
  });

  it('Boots: the Adept pool totals 425 with Strength 300 and "to War Cry" 25; Resourceful is only Fury Regeneration', () => {
    const adept = gameIndex.pool('Boots', prismId("Adept's Tuning Prism"));
    expect(total(adept)).toBe(425);
    expect(weightOf(adept, 'Strength')).toBe(300);
    expect(weightOf(adept, 'to War Cry')).toBe(25);
    expect(names(gameIndex.pool('Boots', prismId('Resourceful Tuning Prism')))).toEqual(['Fury Regeneration']);
  });

  it('Resource Generation is in the Ring Resourceful pool and in no Amulet pool', () => {
    expect(names(gameIndex.pool('Ring', prismId('Resourceful Tuning Prism')))).toContain('Resource Generation');
    for (const p of gameIndex.prisms) {
      expect(names(gameIndex.pool('Amulet', p.id))).not.toContain('Resource Generation');
    }
  });

  it('no weapon has Critical Strike Chance, and each weapon type has exactly one Weapon Damage variant', () => {
    const weaponDamage = gameIndex.affix('Weapon Damage');
    for (const w of WEAPONS) {
      expect(gameIndex.variantFor(w, 'Critical Strike Chance')).toBeUndefined();
      expect(gameIndex.variantFor(w, 'Weapon Damage')).toBeDefined();
      expect(weaponDamage?.variants.filter((v) => v.itemTypes.includes(w))).toHaveLength(1);
    }
  });

  it('Legs have Armor, Resistance to All Elements, Fury Regeneration and Strength', () => {
    const legs = gameIndex.legalAffixes('Legs').map((a) => a.name);
    expect(legs).toEqual(expect.arrayContaining(['Armor', 'Resistance to All Elements', 'Fury Regeneration', 'Strength']));
  });

  it('"to All Skills" exists only on Amulet', () => {
    const where = gameIndex.itemTypes.filter((t) => gameIndex.variantFor(t.id, 'to All Skills') !== undefined).map((t) => t.id);
    expect(where).toEqual(['Amulet']);
  });

  it('marks the evade movement-speed variant as inferred and every other variant as label', () => {
    const inferred = gameData.affixes.flatMap((a) => a.variants.filter((v) => v.nameSource === 'inferred').map((v) => v.id));
    expect(inferred).toEqual(['X2_Evade_MovementSpeed']);
    for (const a of gameData.affixes) for (const v of a.variants) expect(['label', 'inferred']).toContain(v.nameSource);
  });

  it('carries the shared-name variants of the ticket', () => {
    expect(gameIndex.affix('Strength')?.variants).toHaveLength(2);
    expect(gameIndex.affix('Maximum Life')?.variants).toHaveLength(2);
    expect(gameIndex.affix('Life On Hit')?.variants).toHaveLength(3);
  });

  it('every variant has a prism and an item type, and each item type sees a name at most once', () => {
    for (const a of gameData.affixes) {
      for (const v of a.variants) {
        expect(v.prisms.length, v.id).toBeGreaterThan(0);
        expect(v.itemTypes.length, v.id).toBeGreaterThan(0);
      }
    }
    for (const t of gameIndex.itemTypes) {
      const legal = gameIndex.legalAffixes(t.id).map((a) => a.name);
      expect(new Set(legal).size).toBe(legal.length);
    }
  });
});

describe('buildIndex', () => {
  const data: GameData = {
    schemaVersion: 1,
    d4data: { repo: 'r', commit: '0123456789abcdef', build: '1.0' },
    prisms: [
      { id: 'P1', name: 'One', sourceRecipes: ['R1'] },
      { id: 'P2', name: 'Two', sourceRecipes: ['R2'] },
    ],
    operations: [{ id: 'addAffix', name: 'Add Affix', prismOptional: true }],
    recipes: [{ id: 'R1', operation: 'addAffix', prism: 'P1', minQuality: 0, maxQuality: 5 }],
    itemTypes: [
      { id: 'A', name: 'Type A' },
      { id: 'B', name: 'Type B' },
    ],
    affixes: [
      {
        name: 'Alpha',
        variants: [
          { id: 'alpha_a', itemTypes: ['A'], weight: 10, prisms: ['P1', 'P2'], family: null, category: 0, nameSource: 'label' },
          { id: 'alpha_b', itemTypes: ['B'], weight: 30, prisms: ['P1'], family: null, category: 0, nameSource: 'label' },
        ],
      },
      {
        name: 'Beta',
        variants: [{ id: 'beta', itemTypes: ['A', 'B'], weight: 5, prisms: ['P2'], family: 'F', category: 1, nameSource: 'inferred' }],
      },
    ],
  };
  const index = buildIndex(data);

  it('lists the legal affixes per item type with the variant that rolls there', () => {
    expect(index.legalAffixes('A').map((a) => [a.name, a.variant.id])).toEqual([
      ['Alpha', 'alpha_a'],
      ['Beta', 'beta'],
    ]);
    expect(index.legalAffixes('unknown')).toEqual([]);
  });

  it('looks up the variant per item type', () => {
    expect(index.variantFor('B', 'Alpha')?.id).toBe('alpha_b');
    expect(index.variantFor('B', 'Gamma')).toBeUndefined();
    expect(index.variantFor('C', 'Alpha')).toBeUndefined();
  });

  it('builds the pool per item type and prism, and the no-prism pool of all legal affixes', () => {
    expect(index.pool('A', 'P2')).toEqual([
      { name: 'Alpha', variantId: 'alpha_a', weight: 10 },
      { name: 'Beta', variantId: 'beta', weight: 5 },
    ]);
    expect(index.pool('B', 'P1')).toEqual([{ name: 'Alpha', variantId: 'alpha_b', weight: 30 }]);
    expect(index.pool('B', null).map((m) => m.name)).toEqual(['Alpha', 'Beta']);
    expect(index.pool('B', 'nope')).toEqual([]);
  });

  it('finds item types, prisms and affixes by id or name', () => {
    expect(index.itemType('B')?.name).toBe('Type B');
    expect(index.prism('P2')?.name).toBe('Two');
    expect(index.affix('Beta')?.variants[0]?.family).toBe('F');
    expect(index.dataVersion).toBe('1-1.0-0123456789ab');
  });

  it('rejects a variant on an unknown item type, or two variants of one name on one item type', () => {
    const badType = structuredClone(data);
    badType.affixes[1]!.variants[0]!.itemTypes = ['Z'];
    expect(() => buildIndex(badType)).toThrow(/unknown item type Z/);
    const twice = structuredClone(data);
    twice.affixes[0]!.variants[1]!.itemTypes = ['A'];
    expect(() => buildIndex(twice)).toThrow(/Alpha has two variants on A/);
  });
});
