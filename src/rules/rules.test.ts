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
  const t = target('Strength+ga', 'Maximum Life', 'Armor+ga');

  it('a GA row of a target affix is protected, and so not reported as ready', () => {
    expect(classifyRow(row('Strength+ga'), t)).toEqual({ protected: true, protectionReasons: ['gaTarget'], ready: false, inTarget: true });
  });

  it('a non-GA target row is ready when the target does not need GA, and not protected', () => {
    expect(classifyRow(row('Maximum Life'), t)).toEqual({ protected: false, protectionReasons: [], ready: true, inTarget: true });
    expect(classifyRow(row('Maximum Life+ga'), t).protected).toBe(true);
  });

  it('a non-GA row of a must-be-GA affix is neither ready nor protected', () => {
    expect(classifyRow(row('Armor'), t)).toEqual({ protected: false, protectionReasons: [], ready: false, inTarget: true });
  });

  it('manual protection marks a row protected but never ready', () => {
    expect(classifyRow(row('Movement Speed+prot'), t)).toEqual({ protected: true, protectionReasons: ['manual'], ready: false, inTarget: false });
    expect(classifyRow(row('Movement Speed+ga+prot'), t).ready).toBe(false);
    expect(classifyRow(row('Strength+ga+prot'), t).protectionReasons).toEqual(['gaTarget', 'manual']);
    expect(classifyRow(row('Movement Speed+ga'), t).protected).toBe(false);
  });

  it('lists the protected and ready rows of a state', () => {
    const s = item('Boots', ['Strength+ga', 'Maximum Life', 'Armor', 'Movement Speed+prot']);
    const classes = classifyRows(s, t);
    expect(classes).toHaveLength(4);
    expect(classes.flatMap((c, i) => (c.protected ? [i] : []))).toEqual([0, 3]);
    expect(classes.flatMap((c, i) => (c.ready ? [i] : []))).toEqual([1]);
  });
});

describe('item state', () => {
  it('accepts a consistent item', () => {
    expect(checkItemState(gameIndex, item('Boots', ['Strength+ga', 'Maximum Life+ench']))).toEqual([]);
    expect(enchantedRow(item('Boots', ['Strength', 'Maximum Life+ench']))).toBe(1);
    expect(enchantedRow(item('Boots', ['Strength']))).toBeNull();
  });

  it('reports every inconsistency', () => {
    expect(checkItemState(gameIndex, item('Shield', []))).toEqual([{ kind: 'unknownItemType', itemType: 'Shield' }]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Strength']))).toEqual([{ kind: 'duplicateAffix', affix: 'Strength' }]);
    expect(checkItemState(gameIndex, item('Boots', ['Critical Strike Chance']))).toEqual([{ kind: 'illegalAffix', affix: 'Critical Strike Chance' }]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength+ench', 'Armor+ench']))).toEqual([{ kind: 'severalEnchanted', count: 2 }]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Armor', 'Maximum Life', 'Movement Speed'], 'nonLegendary'))).toEqual([
      { kind: 'fullButNotLegendary' },
    ]);
    expect(checkItemState(gameIndex, item('Boots', ['Strength', 'Armor', 'Maximum Life', 'Movement Speed', 'Dodge Chance']))).toEqual([
      { kind: 'tooManyRows', count: 5 },
    ]);
  });

  it('gives equal states equal keys and different states different keys', () => {
    const a = item('Boots', ['Strength+ga', 'Armor']);
    expect(stateKey(a)).toBe(stateKey(item('Boots', ['Strength+ga', 'Armor'])));
    expect(stateKey(a)).not.toBe(stateKey(item('Boots', ['Strength', 'Armor'])));
    expect(stateKey(a)).not.toBe(stateKey(item('Boots', ['Strength+ga', 'Armor'], 'legendary')));
    expect(makeRow('Armor')).toEqual({ affix: 'Armor', ga: false, enchanted: false, manualProtect: false });
  });
});

describe('target checks', () => {
  it('the goal is met when every target affix is present with GA where required', () => {
    const t = target('Strength+ga', 'Maximum Life');
    expect(isGoalMet(item('Boots', ['Maximum Life', 'Armor', 'Strength+ga']), t)).toBe(true);
    expect(isGoalMet(item('Boots', ['Maximum Life', 'Strength']), t)).toBe(false);
    expect(isGoalMet(item('Boots', ['Strength+ga']), t)).toBe(false);
    expect(isGoalMet(item('Boots', ['Armor']), target())).toBe(true);
  });

  it('a reachable target has no reasons', () => {
    expect(checkTarget(gameIndex, item('Boots', ['Strength+ga']), target('Strength+ga', 'to War Cry', 'Maximum Life'), DEFAULT_ASSUMPTIONS)).toEqual([]);
  });

  it('an affix not legal on the item type', () => {
    expect(checkTarget(gameIndex, item('Boots', []), target('Critical Strike Chance'), DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'notLegal', affix: 'Critical Strike Chance', itemType: 'Boots' },
    ]);
  });

  it('a must-be-GA affix without an existing GA row', () => {
    expect(checkTarget(gameIndex, item('Boots', ['Strength']), target('Strength+ga'), DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'gaMissing', affix: 'Strength' },
    ]);
    expect(checkTarget(gameIndex, item('Boots', ['Armor+ga']), target('Strength+ga'), DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'gaMissing', affix: 'Strength' },
    ]);
  });

  it('a target that breaks the families assumption, naming it; nothing when it is off', () => {
    const t = target('to War Cry', 'to Charge');
    expect(checkTarget(gameIndex, item('Boots', []), t, DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'familyConflict', affixes: ['to War Cry', 'to Charge'], family: 'S04_SkillRankBonus', assumption: 'families' },
    ]);
    expect(checkTarget(gameIndex, item('Boots', []), t, { ...DEFAULT_ASSUMPTIONS, families: false })).toEqual([]);
  });

  it('a protected row that breaks the families assumption with the target', () => {
    const s = item('Boots', ['to Kick+prot']);
    expect(checkTarget(gameIndex, s, target('to War Cry'), DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'familyConflict', affixes: ['to War Cry', 'to Kick'], family: 'S04_SkillRankBonus', assumption: 'families' },
    ]);
    // Unprotected, the row can be rerolled away.
    expect(checkTarget(gameIndex, item('Boots', ['to Kick']), target('to War Cry'), DEFAULT_ASSUMPTIONS)).toEqual([]);
  });

  it('more than four affixes, counting protected rows outside the target', () => {
    const s = item('Boots', ['Armor+prot', 'Dodge Chance+ga+prot']);
    expect(checkTarget(gameIndex, s, target('Strength', 'Maximum Life', 'Movement Speed'), DEFAULT_ASSUMPTIONS)).toEqual([
      { kind: 'tooManyAffixes', count: 5, max: 4 },
    ]);
    expect(checkTarget(gameIndex, s, target('Strength', 'Maximum Life'), DEFAULT_ASSUMPTIONS)).toEqual([]);
  });

  it('a target affix listed twice', () => {
    expect(checkTarget(gameIndex, item('Boots', []), target('Armor', 'Armor'), DEFAULT_ASSUMPTIONS)).toEqual([{ kind: 'duplicateTarget', affix: 'Armor' }]);
  });
});
