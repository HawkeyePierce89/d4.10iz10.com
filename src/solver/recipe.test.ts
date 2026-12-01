import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import type { OperationId } from '../data/schema.ts';
import { ctxWith, item, prismId, target } from '../rules/testUtil.ts';
import type { ItemState, Target } from '../rules/types.ts';
import { buildContext, toAbstract, type AbstractContext, type AbstractState } from './abstract.ts';
import {
  evaluateRecipe,
  propagateRecipe,
  RecipeAnalyses,
  recipeShape,
  toRecipe,
  truncateRecipe,
  type RecipeEvaluation,
  type RecipeRejection,
  type RecipeStepSpec,
} from './recipe.ts';
import { CASES } from './regressionCases.ts';

const ALL_PRISMS = gameIndex.prisms.map((p) => p.id);
const AGGRESSIVE = 'Aggressive Tuning Prism';
const PROTECTOR = "Protector's Tuning Prism";
const PRAGMATIC = 'Pragmatic Tuning Prism';
const ADEPT = "Adept's Tuning Prism";

interface Setup {
  actx: AbstractContext;
  an: RecipeAnalyses;
  start: AbstractState;
  state: ItemState;
  tok: (...names: string[]) => number[];
}

function setup(state: ItemState, t: Target): Setup {
  const actx = buildContext(ctxWith(), state, t, ALL_PRISMS);
  const tok = (...names: string[]): number[] =>
    names.map((n) => {
      const id = actx.tokenOf.get(n);
      if (id === undefined) throw new Error(`no token for ${n}`);
      return id;
    });
  return { actx, an: new RecipeAnalyses(actx), start: toAbstract(actx, state), state, tok };
}

/** The id of the Cube recipe with the operation and prism (by name; null for none). */
function rid(operation: OperationId, prism: string | null): string {
  const id = prism === null ? null : prismId(prism);
  const r = gameIndex.data.recipes.find((x) => x.operation === operation && x.prism === id);
  if (r === undefined) throw new Error(`no ${operation} recipe with ${prism}`);
  return r.id;
}

function evaluated(s: Setup, specs: readonly RecipeStepSpec[]): RecipeEvaluation {
  const r = evaluateRecipe(s.an, s.start, specs);
  if (!r.admissible) throw new Error(`rejected: ${JSON.stringify(r.rejection)}`);
  return r.evaluation;
}

/** The product chain's rejection of `specs`; the incremental propagation the search builds on must reject it the same way. */
function rejection(s: Setup, specs: readonly RecipeStepSpec[]): RecipeRejection | null {
  const r = evaluateRecipe(s.an, s.start, specs);
  const p = propagateRecipe(s.an, s.start, specs);
  const found = r.admissible ? null : r.rejection;
  expect(p.admissible ? null : p.rejection).toEqual(found);
  return found;
}

function close(actual: number, expected: number, tol = 1e-9): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(expected)));
}

const OFFENSIVE = ['Critical Strike Chance', 'Critical Strike Damage Multiplier', 'Vulnerable Damage Multiplier'];

/** The player's ring (case 8): remove the four unwanted affixes, then adds with repairs and a lock. */
function ringRecipe(s: Setup): RecipeStepSpec[] {
  const offensive = s.tok(...OFFENSIVE);
  const focusedAggressive = rid('focusedReroll', AGGRESSIVE);
  const addAggressive = rid('addAffix', AGGRESSIVE);
  return [
    { kind: 'remove', recipe: rid('removeAffix', PROTECTOR), tokens: s.tok('Maximum Life', 'Life on Kill', 'Fire Resistance') },
    { kind: 'remove', recipe: rid('removeAffix', ADEPT), tokens: s.tok('Strength') },
    { kind: 'add', recipe: addAggressive, want: offensive, need: 1, repair: { kind: 'reroll', recipe: focusedAggressive } },
    { kind: 'lock', tokens: offensive },
    { kind: 'add', recipe: rid('addAffix', PRAGMATIC), want: s.tok('Cooldown Reduction'), need: 1, repair: { kind: 'reroll', recipe: rid('focusedReroll', PRAGMATIC) } },
    { kind: 'add', recipe: addAggressive, want: offensive, need: 2, repair: { kind: 'reroll', recipe: focusedAggressive } },
    { kind: 'add', recipe: addAggressive, want: offensive, need: 3, repair: { kind: 'reroll', recipe: focusedAggressive } },
  ];
}

/** Legendary pants (case 4): lock the kept Strength, then change in place with Chaotic Reroll. */
function pantsRecipe(s: Setup): RecipeStepSpec[] {
  const wanted = s.tok('Fury Regeneration', 'Armor', 'Resistance to All Elements');
  const chaotic = rid('chaoticReroll', null);
  const unwanted = s.tok('Maximum Life', 'Life on Kill', 'Healing Received');
  return [
    { kind: 'lock', tokens: s.tok('Strength') },
    { kind: 'change', recipe: chaotic, tokens: unwanted, want: wanted, need: 1, repair: null },
    { kind: 'change', recipe: chaotic, tokens: [], want: wanted, need: 2, repair: null },
    { kind: 'change', recipe: chaotic, tokens: [], want: wanted, need: 3, repair: null },
  ];
}

describe('recipe evaluation by hand', () => {
  const s = setup(CASES.rareRing.state, CASES.rareRing.target);
  const e = evaluated(s, ringRecipe(s));
  const [s1, s2, s3, s4, s5, s6, s7] = e.steps;

  it('removes the three Protector rows in three crafts, then Strength in one', () => {
    expect(s1?.count).toBe(3);
    close(s1?.operations ?? NaN, 3);
    expect(s1?.reachChance).toBe(1);
    expect(s2?.count).toBe(1);
    close(s2?.operations ?? NaN, 1);
  });

  it('adds the first offensive target in 11/3 crafts on average and locks it once', () => {
    // Aggressive pool on a bare ring: eight affixes of weight 100 and Strength at 300; three are wanted.
    close(s3?.operations ?? NaN, 11 / 3);
    expect(s3?.count).toBeNull();
    expect(s4?.count).toBe(1);
    close(s4?.operations ?? NaN, 1);
  });

  it('adds Cooldown Reduction in 3 and the second offensive target in 14.5/3 crafts on average', () => {
    close(s5?.operations ?? NaN, 3);
    // The locked target leaves 1000 of the pool (900 when the Critical Strike Damage family takes Damage Over Time with it).
    close(s6?.operations ?? NaN, 14.5 / 3);
  });

  it('gives the last step a 29/135 chance: its repair can reroll the second target', () => {
    close(e.successChance, 29 / 135);
    close(s7?.lossChance ?? NaN, 106 / 135);
    close(s7?.operations ?? NaN, 347 / 135);
    close(s7?.reachChance ?? NaN, 1);
    close(e.operations, 3 + 1 + 11 / 3 + 1 + 3 + 14.5 / 3 + 347 / 135);
  });

  it('marks a risk only on the step whose own craft can hit a kept row', () => {
    for (const f of [s1, s2, s3, s4, s5, s6]) {
      expect(f?.keptHits).toEqual([]);
      expect(f?.lossChance).toBe(0);
    }
    expect(s7?.keptHits).toEqual(s.tok(...OFFENSIVE).sort((a, b) => a - b));
  });

  it('cuts a printed recipe past the limit, counting the omitted steps', () => {
    const full = toRecipe(s.actx, s.state, ringRecipe(s), e);
    expect(full.steps).toHaveLength(7);
    expect(truncateRecipe(full, 7)).toBe(full);
    expect(truncateRecipe(full)).toBe(full);
    const cut = truncateRecipe(full, 5);
    expect(cut.steps).toEqual(full.steps.slice(0, 5));
    expect(cut.omittedSteps).toBe(2);
    expect(cut.goal).toEqual(full.goal);
    // Cutting a cut recipe adds to the count.
    expect(truncateRecipe(cut, 2).omittedSteps).toBe(5);
    // The shape is the full recipe's: the solve takes it before the cut.
    expect(recipeShape(cut)).not.toEqual(recipeShape(full));
  });

  it('prints the steps with the starting names, the aims and the repairs', () => {
    const recipe = toRecipe(s.actx, s.state, ringRecipe(s), e);
    const [r1, r2, r3, r4, , , r7] = recipe.steps;
    expect(recipe.goal).toEqual(CASES.rareRing.target.affixes);
    expect(recipe.omittedSteps).toBe(0);
    expect(r1).toMatchObject({ kind: 'remove', craft: { operation: 'removeAffix', prism: prismId(PROTECTOR) }, want: null, repair: null, count: 3, risk: null });
    expect(r1?.appliesTo).toEqual({ named: ['Maximum Life', 'Life on Kill', 'Fire Resistance'], leftover: false, locked: false });
    expect(r2?.appliesTo).toEqual({ named: ['Strength'], leftover: false, locked: false });
    expect(r3).toMatchObject({ kind: 'add', want: { affixes: OFFENSIVE, need: 1 }, repair: { kind: 'reroll', craft: { operation: 'focusedReroll', prism: prismId(AGGRESSIVE) } } });
    // The repair can reroll a Strength rolled again after the starting one was removed: a leftover, not the starting row.
    expect(r3?.appliesTo).toEqual({ named: [], leftover: true, locked: false });
    expect(r4).toMatchObject({ kind: 'lock', craft: null, want: { affixes: OFFENSIVE, need: 1 }, count: 1 });
    close(r3?.expectedTries ?? NaN, 11 / 3);
    expect(r7?.risk?.affixes).toEqual(OFFENSIVE);
    close(r7?.risk?.lossChance ?? NaN, 106 / 135);
  });
});

describe('repairs and the Occultist by hand', () => {
  it('a removeAndAdd repair removes the miss and adds again: 1 + 2·(8/3) crafts', () => {
    const s = setup(CASES.rareRing.state, CASES.rareRing.target);
    const base = ringRecipe(s);
    const specs: RecipeStepSpec[] = [
      ...base.slice(0, 2),
      { kind: 'add', recipe: rid('addAffix', AGGRESSIVE), want: s.tok(...OFFENSIVE), need: 1, repair: { kind: 'removeAndAdd', recipe: rid('removeAffix', AGGRESSIVE) } },
      ...base.slice(3),
    ];
    const e = evaluated(s, specs);
    close(e.steps[2]?.operations ?? NaN, 1 + 2 * (8 / 3));
    expect(e.steps[2]?.count).toBeNull();
    close(e.successChance, 29 / 135);
    const p = propagateRecipe(s.an, s.start, specs);
    if (!p.admissible) throw new Error('rejected');
    close(p.recipe.steps[2]?.operations ?? NaN, 1 + 2 * (8 / 3));
    const recipe = toRecipe(s.actx, s.state, specs, e);
    expect(recipe.steps[2]?.repair).toEqual({ kind: 'removeAndAdd', craft: { recipe: rid('removeAffix', AGGRESSIVE), operation: 'removeAffix', prism: prismId(AGGRESSIVE) } });
  });

  it('an enchant of an unlocked row and of the locked row: one enchant, until the aim is offered', () => {
    const t = target('Critical Strike Chance');
    const live = setup(item('Ring', ['Strength']), t);
    const into = live.tok('Critical Strike Chance')[0] as number;
    const e = evaluated(live, [{ kind: 'enchant', row: live.tok('Strength'), into }]);
    expect(e.successChance).toBe(1);
    expect(e.steps[0]?.count).toBe(1);
    expect(e.steps[0]?.operations).toBeGreaterThan(1);
    expect(e.materials.occultist).toBeCloseTo(e.operations, 12);
    expect(toRecipe(live.actx, live.state, [{ kind: 'enchant', row: live.tok('Strength'), into }], e).steps[0]?.appliesTo).toEqual({
      named: ['Strength'],
      leftover: false,
      locked: false,
    });

    const locked = setup(item('Ring', ['Strength+ench']), t);
    const specs: RecipeStepSpec[] = [{ kind: 'enchant', row: 'locked', into }];
    const f = evaluated(locked, specs);
    close(f.operations, e.operations);
    expect(toRecipe(locked.actx, locked.state, specs, f).steps[0]).toMatchObject({
      kind: 'enchant',
      craft: null,
      appliesTo: { named: ['Strength'], leftover: false, locked: true },
      want: { affixes: ['Critical Strike Chance'], need: 1 },
      risk: null,
    });
  });

  it('names only the rows a step can act on when the locked row shares a token with an unlocked one', () => {
    const t = target('Critical Strike Chance');
    const s = setup(item('Ring', ['All Damage Multiplier+ench', 'Fire Damage Multiplier']), t);
    const [shared, other] = s.tok('All Damage Multiplier', 'Fire Damage Multiplier');
    expect(shared).toBe(other);
    const into = s.tok('Critical Strike Chance')[0] as number;
    const specs: RecipeStepSpec[] = [
      { kind: 'remove', recipe: rid('removeAffix', AGGRESSIVE), tokens: [shared as number] },
      { kind: 'enchant', row: 'locked', into },
    ];
    const [remove, enchant] = toRecipe(s.actx, s.state, specs, evaluated(s, specs)).steps;
    // The Cube skips the locked row: the removal acts on the unlocked one only.
    expect(remove?.appliesTo).toEqual({ named: ['Fire Damage Multiplier'], leftover: false, locked: false });
    // The enchant acts on the locked row only, which still holds its starting affix.
    expect(enchant?.appliesTo).toEqual({ named: ['All Damage Multiplier'], leftover: false, locked: true });
  });
});

describe('recipe invariants', () => {
  const ring = setup(CASES.rareRing.state, CASES.rareRing.target);
  const pants = setup(CASES.pants.state, CASES.pants.target);
  const recipes: [string, Setup, RecipeStepSpec[]][] = [
    ['ring', ring, ringRecipe(ring)],
    ['legendary pants', pants, pantsRecipe(pants)],
  ];

  it.each(recipes)('%s: step risks sum to 1 − success, step operations to the recipe’s', (_, s, specs) => {
    const e = evaluated(s, specs);
    close(
      e.steps.reduce((acc, f) => acc + f.lossChance, 0),
      1 - e.successChance,
    );
    close(
      e.steps.reduce((acc, f) => acc + f.operations, 0),
      e.operations,
    );
    close(
      e.steps.reduce((acc, f) => acc + f.prisms, 0),
      e.prisms,
    );
  });

  it.each(recipes)('%s: incremental propagation equals the product chain', (_, s, specs) => {
    const e = evaluated(s, specs);
    const p = propagateRecipe(s.an, s.start, specs);
    if (!p.admissible) throw new Error('rejected');
    const r = p.recipe;
    close(r.successChance, e.successChance);
    close(r.operations, e.operations);
    close(r.prisms, e.prisms);
    expect(Object.keys(r.materials).sort()).toEqual(Object.keys(e.materials).sort());
    for (const [k, v] of Object.entries(e.materials)) close(r.materials[k] ?? NaN, v);
    e.steps.forEach((f, k) => {
      const g = r.steps[k];
      close(g?.reach ?? NaN, f.reachChance);
      close(g?.operations ?? NaN, f.operations);
      close(g?.fail ?? NaN, f.lossChance);
      expect(g?.keptHits).toEqual(f.keptHits);
    });
  });

  it('changes Legendary pants in place: no risk while the kept row is locked, then risks on the changes', () => {
    const e = evaluated(pants, pantsRecipe(pants));
    const [lock, first, second, third] = e.steps;
    expect(lock?.count).toBe(1);
    close(lock?.operations ?? NaN, 1);
    expect(first?.keptHits).toEqual([]);
    expect(first?.lossChance).toBe(0);
    close(first?.reachChance ?? NaN, 1);
    expect(second?.keptHits.length).toBeGreaterThan(0);
    expect(third?.keptHits.length).toBeGreaterThan(0);
    expect(e.successChance).toBeGreaterThan(0);
    expect(e.successChance).toBeLessThan(1);
    const recipe = toRecipe(pants.actx, pants.state, pantsRecipe(pants), e);
    expect(recipe.steps[1]?.appliesTo).toEqual({ named: ['Maximum Life', 'Life on Kill', 'Healing Received'], leftover: true, locked: false });
    expect(recipe.steps[1]?.repair).toBeNull();
    // Later changes can still meet a starting row the first change left alone, or a rolled one.
    expect(recipe.steps[2]?.appliesTo).toEqual({ named: ['Maximum Life', 'Life on Kill', 'Healing Received'], leftover: true, locked: false });
    for (const step of recipe.steps.slice(2)) expect(step.risk?.affixes.every((a) => ['Fury Regeneration', 'Armor', 'Resistance to All Elements'].includes(a))).toBe(true);
  });

  it('evaluates a recipe from the goal as done', () => {
    const s = setup(item('Ring', ['Critical Strike Chance']), target('Critical Strike Chance'));
    const e = evaluated(s, []);
    expect(e.successChance).toBe(1);
    expect(e.operations).toBe(0);
  });
});

describe('inadmissible recipes', () => {
  it('rejects an illegal action: Remove Affix on a Legendary item', () => {
    const s = setup(CASES.pants.state, CASES.pants.target);
    expect(rejection(s, [{ kind: 'remove', recipe: rid('removeAffix', PROTECTOR), tokens: s.tok('Maximum Life') }])).toEqual({ kind: 'illegal', step: 0 });
  });

  it('rejects a lock with no row to keep, and one with two', () => {
    const ring = setup(CASES.rareRing.state, CASES.rareRing.target);
    expect(rejection(ring, [{ kind: 'lock', tokens: ring.tok('Critical Strike Chance') }])).toEqual({ kind: 'illegal', step: 0 });
    const two = setup(item('Ring', ['Critical Strike Chance', 'Vulnerable Damage Multiplier', 'Strength']), CASES.rareRing.target);
    expect(rejection(two, [{ kind: 'lock', tokens: two.tok('Critical Strike Chance', 'Vulnerable Damage Multiplier') }])).toEqual({ kind: 'ambiguous', step: 0 });
  });

  it('rejects an enchant with two candidate rows', () => {
    const s = setup(item('Ring', ['Strength', 'Attack Speed']), target('Critical Strike Chance', 'Cooldown Reduction'));
    expect(rejection(s, [{ kind: 'enchant', row: s.tok('Strength', 'Attack Speed'), into: s.tok('Critical Strike Chance')[0] as number }])).toEqual({
      kind: 'ambiguous',
      step: 0,
    });
    expect(rejection(s, [{ kind: 'enchant', row: 'locked', into: s.tok('Critical Strike Chance')[0] as number }])).toEqual({ kind: 'illegal', step: 0 });
  });

  it('rejects a loop that never ends: a focused reroll that cannot roll its aim', () => {
    const s = setup(item('Ring', ['Strength', 'Attack Speed']), target('Cooldown Reduction', 'Lucky Hit Chance'));
    const focused = rid('focusedReroll', AGGRESSIVE);
    expect(rejection(s, [{ kind: 'change', recipe: focused, tokens: s.tok('Strength'), want: s.tok('Cooldown Reduction'), need: 1, repair: null }])).toEqual({
      kind: 'nonTerminating',
      step: 0,
    });
    const p = propagateRecipe(s.an, s.start, [{ kind: 'change', recipe: focused, tokens: s.tok('Strength'), want: s.tok('Cooldown Reduction'), need: 1, repair: null }]);
    expect(p.admissible ? null : p.rejection).toEqual({ kind: 'nonTerminating', step: 0 });
  });

  it('rejects a recipe that ends short of the goal', () => {
    const s = setup(CASES.rareRing.state, CASES.rareRing.target);
    const specs = ringRecipe(s).slice(0, 1);
    expect(rejection(s, specs)).toEqual({ kind: 'nonGoalEnd', step: 1 });
    const p = propagateRecipe(s.an, s.start, specs);
    expect(p.admissible ? null : p.rejection).toEqual({ kind: 'nonGoalEnd', step: 1 });
  });

  it('throws for a malformed step: a removal recipe as a change, or an aim that is not wanted', () => {
    const s = setup(CASES.rareRing.state, CASES.rareRing.target);
    expect(() => evaluateRecipe(s.an, s.start, [{ kind: 'change', recipe: rid('removeAffix', null), tokens: [], want: s.tok('Cooldown Reduction'), need: 1, repair: null }])).toThrow(
      /not focusedReroll or chaoticReroll/,
    );
    expect(() => evaluateRecipe(s.an, s.start, [{ kind: 'lock', tokens: s.tok('Strength') }])).toThrow(/not a target token/);
  });
});
