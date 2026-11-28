import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { affixMatchesItemType, itemTypesForAffix, loadItemTypes, parseItemType, type RawItemType } from './itemTypes.ts';

const FIXTURE = fileURLToPath(new URL('../fixtures/mini', import.meta.url));

const type = (id: string, labels: number[]): RawItemType => ({ id, labels, usableByClass: [1, 1, 1] });
const HELM = type('Helm', [16, 54]);
const AMULET = type('Amulet', [26, 54]);
const BOOTS = type('Boots', [29, 54]);
const AXE = type('Axe', [1, 8, 0, 54, 5]);
const AXE2H = type('Axe2H', [1, 9, 0, 54, 5]);
const ALL = [HELM, AMULET, BOOTS, AXE, AXE2H];

describe('affixMatchesItemType', () => {
  it('without bit 0x40, any one shared label is enough (OR)', () => {
    const affix = { dwFlags: 1027, arAllowedItemLabels: [16, 26] };
    expect(affixMatchesItemType(affix, HELM)).toBe(true);
    expect(affixMatchesItemType(affix, AMULET)).toBe(true);
    expect(affixMatchesItemType(affix, BOOTS)).toBe(false);
  });

  it('with bit 0x40, the item type must carry every label (AND)', () => {
    const affix = { dwFlags: 1091, arAllowedItemLabels: [0, 1, 8] };
    expect(affixMatchesItemType(affix, AXE)).toBe(true);
    expect(affixMatchesItemType(affix, AXE2H)).toBe(false);
    expect(affixMatchesItemType(affix, HELM)).toBe(false);
  });

  it('the same labels without bit 0x40 would match both axes', () => {
    const affix = { dwFlags: 1027, arAllowedItemLabels: [0, 1, 8] };
    expect(affixMatchesItemType(affix, AXE)).toBe(true);
    expect(affixMatchesItemType(affix, AXE2H)).toBe(true);
  });

  it('an affix with no labels matches nothing under OR', () => {
    expect(affixMatchesItemType({ dwFlags: 1027, arAllowedItemLabels: [] }, HELM)).toBe(false);
  });
});

describe('itemTypesForAffix', () => {
  it('returns matching ids in the given order', () => {
    expect(itemTypesForAffix({ dwFlags: 1027, arAllowedItemLabels: [29, 16] }, ALL)).toEqual(['Helm', 'Boots']);
    expect(itemTypesForAffix({ dwFlags: 1091, arAllowedItemLabels: [0, 1, 9] }, ALL)).toEqual(['Axe2H']);
    expect(itemTypesForAffix({ dwFlags: 1091, arAllowedItemLabels: [0, 7, 8] }, ALL)).toEqual([]);
  });
});

describe('loading item types', () => {
  it('parses labels and class usability', () => {
    expect(parseItemType('Helm', { arItemLabels: [16, 54], fUsableByClass: [1, 1] })).toEqual({
      id: 'Helm',
      labels: [16, 54],
      usableByClass: [1, 1],
    });
    expect(() => parseItemType('Bad', { arItemLabels: ['16'] })).toThrow(/ItemType Bad/);
  });

  it('loads the listed fixture item types in the listed order', () => {
    const types = loadItemTypes(FIXTURE, ['Axe', 'Helm'], 2);
    expect(types.map((t) => [t.id, t.labels])).toEqual([
      ['Axe', [1, 8, 0, 54, 5]],
      ['Helm', [16, 54]],
    ]);
  });

  it('fails on a missing item type or one the class cannot use', () => {
    expect(() => loadItemTypes(FIXTURE, ['Gauntlet'], 2)).toThrow(/ItemType Gauntlet: missing or unreadable/);
    expect(() => loadItemTypes(FIXTURE, ['Shield'], 2)).toThrow(/ItemType Shield: not usable by class index 2/);
  });
});
