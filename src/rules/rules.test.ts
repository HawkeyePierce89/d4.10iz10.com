import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { ASSUMPTIONS, ASSUMPTION_IDS, DEFAULT_ASSUMPTIONS, POSSIBILITY_ASSUMPTIONS, alternativeValue, normalizeAssumptions } from './assumptions.ts';
import { classifyRow, classifyRows } from './classify.ts';
import { checkItemState, enchantedRow, makeRow, stateKey } from './state.ts';
import { checkTarget, isGoalMet } from './target.ts';
import { item, row, target } from './testUtil.ts';
import { isPrismAvailable } from './types.ts';

describe('assumptions registry', () => {
  it('has the five assumptions with their defaults', () => {
    expect(ASSUMPTION_IDS).toEqual(['families', 'chaoticDestination', 'sourceRowProbability', 'weights', 'occultistOffer']);
    expect(DEFAULT_ASSUMPTIONS).toEqual({
      families: true,
      chaoticDestination: 'data',
      sourceRowProbability: 'uniform',
      weights: 'nWeight',
      occultistOffer: 2,
    });
    for (const id of ASSUMPTION_IDS) {
      const def = ASSUMPTIONS[id];
      expect(def.id).toBe(id);
      expect(def.description.length).toBeGreaterThan(0);
      expect(def.choices.some((c) => c.value === def.default)).toBe(true);
    }
  });

  it('marks families and chaoticDestination as the ones that change what is possible', () => {
    expect(POSSIBILITY_ASSUMPTIONS).toEqual(['families', 'chaoticDestination']);
    expect(alternativeValue('families', true)).toBe(false);
    expect(alternativeValue('chaoticDestination', 'data')).toBe('differentCategory');
    expect(alternativeValue('occultistOffer', 2)).toBeUndefined();
  });

  it('normalises untrusted settings over the defaults', () => {
    expect(normalizeAssumptions(null)).toEqual(DEFAULT_ASSUMPTIONS);
    expect(normalizeAssumptions('x')).toEqual(DEFAULT_ASSUMPTIONS);
    expect(normalizeAssumptions({ families: false, weights: 'bogus', occultistOffer: 3, extra: 1 })).toEqual({
      ...DEFAULT_ASSUMPTIONS,
      families: false,
      occultistOffer: 3,
    });
    expect(normalizeAssumptions({ occultistOffer: 99 }).occultistOffer).toBe(2);
  });
});

describe('prism inventory', () => {
  it('a prism is available when its count is positive or left blank', () => {
    expect(isPrismAvailable({}, 'p')).toBe(true);
    expect(isPrismAvailable({ p: null }, 'p')).toBe(true);
    expect(isPrismAvailable({ p: 3 }, 'p')).toBe(true);
    expect(isPrismAvailable({ p: 0 }, 'p')).toBe(false);
  });
});

describe('row classification', () => {
  const t = target('Strength', 'Maximum Life');

  it('a row whose affix is in the target is kept, enchanted or not', () => {
    expect(classifyRow(row('Strength'), t)).toEqual({ kept: true });
    expect(classifyRow(row('Maximum Life+ench'), t)).toEqual({ kept: true });
  });

  it('every other row is expendable', () => {
    expect(classifyRow(row('Armor'), t)).toEqual({ kept: false });
    expect(classifyRow(row('Armor'), target())).toEqual({ kept: false });
  });

  it('lists the kept rows of a state', () => {
    const s = item('Boots', ['Strength', 'Armor', 'Maximum Life', 'Movement Speed']);
    const classes = classifyRows(s, t);
    expect(classes).toHaveLength(4);
    expect(classes.flatMap((c, i) => (c.kept ? [i] : []))).toEqual([0, 2]);
  });
});

describe('item state', () => {
  it('accepts a consistent item', () => {
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Maximum Life+ench']))).toEqual([]);
    expect(enchantedRow(item('Boots', ['Strength', 'Maximum Life+ench']))).toBe(1);
    expect(enchantedRow(item('Boots', ['Strength']))).toBeNull();
  });

  it('reports every inconsistency', () => {
    expect(checkItemState(gameIndex, item('Shield', []))).toEqual([{ kind: 'unknownItemType', itemType: 'Shield' }]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Strength']))).toEqual([{ kind: 'duplicateAffix', affix: 'Strength' }]);
    expect(checkItemState(gameIndex, item('Boots', ['Critical Strike Chance']))).toEqual([{ kind: 'illegalAffix', affix: 'Critical Strike Chance' }]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength+ench', 'Armor+ench']))).toEqual([{ kind: 'severalEnchanted', count: 2 }]);
    // Rarity is the player's choice: four affixes on a non-Legendary item are fine.
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Armor', 'Maximum Life', 'Movement Speed'], 'nonLegendary'))).toEqual([]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Armor', 'Maximum Life', 'Movement Speed'], 'legendary'))).toEqual([]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Armor', 'Maximum Life', 'Movement Speed', 'Dodge Chance']))).toEqual([
      { kind: 'tooManyRows', count: 5 },
    ]);
  });

  it('gives equal states equal keys and different states different keys', () => {
    const a = item('Boots', ['Strength+ench', 'Armor']);
    expect(stateKey(a)).toBe(stateKey(item('Boots', ['Strength+ench', 'Armor'])));
    expect(stateKey(a)).not.toBe(stateKey(item('Boots', ['Strength', 'Armor'])));
    expect(stateKey(a)).not.toBe(stateKey(item('Boots', ['Strength+ench', 'Armor'], 'legendary')));
    expect(makeRow('Armor')).toEqual({ affix: 'Armor', enchanted: false });
    expect(makeRow('Armor', { enchanted: true })).toEqual({ affix: 'Armor', enchanted: true });
  });
});

describe('target checks', () => {
  it('the goal is met when every target affix is present', () => {
    const t = target('Strength', 'Maximum Life');
    expect(isGoalMet(item('Boots', ['Maximum Life', 'Armor', 'Strength']), t)).toBe(true);
    expect(isGoalMet(item('Boots', ['Maximum Life+ench', 'Strength']), t)).toBe(true);
    expect(isGoalMet(item('Boots', ['Strength']), t)).toBe(false);
    expect(isGoalMet(item('Boots', ['Armor']), target())).toBe(true);
  });

  it('a reachable target has no reasons', () => {
    expect(checkTarget(gameIndex, item('Boots', ['Strength']), target('Strength', 'to War Cry', 'Maximum Life'), DEFAULT_ASSUMPTIONS)).toEqual([]);
  });

  it('an affix not legal on the item type', () => {
    expect(checkTarget(gameIndex, item('Boots', []), target('Critical Strike Chance'), DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'notLegal', affix: 'Critical Strike Chance', itemType: 'Boots' },
    ]);
  });

  it('a target that breaks the families assumption, naming it; nothing when it is off', () => {
    const t = target('to War Cry', 'to Charge');
    expect(checkTarget(gameIndex, item('Boots', []), t, DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'familyConflict', affixes: ['to War Cry', 'to Charge'], family: 'S04_SkillRankBonus', assumption: 'families' },
    ]);
    expect(checkTarget(gameIndex, item('Boots', []), t, { ...DEFAULT_ASSUMPTIONS, families: false })).toEqual([]);
  });

  it('a row outside the target never rules the target out: it is expendable', () => {
    // A row of the same family as a target affix can be rerolled away.
    expect(checkTarget(gameIndex, item('Boots', ['to Kick']), target('to War Cry'), DEFAULT_ASSUMPTIONS)).toEqual([]);
    // Four rows outside a four-affix target are expendable too.
    const full = item('Boots', ['Armor', 'Dodge Chance', 'Fire Resistance', 'Cold Resistance']);
    expect(checkTarget(gameIndex, full, target('Strength', 'Maximum Life', 'Movement Speed', 'to War Cry'), DEFAULT_ASSUMPTIONS)).toEqual([]);
  });

  it('more than four target affixes', () => {
    const t = target('Strength', 'Maximum Life', 'Movement Speed', 'Armor', 'Dodge Chance');
    expect(checkTarget(gameIndex, item('Boots', []), t, DEFAULT_ASSUMPTIONS)).toEqual([{ kind: 'tooManyAffixes', count: 5, max: 4 }]);
  });

  it('a target affix listed twice', () => {
    expect(checkTarget(gameIndex, item('Boots', []), target('Armor', 'Armor'), DEFAULT_ASSUMPTIONS)).toEqual([{ kind: 'duplicateTarget', affix: 'Armor' }]);
  });
});
