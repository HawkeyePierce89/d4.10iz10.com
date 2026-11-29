import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import type { RecipeData } from '../data/schema.ts';
import {
  analyzeAction,
  cubeSourceRows,
  drawPool,
  enumerateActions,
  occultistCandidates,
  occultistKeptRow,
  occultistNotOffered,
  occultistOfferChance,
  offerChance,
  recipeAccepts,
  type ActionAnalysis,
  type CubeAction,
} from './actions.ts';
import { ctxWith, item, prismId, target } from './testUtil.ts';
import type { ItemState, Target } from './types.ts';

const ADEPT = prismId("Adept's Tuning Prism");
const AGGRESSIVE = prismId('Aggressive Tuning Prism');
const PROTECTOR = prismId("Protector's Tuning Prism");
const CHROMATIC = prismId('Chromatic Tuning Prism');
const RESOURCEFUL = prismId('Resourceful Tuning Prism');
const PRAGMATIC = prismId('Pragmatic Tuning Prism');

const NO_TARGET: Target = { affixes: [] };

function recipe(operation: CubeAction['operation'], prism: string | null): RecipeData {
  const r = gameIndex.data.recipes.find((x) => x.operation === operation && x.prism === prism);
  if (r === undefined) throw new Error(`no ${operation} recipe for ${prism ?? 'no prism'}`);
  return r;
}

function cube(operation: CubeAction['operation'], prism: string | null): CubeAction {
  return { kind: 'cube', operation, recipe: recipe(operation, prism).id, prism };
}

function analyze(state: ItemState, operation: CubeAction['operation'], prism: string | null, t: Target = NO_TARGET, ctx = ctxWith()): ActionAnalysis | null {
  return analyzeAction(ctx, state, t, cube(operation, prism));
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

const probSum = (a: ActionAnalysis): number => a.outcomes.reduce((s, o) => s + o.probability, 0);
const rolled = (a: ActionAnalysis): string[] => [...new Set(a.outcomes.map((o) => o.affix ?? '-'))].sort();
const rowsOf = (s: ItemState): string[] => s.rows.map((r) => r.affix);

// Boots with one row per prism group; Cold Resistance matches two prisms.
const BOOTS = item('Boots', ['Strength', 'to War Cry', 'Maximum Life']);

describe('rarity gates', () => {
  it('a non-Legendary item accepts every recipe', () => {
    for (const r of gameIndex.data.recipes) expect(recipeAccepts(r, 'nonLegendary')).toBe(true);
  });

  it('a Legendary item accepts Add Affix and both rerolls but no Remove Affix', () => {
    for (const r of gameIndex.data.recipes) expect(recipeAccepts(r, 'legendary')).toBe(r.operation !== 'removeAffix');
  });

  it('every Remove Affix recipe is offered on a non-Legendary item and none on a Legendary one', () => {
    const removes = (s: ItemState): number => enumerateActions(ctxWith(), s, NO_TARGET).filter((a) => a.action.kind === 'cube' && a.action.operation === 'removeAffix').length;
    const rare = item('Boots', ['Strength', 'Maximum Life', 'Cold Resistance', 'Movement Speed'], 'nonLegendary');
    expect(removes(rare)).toBeGreaterThan(0);
    const legendary = item('Boots', ['Strength', 'Maximum Life', 'Cold Resistance', 'Movement Speed']);
    expect(removes(legendary)).toBe(0);
    expect(analyze(legendary, 'removeAffix', null)).toBeNull();
    expect(analyze(legendary, 'focusedReroll', PROTECTOR)).not.toBeNull();
    expect(analyze(legendary, 'chaoticReroll', null)).not.toBeNull();
  });

  it('a Legendary item with a free row can still take Add Affix', () => {
    const s = item('Boots', ['Strength', 'Maximum Life'], 'legendary');
    const a = must(analyze(s, 'addAffix', null));
    expect(a.outcomes.every((o) => o.state.rarity === 'legendary')).toBe(true);
  });
});

describe('Add Affix', () => {
  it('needs a free row, touches no row, and makes the item Legendary on its fourth affix', () => {
    const a = must(analyze(BOOTS, 'addAffix', null));
    expect(a.sourceRows).toEqual([]);
    expect(a.safe).toBe(true);
    expect(a.protectedHits).toEqual([]);
    for (const o of a.outcomes) {
      expect(o.sourceRow).toBeNull();
      expect(o.state.rows).toHaveLength(4);
      expect(o.state.rarity).toBe('legendary');
      expect(rowsOf(o.state).slice(0, 3)).toEqual(rowsOf(BOOTS));
      expect(o.state.rows[3]?.ga).toBe(false);
    }
    expect(probSum(a)).toBeCloseTo(1, 12);
    expect(analyze(item('Boots', ['Strength', 'Maximum Life', 'Armor', 'Movement Speed']), 'addAffix', null)).toBeNull();
  });

  it('a third affix leaves the item non-Legendary', () => {
    const a = must(analyze(item('Boots', ['Strength', 'Armor']), 'addAffix', ADEPT));
    expect(a.outcomes.every((o) => o.state.rarity === 'nonLegendary')).toBe(true);
  });

  it('draws from the prism pool by weight, without affixes already on the item', () => {
    const a = must(analyze(item('Boots', ['Maximum Life']), 'addAffix', ADEPT));
    // Adept's on Boots: Strength 300 and five skill ranks of 25.
    expect(rolled(a)).toEqual(['Strength', 'to Brawling Skills', 'to Charge', 'to Kick', 'to Leap', 'to War Cry']);
    expect(must(a.outcomes.find((o) => o.affix === 'Strength')).probability).toBeCloseTo(300 / 425, 12);
    expect(a.assumptions).toContain('weights');
    expect(a.prism).toBe(ADEPT);

    const taken = must(analyze(item('Boots', ['Strength']), 'addAffix', ADEPT, NO_TARGET, ctxWith({ families: false })));
    expect(rolled(taken)).not.toContain('Strength');
  });

  it('uniform weights make every member equally likely', () => {
    const a = must(analyze(item('Boots', ['Maximum Life']), 'addAffix', ADEPT, NO_TARGET, ctxWith({ weights: 'uniform' })));
    for (const o of a.outcomes) expect(o.probability).toBeCloseTo(1 / 6, 12);
  });

  it('with an empty pool the recipe is not offered', () => {
    // Fury Regeneration is the whole Resourceful pool on Boots.
    expect(analyze(item('Boots', ['Fury Regeneration']), 'addAffix', RESOURCEFUL)).toBeNull();
  });
});

describe('source rows and prism filtering with overlaps', () => {
  // Strength: Aggressive + Adept's. Cold Resistance: Protector's + Chromatic.
  const s = item('Boots', ['Strength', 'to War Cry', 'Maximum Life', 'Cold Resistance'], 'nonLegendary');

  it('picks the rows the prism selects, counting an affix under each prism that matches it', () => {
    const ctx = ctxWith();
    expect(cubeSourceRows(ctx, s, ADEPT)).toEqual([0, 1]);
    expect(cubeSourceRows(ctx, s, AGGRESSIVE)).toEqual([0]);
    expect(cubeSourceRows(ctx, s, PROTECTOR)).toEqual([2, 3]);
    expect(cubeSourceRows(ctx, s, CHROMATIC)).toEqual([3]);
    expect(cubeSourceRows(ctx, s, RESOURCEFUL)).toEqual([]);
    expect(cubeSourceRows(ctx, s, null)).toEqual([0, 1, 2, 3]);
  });

  it('a recipe whose prism selects no row is not offered', () => {
    expect(analyze(s, 'removeAffix', RESOURCEFUL)).toBeNull();
    expect(analyze(s, 'focusedReroll', RESOURCEFUL)).toBeNull();
    expect(analyze(s, 'chaoticReroll', PRAGMATIC)).toBeNull();
  });

  it('Remove Affix picks the source row uniformly', () => {
    const a = must(analyze(s, 'removeAffix', PROTECTOR));
    expect(a.sourceRows).toEqual([2, 3]);
    expect(a.outcomes.map((o) => [o.sourceRow, o.affix, o.probability])).toEqual([
      [2, null, 0.5],
      [3, null, 0.5],
    ]);
    expect(rowsOf(must(a.outcomes[0]).state)).toEqual(['Strength', 'to War Cry', 'Cold Resistance']);
    expect(a.assumptions).toContain('sourceRowProbability');
    expect(must(analyze(s, 'removeAffix', CHROMATIC)).assumptions).not.toContain('sourceRowProbability');
  });

  it('the enchanted row is skipped by every Cube operation', () => {
    const e = item('Boots', ['Strength+ench', 'to War Cry', 'Maximum Life'], 'nonLegendary');
    expect(cubeSourceRows(ctxWith(), e, ADEPT)).toEqual([1]);
    expect(cubeSourceRows(ctxWith(), e, AGGRESSIVE)).toEqual([]);
    expect(cubeSourceRows(ctxWith(), e, null)).toEqual([1, 2]);
    for (const a of enumerateActions(ctxWith(), e, NO_TARGET)) {
      if (a.action.kind === 'cube') expect(a.sourceRows).not.toContain(0);
      for (const o of a.outcomes) if (a.action.kind === 'cube') expect(o.state.rows.find((r) => r.affix === 'Strength')?.enchanted).toBe(true);
    }
  });
});

describe('Focused Reroll', () => {
  it('rerolls within the same prism pool and may return the same affix', () => {
    const a = must(analyze(item('Boots', ['Strength', 'Maximum Life']), 'focusedReroll', ADEPT, NO_TARGET, ctxWith({ families: false })));
    expect(a.sourceRows).toEqual([0]);
    expect(rolled(a)).toEqual(['Strength', 'to Brawling Skills', 'to Charge', 'to Kick', 'to Leap', 'to War Cry']);
    expect(must(a.outcomes.find((o) => o.affix === 'Strength')).probability).toBeCloseTo(300 / 425, 12);
    expect(probSum(a)).toBeCloseTo(1, 12);
  });

  it('a reroll that hits a GA row loses the GA, even when the same affix returns', () => {
    const a = must(analyze(item('Boots', ['Strength+ga', 'Maximum Life']), 'focusedReroll', ADEPT));
    const same = must(a.outcomes.find((o) => o.affix === 'Strength'));
    expect(same.state.rows[0]).toEqual({ affix: 'Strength', ga: false, enchanted: false, manualProtect: false });
    expect(a.outcomes.every((o) => o.state.rows.every((r) => !r.ga))).toBe(true);
  });

  it('no operation creates a GA', () => {
    const s = item('Boots', ['Strength', 'Maximum Life', 'Armor'], 'nonLegendary');
    for (const a of enumerateActions(ctxWith(), s, NO_TARGET)) for (const o of a.outcomes) expect(o.state.rows.some((r) => r.ga)).toBe(false);
  });
});

describe('family exclusion', () => {
  // Strength and every skill rank on Boots are in different families; the
  // skill ranks all share one family.
  const s = item('Boots', ['Strength', 'to War Cry'], 'nonLegendary');

  it('on: a reroll cannot bring in a second affix of a family already on the item', () => {
    const a = must(analyze(s, 'focusedReroll', ADEPT));
    const fromStrength = a.outcomes.filter((o) => o.sourceRow === 0).map((o) => o.affix);
    expect(fromStrength).toEqual(['Strength']);
    // Rerolling the skill rank itself frees its family.
    const fromWarCry = a.outcomes.filter((o) => o.sourceRow === 1).map((o) => o.affix).sort();
    expect(fromWarCry).toEqual(['to Brawling Skills', 'to Charge', 'to Kick', 'to Leap', 'to War Cry']);
    expect(a.assumptions).toContain('families');
  });

  it('off: affixes of the same family can coexist', () => {
    const a = must(analyze(s, 'focusedReroll', ADEPT, NO_TARGET, ctxWith({ families: false })));
    const fromStrength = a.outcomes.filter((o) => o.sourceRow === 0).map((o) => o.affix).sort();
    expect(fromStrength).toEqual(['Strength', 'to Brawling Skills', 'to Charge', 'to Kick', 'to Leap']);
    expect(a.assumptions).not.toContain('families');
  });

  it('applies to Add Affix pools', () => {
    const on = drawPool(ctxWith(), s, ADEPT, null);
    expect(on.members).toEqual([]);
    expect(on.familyExcluded).toBe(true);
    const off = drawPool(ctxWith({ families: false }), s, ADEPT, null);
    expect(off.members.map((m) => m.name).sort()).toEqual(['to Brawling Skills', 'to Charge', 'to Kick', 'to Leap']);
    expect(off.familyExcluded).toBe(false);
    expect(analyze(s, 'addAffix', ADEPT)).toBeNull();
  });

  it('never produces a duplicate affix', () => {
    const states = [s, BOOTS, item('Ring', ['Strength', 'Fire Resistance', 'Critical Strike Chance'])];
    for (const families of [true, false]) {
      for (const st of states) {
        for (const a of enumerateActions(ctxWith({ families }), st, NO_TARGET)) {
          for (const o of a.outcomes) expect(new Set(rowsOf(o.state)).size).toBe(o.state.rows.length);
        }
      }
    }
  });
});

describe('Chaotic Reroll', () => {
  const s = item('Boots', ['Strength', 'Maximum Life'], 'nonLegendary');

  it('data: the new affix can be any legal affix, the current one included', () => {
    const a = must(analyze(s, 'chaoticReroll', AGGRESSIVE));
    expect(a.sourceRows).toEqual([0]);
    const legal = gameIndex.legalAffixes('Boots').map((x) => x.name).filter((n) => n !== 'Maximum Life');
    expect(rolled(a)).toEqual([...legal].sort());
    expect(a.assumptions).toContain('chaoticDestination');
    expect(probSum(a)).toBeCloseTo(1, 12);
  });

  it('differentCategory: only affixes of another category', () => {
    const a = must(analyze(s, 'chaoticReroll', AGGRESSIVE, NO_TARGET, ctxWith({ chaoticDestination: 'differentCategory' })));
    const cat = (n: string): number | undefined => gameIndex.variantFor('Boots', n)?.category;
    expect(rolled(a)).not.toContain('Strength');
    for (const o of a.outcomes) expect(cat(must(o.affix))).not.toBe(cat('Strength'));
    expect(probSum(a)).toBeCloseTo(1, 12);
  });

  it('without a prism any non-enchanted row is the source', () => {
    const a = must(analyze(s, 'chaoticReroll', null));
    expect(a.sourceRows).toEqual([0, 1]);
    expect(a.outcomes.filter((o) => o.sourceRow === 1).reduce((n, o) => n + o.probability, 0)).toBeCloseTo(0.5, 12);
  });
});

describe('safety, protected rows and ready rows', () => {
  const t = target('Strength+ga', 'Maximum Life');
  const s = item('Boots', ['Strength+ga', 'Maximum Life', 'Armor'], 'nonLegendary');

  it('an action whose source set holds a protected row is not safe', () => {
    const a = must(analyze(s, 'chaoticReroll', null, t));
    expect(a.safe).toBe(false);
    expect(a.protectedHits).toEqual([{ row: 0, chance: 1 / 3 }]);
    // The protected GA row is reported once, as protected.
    expect(a.readyHits).toEqual([{ row: 1, chance: 1 / 3 }]);
  });

  it('an action that avoids protected rows is safe but can still hit a ready row', () => {
    const a = must(analyze(s, 'removeAffix', PROTECTOR, t));
    expect(a.sourceRows).toEqual([1, 2]);
    expect(a.safe).toBe(true);
    expect(a.readyHits).toEqual([{ row: 1, chance: 0.5 }]);
  });

  it('manual protection makes a row protected without making it ready', () => {
    const m = item('Boots', ['Strength+ga', 'Maximum Life', 'Armor+prot'], 'nonLegendary');
    const a = must(analyze(m, 'removeAffix', PROTECTOR, t));
    expect(a.safe).toBe(false);
    expect(a.protectedHits).toEqual([{ row: 2, chance: 0.5 }]);
    expect(a.readyHits).toEqual([{ row: 1, chance: 0.5 }]);
  });

  it('worstCase reports every possible row hit as certain', () => {
    const a = must(analyze(s, 'removeAffix', PROTECTOR, t, ctxWith({ sourceRowProbability: 'worstCase' })));
    expect(a.readyHits).toEqual([{ row: 1, chance: 1 }]);
    expect(probSum(a)).toBeCloseTo(1, 12);
  });
});

describe('Occultist', () => {
  const s = item('Boots', ['Strength+ga', 'Maximum Life', 'Armor'], 'nonLegendary');
  const occ = (st: ItemState, r: number, affix: string, t: Target = NO_TARGET, ctx = ctxWith()): ActionAnalysis | null =>
    analyzeAction(ctx, st, t, { kind: 'occultist', row: r, affix });

  it('can enchant any row while the slot is free', () => {
    const rows = new Set(enumerateActions(ctxWith(), s, NO_TARGET).flatMap((a) => (a.action.kind === 'occultist' ? [a.action.row] : [])));
    expect([...rows]).toEqual([0, 1, 2]);
  });

  it('the slot is single and permanent: once a row is enchanted only that row can be enchanted', () => {
    const e = item('Boots', ['Strength', 'Maximum Life+ench', 'Armor'], 'nonLegendary');
    const rows = new Set(enumerateActions(ctxWith(), e, NO_TARGET).flatMap((a) => (a.action.kind === 'occultist' ? [a.action.row] : [])));
    expect([...rows]).toEqual([1]);
    expect(occ(e, 0, 'Strength')).toBeNull();
    expect(occ(e, 2, 'Movement Speed')).toBeNull();
    const again = must(occ(e, 1, 'Movement Speed'));
    expect(must(again.outcomes[0]).state.rows[1]).toEqual({ affix: 'Movement Speed', ga: false, enchanted: true, manualProtect: false });
  });

  it('keep locks the row, keeps its GA and is safe on a protected row', () => {
    const t = target('Strength+ga');
    const a = must(occ(s, 0, 'Strength', t));
    expect(a.safe).toBe(true);
    expect(a.protectedHits).toEqual([]);
    expect(a.expectedOperations).toBe(1);
    expect(a.outcomes).toHaveLength(1);
    const next = must(a.outcomes[0]).state;
    expect(next.rows[0]).toEqual({ affix: 'Strength', ga: true, enchanted: true, manualProtect: false });
    // Locked: the Cube now skips it.
    expect(cubeSourceRows(ctxWith(), next, AGGRESSIVE)).toEqual([]);
  });

  it('replacing a GA row drops the GA and is not safe on a protected row', () => {
    const t = target('Strength+ga');
    const a = must(occ(s, 0, 'Movement Speed', t));
    expect(a.safe).toBe(false);
    expect(a.protectedHits).toEqual([{ row: 0, chance: 1 }]);
    expect(must(a.outcomes[0]).state.rows[0]).toEqual({ affix: 'Movement Speed', ga: false, enchanted: true, manualProtect: false });
    expect(a.assumptions).toEqual(expect.arrayContaining(['occultistOffer', 'weights']));
  });

  it('offers only affixes legal for the row: not on the other rows, not of a family already there', () => {
    const f = item('Boots', ['Strength', 'to War Cry', 'Maximum Life'], 'nonLegendary');
    const names = occultistCandidates(ctxWith(), f, 0).members.map((m) => m.name);
    expect(names).not.toContain('Strength');
    expect(names).not.toContain('Maximum Life');
    expect(names).not.toContain('to Charge');
    expect(occ(f, 0, 'to Charge')).toBeNull();
    expect(occultistCandidates(ctxWith({ families: false }), f, 0).members.map((m) => m.name)).toContain('to Charge');
    // Replacing the skill rank frees its family.
    expect(occultistCandidates(ctxWith(), f, 1).members.map((m) => m.name)).toContain('to Charge');
  });

  it('costs the expected number of enchants under the offer assumption', () => {
    const f = item('Boots', ['Strength', 'Maximum Life', 'Armor'], 'nonLegendary');
    const pool = occultistCandidates(ctxWith(), f, 0);
    const at = pool.members.findIndex((m) => m.name === 'to War Cry');
    const k2 = must(occ(f, 0, 'to War Cry'));
    expect(k2.expectedOperations).toBeCloseTo(1 / offerChance(pool.members.map((m) => m.weight), at, 2), 9);
    const k1 = must(occ(f, 0, 'to War Cry', NO_TARGET, ctxWith({ occultistOffer: 1 })));
    expect(k1.expectedOperations).toBeCloseTo(pool.total / 25, 9);
    expect(k1.expectedOperations).toBeGreaterThan(k2.expectedOperations);
    const k3 = must(occ(f, 0, 'to War Cry', NO_TARGET, ctxWith({ occultistOffer: 3 })));
    expect(k3.expectedOperations).toBeLessThan(k2.expectedOperations);
  });

  it('"not offered": the row keeps its affix and GA and takes the slot (AC6)', () => {
    const missed = must(occultistNotOffered(s, 0, 0.75));
    expect(missed.offered).toBe(false);
    expect(missed.probability).toBe(0.75);
    expect(missed.sourceRow).toBe(0);
    expect(missed.affix).toBe('Strength');
    expect(missed.state.rows).toEqual([{ ...must(s.rows[0]), enchanted: true }, ...s.rows.slice(1)]);
    expect(missed.state.rarity).toBe(s.rarity);
    // The same item as a keep, which is unchanged.
    expect(missed.state).toEqual(must(must(occ(s, 0, 'Strength')).outcomes[0]).state);
    expect(occultistKeptRow(s, 0)).toEqual(missed.state);
    // The slot is now taken: the Occultist can enchant only that row, and the Cube skips it.
    const rows = new Set(enumerateActions(ctxWith(), missed.state, NO_TARGET).flatMap((a) => (a.action.kind === 'occultist' ? [a.action.row] : [])));
    expect([...rows]).toEqual([0]);
    expect(cubeSourceRows(ctxWith(), missed.state, null)).toEqual([1, 2]);
  });

  it('"not offered" is null where the Occultist cannot enchant', () => {
    const e = item('Boots', ['Strength', 'Maximum Life+ench', 'Armor'], 'nonLegendary');
    expect(occultistNotOffered(e, 0, 0.5)).toBeNull();
    expect(occultistNotOffered(s, 5, 0.5)).toBeNull();
    expect(occultistKeptRow(e, 2)).toBeNull();
    // On the row that holds the slot, nothing changes.
    expect(must(occultistNotOffered(e, 1, 0.5)).state).toEqual(e);
  });

  it('gives the offer chance of one enchant: the inverse of the expected enchants', () => {
    const f = item('Boots', ['Strength', 'Maximum Life', 'Armor'], 'nonLegendary');
    const pool = occultistCandidates(ctxWith(), f, 0);
    const at = pool.members.findIndex((m) => m.name === 'to War Cry');
    const p = must(occultistOfferChance(ctxWith(), f, 0, 'to War Cry'));
    expect(p).toBe(offerChance(pool.members.map((m) => m.weight), at, 2));
    expect(must(occ(f, 0, 'to War Cry')).expectedOperations).toBe(1 / p);
    // Keeping is not an offer, and neither is an affix the row cannot take.
    expect(occultistOfferChance(ctxWith(), f, 0, 'Strength')).toBeNull();
    expect(occultistOfferChance(ctxWith(), f, 0, 'Maximum Life')).toBeNull();
  });
});

describe('offerChance', () => {
  it('matches the closed forms', () => {
    expect(offerChance([1, 1, 1, 1], 0, 1)).toBeCloseTo(0.25, 12);
    expect(offerChance([1, 1, 1, 1], 0, 2)).toBeCloseTo(0.5, 12);
    expect(offerChance([1, 1, 1, 1], 0, 3)).toBeCloseTo(0.75, 12);
    // Target weight 2 of 2+1+1, two draws: 1/2 + (1/4)(2/3) + (1/4)(2/3).
    expect(offerChance([2, 1, 1], 0, 2)).toBeCloseTo(0.5 + 1 / 3, 12);
    expect(offerChance([2, 1], 1, 2)).toBe(1);
    expect(offerChance([2, 1], 5, 1)).toBe(0);
    expect(offerChance([2, 1], 0, 0)).toBe(0);
  });
});

describe('enumerateActions', () => {
  it('lists each Cube recipe at most once and every outcome distribution sums to 1', () => {
    const s = item('Ring', ['Strength', 'Fire Resistance', 'Critical Strike Chance'], 'nonLegendary');
    const all = enumerateActions(ctxWith(), s, NO_TARGET);
    const recipes = all.flatMap((a) => (a.action.kind === 'cube' ? [a.action.recipe] : []));
    expect(new Set(recipes).size).toBe(recipes.length);
    for (const a of all) expect(probSum(a)).toBeCloseTo(1, 9);
    // The same result comes from analysing each listed action on its own.
    for (const a of all.slice(0, 30)) expect(analyzeAction(ctxWith(), s, NO_TARGET, a.action)).toEqual(a);
  });

  it('rejects an action that does not match the data', () => {
    expect(analyzeAction(ctxWith(), BOOTS, NO_TARGET, { kind: 'cube', operation: 'addAffix', recipe: 'nope', prism: null })).toBeNull();
    const add = cube('addAffix', null);
    expect(analyzeAction(ctxWith(), BOOTS, NO_TARGET, { ...add, operation: 'removeAffix' })).toBeNull();
    expect(analyzeAction(ctxWith(), BOOTS, NO_TARGET, { kind: 'occultist', row: 7, affix: 'Armor' })).toBeNull();
  });

  it('an empty item can only take Add Affix', () => {
    const empty = item('Helm', []);
    const ops = new Set(enumerateActions(ctxWith(), empty, NO_TARGET).map((a) => (a.action.kind === 'cube' ? a.action.operation : 'occultist')));
    expect([...ops]).toEqual(['addAffix']);
  });
});
