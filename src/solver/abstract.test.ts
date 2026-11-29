import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import { analyzeAction, enumerateActions, groupedOfferChance, groupedOfferChances, offerChance, type Action, type ActionAnalysis } from '../rules/actions.ts';
import { ASSUMPTIONS, ASSUMPTION_IDS } from '../rules/assumptions.ts';
import { isGoalMet } from '../rules/target.ts';
import { ctxWith, item, prismId, target } from '../rules/testUtil.ts';
import { MAX_ROWS, type Assumptions, type ItemState, type Row, type Target } from '../rules/types.ts';
import { makeRng, type Rng } from '../test/prng.ts';
import {
  abstractActionByKey,
  actionKey,
  buildContext,
  decodeStateCode,
  enumerateAbstractActions,
  isAbstractGoal,
  stateCode,
  stateCodeBits,
  stateKey,
  toAbstract,
  toConcreteAction,
  type AbstractAction,
  type AbstractContext,
  type AbstractState,
  type RowRef,
} from './abstract.ts';

const ALL_PRISMS = gameIndex.prisms.map((p) => p.id);

/** The abstract action a concrete action carries out on a concrete state: the inverse of `toConcreteAction`, to check it. */
function toAbstractAction(actx: AbstractContext, state: ItemState, action: Action): AbstractAction {
  if (action.kind === 'cube') {
    const recipe = actx.rules.index.data.recipes.find((r) => r.id === action.recipe);
    if (recipe === undefined) throw new Error(`unknown recipe ${action.recipe}`);
    return { kind: 'cube', recipe };
  }
  const row = state.rows[action.row];
  if (row === undefined) throw new Error(`no row ${action.row}`);
  const p = actx.protectedRows.findIndex((x) => x.row.affix === row.affix && x.row.ga === row.ga && x.row.manualProtect === row.manualProtect);
  const token = actx.tokenOf.get(row.affix);
  if (token === undefined) throw new Error(`affix ${row.affix} is not legal on ${actx.itemType}`);
  const ref: RowRef = p >= 0 ? { kind: 'protected', index: p } : { kind: 'live', token, enchanted: row.enchanted };
  if (action.affix === row.affix) return { kind: 'occultist', row: ref, into: 'keep' };
  const into = actx.tokenOf.get(action.affix);
  if (into === undefined) throw new Error(`affix ${action.affix} is not legal on ${actx.itemType}`);
  return { kind: 'occultist', row: ref, into };
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

function context(state: ItemState, t: Target, overrides: Partial<Assumptions> = {}, prisms: readonly string[] = ALL_PRISMS): AbstractContext {
  return buildContext(ctxWith(overrides), state, t, prisms);
}

// --- Random cases -----------------------------------------------------------

function randomAssumptions(rng: Rng): Assumptions {
  const result: Record<string, unknown> = {};
  for (const id of ASSUMPTION_IDS) {
    const choices: readonly { value: unknown }[] = ASSUMPTIONS[id].choices;
    result[id] = rng.pick(choices).value;
  }
  return result as unknown as Assumptions;
}

function randomCase(rng: Rng): { state: ItemState; target: Target; assumptions: Assumptions } {
  const itemType = rng.pick(gameIndex.itemTypes).id;
  const legal = gameIndex.legalAffixes(itemType).map((a) => a.name);
  const affixes = rng.sample(legal, rng.int(0, 4));
  const enchantedAt = affixes.length > 0 && rng.chance(0.4) ? rng.int(0, affixes.length - 1) : -1;
  const rows: Row[] = affixes.map((affix, i) => ({ affix, ga: rng.chance(0.3), enchanted: i === enchantedAt, manualProtect: rng.chance(0.15) }));
  const rarity = rows.length >= 4 || rng.chance(0.3) ? 'legendary' : 'nonLegendary';
  const pool = [...new Set([...rng.sample(affixes, rng.int(0, affixes.length)), ...rng.sample(legal, 3)])];
  const chosen = rng.sample(pool, rng.int(1, 3));
  const t: Target = { affixes: chosen.map((a) => ({ affix: a, ga: rows.some((r) => r.affix === a && r.ga) && rng.chance(0.5) })) };
  return { state: { itemType, rarity, rows }, target: t, assumptions: randomAssumptions(rng) };
}

// --- Equivalence of possibility sets ----------------------------------------

const outcomeKey = (actx: AbstractContext, s: ItemState): string => {
  const a = toAbstract(actx, s);
  return a === null ? 'fail' : stateKey(a);
};

function concreteGroups(actx: AbstractContext, state: ItemState): Map<string, ActionAnalysis[]> {
  const groups = new Map<string, ActionAnalysis[]>();
  for (const c of enumerateActions(actx.rules, state, actx.target)) {
    if (c.prism !== null && !actx.prisms.has(c.prism)) continue;
    const key = actionKey(toAbstractAction(actx, state, c.action));
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return groups;
}

/** Asserts that abstract and concrete actions agree on the state; returns how many actions were compared. */
function checkEquivalence(actx: AbstractContext, state: ItemState): number {
  const abs = must(toAbstract(actx, state));
  expect(isAbstractGoal(actx, abs)).toBe(isGoalMet(state, actx.target) && actx.gaEntriesMet);
  const abstract = new Map(enumerateAbstractActions(actx, abs).map((a) => [actionKey(a.action), a]));
  const concrete = concreteGroups(actx, state);
  expect([...abstract.keys()].sort()).toEqual([...concrete.keys()].sort());
  for (const [key, a] of abstract) {
    const group = must(concrete.get(key));
    const absOutcomes = new Set(a.outcomes.filter((o) => o.probability > 0).map((o) => (o.next === null ? 'fail' : stateKey(o.next))));
    const conOutcomes = new Set(group.flatMap((c) => c.outcomes.filter((o) => o.probability > 0).map((o) => outcomeKey(actx, o.state))));
    expect([...absOutcomes].sort(), key).toEqual([...conOutcomes].sort());
    for (const c of group) {
      expect(c.safe, key).toBe(a.safe);
      expect(c.readyHits.length > 0, key).toBe(a.readyHits.length > 0);
      expect(c.protectedHits.length > 0, key).toBe(a.protectedHits.length > 0);
    }
    expect(a.outcomes.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(1, 9);
  }
  return abstract.size;
}

describe('junk classes and tokens', () => {
  const boots = item('Boots', ['Strength+ga', 'Cold Resistance']);
  const actx = context(boots, target('Strength+ga', 'Movement Speed'));

  it('keeps each target affix as its own token and puts every other legal affix in exactly one junk class', () => {
    const legal = gameIndex.legalAffixes('Boots');
    expect(actx.tokenOf.size).toBe(legal.length);
    expect(actx.tokens.reduce((n, t) => n + t.capacity, 0)).toBe(legal.length);
    const targets = actx.tokens.filter((t) => t.kind === 'target').map((t) => t.label);
    expect(targets).toEqual(['Strength', 'Movement Speed']);
  });

  it('groups junk affixes by prism set, family and category', () => {
    for (const t of actx.tokens.filter((x) => x.kind === 'junk')) {
      for (const m of t.members) {
        const v = must(gameIndex.variantFor('Boots', m));
        expect(v.family).toBe(t.family);
        expect(v.category).toBe(t.category);
        expect([...v.prisms].sort()).toEqual([...t.prisms].sort());
      }
    }
    const resist = actx.tokens[must(actx.tokenOf.get('Cold Resistance'))];
    expect(resist?.members).toContain('Fire Resistance');
    expect(resist?.members).not.toContain('Resistance to All Elements');
    expect(resist?.capacity).toBe(6);
  });

  it('sums member weights, or counts members under uniform weights', () => {
    const resist = must(actx.tokens[must(actx.tokenOf.get('Cold Resistance'))]);
    expect(resist.weight).toBe(6 * 66);
    const uniform = context(boots, target('Strength+ga'), { weights: 'uniform' });
    expect(uniform.tokens[must(uniform.tokenOf.get('Cold Resistance'))]?.weight).toBe(6);
  });

  it('takes the GA target rows and the hand-marked rows as protected', () => {
    const s = item('Boots', ['Strength+ga', 'Armor+prot', 'Maximum Life+ga']);
    const c = context(s, target('Strength+ga', 'Movement Speed'));
    expect(c.protectedRows.map((p) => p.row.affix)).toEqual(['Strength', 'Armor']);
    expect(c.gaEntriesMet).toBe(true);
    expect(context(s, target('Movement Speed+ga')).gaEntriesMet).toBe(false);
  });

  it('lists only the recipes whose prism is available', () => {
    const adept = prismId("Adept's Tuning Prism");
    const c = context(boots, target('Strength+ga'), {}, [adept]);
    expect(c.recipes.every((r) => r.prism === null || r.prism === adept)).toBe(true);
    const s = must(toAbstract(c, boots));
    for (const a of enumerateAbstractActions(c, s)) expect(a.prism === null || a.prism === adept).toBe(true);
  });
});

describe('concrete to abstract state', () => {
  it('maps live rows to tokens and records the Occultist slot', () => {
    const s = item('Boots', ['Strength+ga', 'Cold Resistance+ench', 'Movement Speed', 'Fire Resistance']);
    const actx = context(s, target('Strength+ga', 'Movement Speed'));
    const a = must(toAbstract(actx, s));
    expect(a.legendary).toBe(true);
    expect(a.protectedSlot).toBeNull();
    expect(a.enchanted).toBe(actx.tokenOf.get('Cold Resistance'));
    expect(a.live).toEqual([actx.tokenOf.get('Movement Speed'), actx.tokenOf.get('Fire Resistance')].sort((x, y) => (x ?? 0) - (y ?? 0)));
  });

  it('records an enchanted protected row as the slot', () => {
    const s = item('Boots', ['Strength+ga+ench', 'Armor']);
    const actx = context(s, target('Strength+ga'));
    expect(must(toAbstract(actx, s)).protectedSlot).toBe(0);
  });

  it('gives the same abstract state for members of the same class', () => {
    const t = target('Strength+ga');
    const a = item('Boots', ['Strength+ga', 'Cold Resistance']);
    const b = item('Boots', ['Strength+ga', 'Poison Resistance']);
    const actx = context(a, t);
    expect(stateKey(must(toAbstract(actx, a)))).toBe(stateKey(must(toAbstract(actx, b))));
  });

  it('returns null once a protected row has changed', () => {
    const s = item('Boots', ['Strength+ga', 'Armor+prot']);
    const actx = context(s, target('Strength+ga'));
    expect(toAbstract(actx, item('Boots', ['Strength', 'Armor+prot']))).toBeNull();
    expect(toAbstract(actx, item('Boots', ['Strength+ga', 'Armor']))).toBeNull();
    expect(toAbstract(actx, item('Boots', ['Strength+ga']))).toBeNull();
  });

  it('rejects a state of another item type', () => {
    const s = item('Boots', ['Strength']);
    const actx = context(s, target('Strength'));
    expect(() => toAbstract(actx, item('Helm', ['Strength']))).toThrow(/item type/);
  });
});

describe('possibility sets of abstract and concrete actions', () => {
  it('agree on random concrete states and along random walks from them', () => {
    const rng = makeRng(20261128);
    let compared = 0;
    for (let n = 0; n < 60; n++) {
      const c = randomCase(rng);
      const prisms = rng.chance(0.3) ? rng.sample(ALL_PRISMS, rng.int(0, ALL_PRISMS.length)) : ALL_PRISMS;
      const actx = buildContext({ index: gameIndex, assumptions: c.assumptions }, c.state, c.target, prisms);
      let state = c.state;
      for (let step = 0; step < 5; step++) {
        compared += checkEquivalence(actx, state);
        const moves = enumerateActions(actx.rules, state, actx.target)
          .filter((a) => a.prism === null || actx.prisms.has(a.prism))
          .flatMap((a) => a.outcomes.filter((o) => toAbstract(actx, o.state) !== null));
        if (moves.length === 0) break;
        state = rng.pick(moves).state;
      }
    }
    expect(compared).toBeGreaterThan(1000);
  });

  it('gives the concrete probabilities exactly when no junk class is in use', () => {
    const s = item('Boots', ['Strength+ga', 'Movement Speed']);
    const actx = context(s, target('Strength+ga', 'Movement Speed', 'Maximum Life'));
    const abs = must(toAbstract(actx, s));
    const concrete = concreteGroups(actx, s);
    for (const a of enumerateAbstractActions(actx, abs)) {
      if (a.action.kind !== 'cube') continue;
      const [c] = must(concrete.get(actionKey(a.action)));
      const byKey = (pairs: [string, number][]): Map<string, number> => {
        const m = new Map<string, number>();
        for (const [k, p] of pairs) m.set(k, (m.get(k) ?? 0) + p);
        return m;
      };
      const absP = byKey(a.outcomes.map((o) => [o.next === null ? 'fail' : stateKey(o.next), o.probability]));
      const conP = byKey(must(c).outcomes.map((o) => [outcomeKey(actx, o.state), o.probability]));
      for (const [k, p] of conP) expect(absP.get(k) ?? 0).toBeCloseTo(p, 12);
    }
  });
});

describe('abstract to concrete action', () => {
  it('maps every abstract action to a legal concrete action that maps back to it', () => {
    const rng = makeRng(7);
    let checked = 0;
    for (let n = 0; n < 40; n++) {
      const c = randomCase(rng);
      const actx = buildContext({ index: gameIndex, assumptions: c.assumptions }, c.state, c.target, ALL_PRISMS);
      const abs = must(toAbstract(actx, c.state));
      for (const a of enumerateAbstractActions(actx, abs)) {
        const concrete = toConcreteAction(actx, c.state, a.action);
        expect(analyzeAction(actx.rules, c.state, actx.target, concrete), actionKey(a.action)).not.toBeNull();
        expect(actionKey(toAbstractAction(actx, c.state, concrete))).toBe(actionKey(a.action));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('enchants into the heaviest member of a junk class', () => {
    const s = item('Boots', ['Strength+ga', 'Armor']);
    const actx = context(s, target('Strength+ga'));
    const abs = must(toAbstract(actx, s));
    const life = must(actx.tokenOf.get('Maximum Life'));
    const a = must(enumerateAbstractActions(actx, abs).find((x) => x.action.kind === 'occultist' && x.action.row.kind === 'live' && x.action.into === life));
    // Armor, Dodge Chance and Maximum Life share a class; Armor is taken, Maximum Life weighs most.
    expect(life).toBe(actx.tokenOf.get('Dodge Chance'));
    const concrete = toConcreteAction(actx, s, a.action);
    expect(concrete).toEqual({ kind: 'occultist', row: 1, affix: 'Maximum Life' });
  });

  it('rejects a mapping with no matching concrete row', () => {
    const s = item('Boots', ['Strength+ga', 'Armor']);
    const actx = context(s, target('Strength+ga'));
    const ms = must(actx.tokenOf.get('Movement Speed'));
    expect(() => toConcreteAction(actx, s, { kind: 'occultist', row: { kind: 'live', token: ms, enchanted: false }, into: 'keep' })).toThrow(/no concrete row/);
  });
});

describe('grouped Occultist offer chance', () => {
  it('equals the rules offer chance when every group has one member', () => {
    const rng = makeRng(3);
    for (let n = 0; n < 50; n++) {
      const weights = Array.from({ length: rng.int(1, 8) }, () => rng.int(1, 300));
      const at = rng.int(0, weights.length - 1);
      const k = rng.int(1, 3);
      expect(groupedOfferChance(weights.map(() => 1), weights, at, k)).toBeCloseTo(offerChance(weights, at, k), 12);
    }
  });

  it('counts any member of the group as a hit', () => {
    // Two of four equal members are wanted; two draws miss both with chance 1/6.
    expect(groupedOfferChance([2, 2], [1, 1], 0, 2)).toBeCloseTo(5 / 6, 12);
    expect(groupedOfferChance([2, 1], [1, 1], 0, 3)).toBe(1);
    expect(groupedOfferChance([0, 3], [1, 1], 0, 2)).toBe(0);
  });

  it('gives the same chance for every group when the offer is shared', () => {
    const rng = makeRng(31);
    for (let n = 0; n < 50; n++) {
      const counts = Array.from({ length: rng.int(1, 7) }, () => rng.int(0, 3));
      const weights = counts.map(() => rng.int(1, 200));
      const k = rng.int(0, 4);
      const shared = groupedOfferChances(counts, weights, k);
      counts.forEach((_, at) => expect(shared(at)).toBe(groupedOfferChance(counts, weights, at, k)));
    }
  });
});

describe('numeric state codes', () => {
  function randomState(rng: Rng, tokens: number, protectedRows: number): AbstractState {
    const enchanted = rng.chance(0.3) ? rng.int(0, tokens - 1) : null;
    const slot = enchanted === null && protectedRows > 0 && rng.chance(0.3) ? rng.int(0, protectedRows - 1) : null;
    const room = MAX_ROWS - protectedRows - (enchanted === null ? 0 : 1);
    const live = Array.from({ length: rng.int(0, Math.max(0, room)) }, () => rng.int(0, tokens - 1)).sort((a, b) => a - b);
    return { legendary: rng.chance(0.5), protectedSlot: slot, enchanted, live };
  }

  it('round-trip and never collide on random states', () => {
    const rng = makeRng(2026);
    for (const tokens of [1, 2, 3, 16, 40, 255, 511]) {
      const actx = { tokens: Array.from({ length: tokens }) } as unknown as AbstractContext;
      const bits = stateCodeBits(actx);
      const byCode = new Map<number, string>();
      for (let n = 0; n < 3000; n++) {
        const s = randomState(rng, tokens, rng.int(0, 3));
        const code = stateCode(s, bits);
        expect(Number.isSafeInteger(code)).toBe(true);
        expect(decodeStateCode(code, bits)).toEqual(s);
        const key = stateKey(s);
        const seen = byCode.get(code);
        if (seen !== undefined) expect(seen).toBe(key);
        else byCode.set(code, key);
      }
      // Distinct states got distinct codes: as many codes as state keys.
      expect(new Set(byCode.values()).size).toBe(byCode.size);
    }
  });

  it('round-trip on the states of a real exploration', () => {
    const state = item('Ring', ['Critical Strike Chance', 'Strength+ga']);
    const actx = context(state, target('Strength+ga', 'Critical Strike Chance', 'Maximum Life'));
    const bits = stateCodeBits(actx);
    const start = must(toAbstract(actx, state));
    const codes = new Set<number>();
    for (const a of enumerateAbstractActions(actx, start)) {
      for (const o of a.outcomes) {
        if (o.next === null) continue;
        expect(decodeStateCode(stateCode(o.next, bits), bits)).toEqual(o.next);
        codes.add(stateCode(o.next, bits));
      }
    }
    expect(codes.size).toBeGreaterThan(1);
  });

  it('refuse a context with too many tokens for a safe integer', () => {
    expect(() => stateCodeBits({ tokens: Array.from({ length: 512 }) } as unknown as AbstractContext)).toThrow(/do not fit/);
  });
});

describe('one abstract action by its key', () => {
  it.each([
    ['magic boots', item('Boots', ['Movement Speed+ga', 'Life Regeneration']), target('Movement Speed', 'Strength', 'Fury Regeneration', 'to War Cry')],
    ['enchanted axe', item('Axe2H', ['Weapon Damage+ga', 'Maximum Life+ga+ench', 'Strength']), target('Weapon Damage+ga', 'Maximum Life+ga', 'Critical Strike Damage Multiplier')],
    ['legendary pants', item('Legs', ['Strength', 'Maximum Life', 'Life on Kill', 'Healing Received']), target('Strength', 'Fury Regeneration', 'Armor', 'Resistance to All Elements')],
    ['empty amulet', item('Amulet', []), target('Critical Strike Chance', 'Vulnerable Damage Multiplier')],
  ] as const)('equals every enumerated action of the state: %s', (_name, state, t) => {
    const actx = buildContext(ctxWith(), state, t, ALL_PRISMS);
    const s = toAbstract(actx, state);
    if (s === null) throw new Error('no state');
    const all = enumerateAbstractActions(actx, s);
    expect(all.length).toBeGreaterThan(0);
    for (const a of all) expect(abstractActionByKey(actx, s, actionKey(a.action))).toEqual(a);
  });

  it('is null for a key the state has no legal action for', () => {
    const state = item('Axe2H', ['Weapon Damage+ga', 'Maximum Life+ga+ench', 'Strength']);
    const actx = buildContext(ctxWith(), state, target('Weapon Damage+ga', 'Maximum Life+ga'), ALL_PRISMS);
    const s = toAbstract(actx, state);
    if (s === null) throw new Error('no state');
    const strength = actx.tokenOf.get('Strength') ?? -1;
    expect(abstractActionByKey(actx, s, 'c:no such recipe')).toBeNull();
    // The Occultist slot is taken: no other row can be enchanted.
    expect(abstractActionByKey(actx, s, `o:l${strength}:keep`)).toBeNull();
    expect(abstractActionByKey(actx, s, 'o:l999:keep')).toBeNull();
    expect(abstractActionByKey(actx, s, 'o:p1:x')).toBeNull();
    expect(abstractActionByKey(actx, s, 'x:p1:keep')).toBeNull();
  });
});
