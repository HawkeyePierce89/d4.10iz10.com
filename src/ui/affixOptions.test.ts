import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { legalAffixNames, searchAffixes } from './affixOptions.ts';

describe('legalAffixNames', () => {
  it('lists exactly the affixes legal on the item type, sorted, minus the excluded ones', () => {
    const boots = legalAffixNames(gameIndex, 'Boots');
    expect(boots).toEqual(gameIndex.legalAffixes('Boots').map((a) => a.name));
    expect(boots).toContain('Movement Speed');
    expect(boots).not.toContain('Weapon Damage');
    for (const name of boots) expect(gameIndex.variantFor('Boots', name)).toBeDefined();
    expect(legalAffixNames(gameIndex, 'Boots', ['Movement Speed', 'Strength'])).toEqual(boots.filter((n) => n !== 'Movement Speed' && n !== 'Strength'));
    expect(legalAffixNames(gameIndex, 'NoSuchType')).toEqual([]);
  });

  it('differs by item type', () => {
    expect(legalAffixNames(gameIndex, 'Axe2H')).toContain('Weapon Damage');
    expect(legalAffixNames(gameIndex, 'Boots')).not.toContain('Weapon Damage');
    expect(legalAffixNames(gameIndex, 'Boots')).not.toEqual(legalAffixNames(gameIndex, 'Ring'));
  });
});

describe('searchAffixes', () => {
  const names = ['Critical Strike Chance', 'Critical Strike Damage Multiplier', 'Vulnerable Damage Multiplier', 'Fire Resistance', 'to War Cry'];

  it('returns everything for an empty or blank query', () => {
    expect(searchAffixes(names, '')).toEqual(names);
    expect(searchAffixes(names, '   ')).toEqual(names);
  });

  it('matches every word in any order, ignoring case', () => {
    expect(searchAffixes(names, 'damage mult')).toEqual(['Critical Strike Damage Multiplier', 'Vulnerable Damage Multiplier']);
    expect(searchAffixes(names, 'MULTIPLIER crit')).toEqual(['Critical Strike Damage Multiplier']);
    expect(searchAffixes(names, 'war  cry')).toEqual(['to War Cry']);
    expect(searchAffixes(names, 'nothing like this')).toEqual([]);
  });

  it('puts names that start with the query first', () => {
    expect(searchAffixes(names, 'vul')).toEqual(['Vulnerable Damage Multiplier']);
    expect(searchAffixes(['Life on Kill', 'Maximum Life', 'Life Regeneration'], 'life')).toEqual(['Life on Kill', 'Life Regeneration', 'Maximum Life']);
  });

  it('treats typographic and straight apostrophes alike', () => {
    expect(searchAffixes(["Protector's Thing"], 'protector’s')).toEqual(["Protector's Thing"]);
  });
});
