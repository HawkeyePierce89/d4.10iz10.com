import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { legalAffixNames, matchRanges, searchAffixes } from './affixOptions.ts';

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

describe('matchRanges', () => {
  const marked = (name: string, query: string) =>
    matchRanges(name, query)
      .filter((s) => s.match)
      .map((s) => s.text);

  it('marks nothing for an empty or blank query, and joins back to the name', () => {
    expect(matchRanges('Fire Resistance', '')).toEqual([{ text: 'Fire Resistance', match: false }]);
    expect(matchRanges('Fire Resistance', '   ')).toEqual([{ text: 'Fire Resistance', match: false }]);
    expect(matchRanges('', 'fire')).toEqual([]);
  });

  it('marks every word of a multi-word query, in any order', () => {
    expect(matchRanges('Critical Strike Damage Multiplier', 'mult  dam')).toEqual([
      { text: 'Critical Strike ', match: false },
      { text: 'Dam', match: true },
      { text: 'age ', match: false },
      { text: 'Mult', match: true },
      { text: 'iplier', match: false },
    ]);
  });

  it('ignores case and keeps the original case in the segments', () => {
    expect(matchRanges('Vulnerable Damage', 'VULN')).toEqual([
      { text: 'Vuln', match: true },
      { text: 'erable Damage', match: false },
    ]);
    expect(marked('to War Cry', 'war CRY')).toEqual(['War', 'Cry']);
  });

  it('marks every occurrence of a word and merges overlapping ones', () => {
    expect(marked('Life on Kill, Life Regen', 'life')).toEqual(['Life', 'Life']);
    expect(marked('Damage Damage', 'mag ama')).toEqual(['amag', 'amag']);
  });

  it('treats typographic and straight apostrophes alike, keeping the original character', () => {
    expect(marked("Protector's Thing", 'protector’s')).toEqual(["Protector's"]);
    expect(marked('Protector’s Thing', "protector's")).toEqual(['Protector’s']);
    expect(marked('Protector`s Thing', "r's")).toEqual(['r`s']);
  });

  it('keeps offsets against a name with repeated or odd whitespace', () => {
    expect(matchRanges('  Fire   Resistance', 'resist')).toEqual([
      { text: '  Fire   ', match: false },
      { text: 'Resist', match: true },
      { text: 'ance', match: false },
    ]);
  });

  it('keeps offsets past characters whose lower case is longer', () => {
    // 'İ' lower-cases to two code units; the segment after it must still line up.
    expect(matchRanges('İx Fire', 'fire')).toEqual([
      { text: 'İx ', match: false },
      { text: 'Fire', match: true },
    ]);
  });

  it('marks a part of every name searchAffixes matches, and joins back to it', () => {
    const names = legalAffixNames(gameIndex, 'Amulet');
    for (const query of ['crit', 'damage mult', 'RESIST']) {
      const found = searchAffixes(names, query);
      expect(found.length).toBeGreaterThan(0);
      for (const name of found) {
        const segments = matchRanges(name, query);
        expect(segments.map((s) => s.text).join('')).toBe(name);
        expect(segments.some((s) => s.match)).toBe(true);
      }
    }
  });
});
