import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { item, prismId, target } from '../rules/testUtil.ts';
import { initialState, makeReducer, normalizeCount, type PlannerAction, type PlannerState } from './reducer.ts';

const reduce = makeReducer(gameIndex);
const run = (state: PlannerState, ...actions: PlannerAction[]): PlannerState => actions.reduce(reduce, state);

function withItem(itemType: string, rows: string[], targetSpecs: string[] = []): PlannerState {
  return { ...initialState(gameIndex), item: item(itemType, rows), target: target(...targetSpecs) };
}

describe('initialState', () => {
  it('starts with the first item type, no rows, no target, default assumptions and blank prisms', () => {
    const s = initialState(gameIndex);
    expect(s.item).toEqual({ itemType: gameIndex.itemTypes[0]?.id, rarity: 'nonLegendary', rows: [] });
    expect(s.target.affixes).toEqual([]);
    expect(s.assumptions).toEqual(DEFAULT_ASSUMPTIONS);
    expect(Object.keys(s.inventory)).toHaveLength(gameIndex.prisms.length);
    expect(Object.values(s.inventory).every((c) => c === null)).toBe(true);
  });
});

describe('item rows', () => {
  it('adds legal rows and refuses illegal, duplicate and fifth rows', () => {
    let s = withItem('Boots', []);
    s = run(s, { type: 'addRow', affix: 'Movement Speed' }, { type: 'addRow', affix: 'Movement Speed' });
    expect(s.item.rows.map((r) => r.affix)).toEqual(['Movement Speed']);
    // Weapon Damage does not roll on boots.
    expect(run(s, { type: 'addRow', affix: 'Weapon Damage' })).toBe(s);
    s = run(s, { type: 'addRow', affix: 'Strength' }, { type: 'addRow', affix: 'Armor' }, { type: 'addRow', affix: 'Life Regeneration' });
    expect(s.item.rows).toHaveLength(4);
    expect(run(s, { type: 'addRow', affix: 'Fury Regeneration' })).toBe(s);
  });

  it('makes the item Legendary on its fourth row and keeps it so', () => {
    let s = withItem('Boots', ['Movement Speed', 'Strength', 'Armor']);
    expect(s.item.rarity).toBe('nonLegendary');
    s = run(s, { type: 'addRow', affix: 'Life Regeneration' });
    expect(s.item.rarity).toBe('legendary');
    expect(run(s, { type: 'setRarity', rarity: 'nonLegendary' })).toBe(s);
    s = run(s, { type: 'removeRow', index: 0 });
    expect(s.item.rarity).toBe('legendary');
    expect(run(s, { type: 'setRarity', rarity: 'nonLegendary' }).item.rarity).toBe('nonLegendary');
  });

  it('changes a row affix, but never to an illegal affix or one already on another row', () => {
    const s = withItem('Boots', ['Movement Speed+ga', 'Strength']);
    const changed = run(s, { type: 'setRowAffix', index: 1, affix: 'Armor' });
    expect(changed.item.rows.map((r) => r.affix)).toEqual(['Movement Speed', 'Armor']);
    expect(changed.item.rows[0]?.ga).toBe(true);
    expect(run(s, { type: 'setRowAffix', index: 1, affix: 'Movement Speed' })).toBe(s);
    expect(run(s, { type: 'setRowAffix', index: 1, affix: 'Weapon Damage' })).toBe(s);
    expect(run(s, { type: 'setRowAffix', index: 5, affix: 'Armor' })).toBe(s);
  });

  it('removes a row and ignores an index out of range', () => {
    const s = withItem('Boots', ['Movement Speed', 'Strength']);
    expect(run(s, { type: 'removeRow', index: 0 }).item.rows.map((r) => r.affix)).toEqual(['Strength']);
    expect(run(s, { type: 'removeRow', index: 2 })).toBe(s);
    expect(run(s, { type: 'removeRow', index: -1 })).toBe(s);
  });

  it('toggles GA and protect, and keeps a single enchanted row', () => {
    let s = withItem('Boots', ['Movement Speed', 'Strength']);
    s = run(s, { type: 'toggleRowFlag', index: 0, flag: 'ga' }, { type: 'toggleRowFlag', index: 1, flag: 'manualProtect' });
    expect(s.item.rows.map((r) => [r.ga, r.manualProtect])).toEqual([
      [true, false],
      [false, true],
    ]);
    s = run(s, { type: 'toggleRowFlag', index: 0, flag: 'enchanted' });
    expect(s.item.rows.map((r) => r.enchanted)).toEqual([true, false]);
    s = run(s, { type: 'toggleRowFlag', index: 1, flag: 'enchanted' });
    expect(s.item.rows.map((r) => r.enchanted)).toEqual([false, true]);
    s = run(s, { type: 'toggleRowFlag', index: 1, flag: 'enchanted' });
    expect(s.item.rows.map((r) => r.enchanted)).toEqual([false, false]);
    expect(run(s, { type: 'toggleRowFlag', index: 3, flag: 'ga' })).toBe(s);
  });
});

describe('target', () => {
  it('adds, changes, toggles GA on and removes target affixes', () => {
    let s = withItem('Boots', []);
    s = run(s, { type: 'addTargetAffix', affix: 'Movement Speed' }, { type: 'addTargetAffix', affix: 'Strength' });
    s = run(s, { type: 'toggleTargetGa', index: 0 });
    expect(s.target.affixes).toEqual([
      { affix: 'Movement Speed', ga: true },
      { affix: 'Strength', ga: false },
    ]);
    s = run(s, { type: 'setTargetAffix', index: 1, affix: 'Armor' });
    expect(s.target.affixes[1]).toEqual({ affix: 'Armor', ga: false });
    s = run(s, { type: 'removeTargetAffix', index: 0 });
    expect(s.target.affixes).toEqual([{ affix: 'Armor', ga: false }]);
  });

  it('refuses illegal, duplicate and fifth target affixes', () => {
    let s = withItem('Boots', [], ['Movement Speed', 'Strength', 'Armor']);
    expect(run(s, { type: 'addTargetAffix', affix: 'Weapon Damage' })).toBe(s);
    expect(run(s, { type: 'addTargetAffix', affix: 'Strength' })).toBe(s);
    expect(run(s, { type: 'setTargetAffix', index: 0, affix: 'Strength' })).toBe(s);
    expect(run(s, { type: 'setTargetAffix', index: 0, affix: 'Weapon Damage' })).toBe(s);
    expect(run(s, { type: 'toggleTargetGa', index: 7 })).toBe(s);
    expect(run(s, { type: 'removeTargetAffix', index: 7 })).toBe(s);
    s = run(s, { type: 'addTargetAffix', affix: 'Fury Regeneration' });
    expect(s.target.affixes).toHaveLength(4);
    expect(run(s, { type: 'addTargetAffix', affix: 'to Kick' })).toBe(s);
  });
});

describe('changing the item type', () => {
  it('drops the rows and target affixes that are not legal on the new type and keeps the rest', () => {
    const s = withItem('Boots', ['Movement Speed+ga', 'Strength+ench', 'Armor'], ['Movement Speed', 'Strength', 'to War Cry']);
    const ring = run(s, { type: 'setItemType', itemType: 'Ring' });
    expect(ring.item.itemType).toBe('Ring');
    for (const r of ring.item.rows) expect(gameIndex.variantFor('Ring', r.affix)).toBeDefined();
    for (const t of ring.target.affixes) expect(gameIndex.variantFor('Ring', t.affix)).toBeDefined();
    expect(ring.item.rows.map((r) => r.affix)).toEqual(['Strength', 'Armor']);
    expect(ring.item.rows[0]?.enchanted).toBe(true);
    expect(ring.target.affixes.map((t) => t.affix)).toEqual(['Strength']);
  });

  it('ignores an unknown item type and the current one', () => {
    const s = withItem('Boots', ['Movement Speed']);
    expect(run(s, { type: 'setItemType', itemType: 'NoSuchType' })).toBe(s);
    expect(run(s, { type: 'setItemType', itemType: 'Boots' })).toBe(s);
  });
});

describe('assumptions and inventory', () => {
  it('sets legal assumption values and ignores illegal ones', () => {
    const s = initialState(gameIndex);
    expect(run(s, { type: 'setAssumption', id: 'families', value: false }).assumptions.families).toBe(false);
    expect(run(s, { type: 'setAssumption', id: 'chaoticDestination', value: 'differentCategory' }).assumptions.chaoticDestination).toBe('differentCategory');
    expect(run(s, { type: 'setAssumption', id: 'occultistOffer', value: 3 }).assumptions.occultistOffer).toBe(3);
    expect(run(s, { type: 'setAssumption', id: 'occultistOffer', value: 99 })).toBe(s);
    expect(run(s, { type: 'setAssumption', id: 'weights', value: 'bogus' as never })).toBe(s);
  });

  it('stores prism counts as non-negative integers or blank, for known prisms only', () => {
    const p = prismId("Adept's Tuning Prism");
    const s = initialState(gameIndex);
    expect(run(s, { type: 'setPrismCount', prism: p, count: 3 }).inventory[p]).toBe(3);
    expect(run(s, { type: 'setPrismCount', prism: p, count: -2 }).inventory[p]).toBe(0);
    expect(run(s, { type: 'setPrismCount', prism: p, count: 2.7 }).inventory[p]).toBe(2);
    expect(run(s, { type: 'setPrismCount', prism: p, count: 3 }, { type: 'setPrismCount', prism: p, count: null }).inventory[p]).toBeNull();
    expect(run(s, { type: 'setPrismCount', prism: 'nope', count: 1 })).toBe(s);
    expect(normalizeCount(Number.NaN)).toBeNull();
  });
});

describe('replaceItem, reportOutcome and reset', () => {
  it('replaces the item, sanitising it and the target against the new item type', () => {
    const s = withItem('Boots', ['Movement Speed'], ['Movement Speed', 'to War Cry']);
    const next = run(s, {
      type: 'replaceItem',
      item: item('Boots', ['Movement Speed+ga+ench', 'Strength+ench', 'Strength', 'Weapon Damage', 'Armor', 'Fire Resistance'], 'nonLegendary'),
    });
    expect(next.item.rows.map((r) => r.affix)).toEqual(['Movement Speed', 'Strength', 'Armor', 'Fire Resistance']);
    expect(next.item.rows.filter((r) => r.enchanted)).toHaveLength(1);
    expect(next.item.rarity).toBe('legendary');
    expect(next.target).toEqual(s.target);
    const ring = run(s, { type: 'replaceItem', item: item('Ring', ['Strength']) });
    expect(ring.item.itemType).toBe('Ring');
    expect(ring.target.affixes).toEqual([]);
    expect(run(s, { type: 'replaceItem', item: item('NoSuchType', []) })).toBe(s);
  });

  it('reports an outcome: replaces the item and uses one of the step’s prism (AC5)', () => {
    const adept = prismId("Adept's Tuning Prism");
    const other = prismId('Aggressive Tuning Prism');
    const s = { ...withItem('Boots', ['Movement Speed'], ['Movement Speed', 'Strength']), inventory: { ...initialState(gameIndex).inventory, [adept]: 2, [other]: 5 } };
    const after = item('Boots', ['Movement Speed', 'Strength']);
    const one = run(s, { type: 'reportOutcome', item: after, prism: adept });
    expect(one.item).toEqual(after);
    expect(one.target).toEqual(s.target);
    expect(one.inventory[adept]).toBe(1);
    expect(one.inventory[other]).toBe(5);
    // Never below zero.
    const zero = run(one, { type: 'reportOutcome', item: after, prism: adept }, { type: 'reportOutcome', item: after, prism: adept });
    expect(zero.inventory[adept]).toBe(0);
    // A blank count stays blank; no prism, or an unknown one, leaves the counts alone.
    const blank = run({ ...s, inventory: { ...s.inventory, [adept]: null } }, { type: 'reportOutcome', item: after, prism: adept });
    expect(blank.inventory[adept]).toBeNull();
    expect(blank.item).toEqual(after);
    expect(run(s, { type: 'reportOutcome', item: after, prism: null }).inventory).toEqual(s.inventory);
    expect(run(s, { type: 'reportOutcome', item: after, prism: 'no such prism' }).inventory).toEqual(s.inventory);
    // An unknown item type changes nothing, the count included.
    expect(run(s, { type: 'reportOutcome', item: item('NoSuchType', []), prism: adept })).toBe(s);
  });

  it('resets to the initial state', () => {
    const s = withItem('Ring', ['Strength'], ['Strength']);
    expect(run(s, { type: 'reset' })).toEqual(initialState(gameIndex));
  });
});
