// The ticket's solver regressions 1–8, built from the project owner's real
// items, under the kept-row model: a row whose affix is in the target is
// kept, from the start or from the step that rolls it, and a safe step never
// changes a kept row. Route-wide assertions inspect the printed recipe:
// every step (the full recipe, with its repairs), its risk marks, and the
// rules layer's analysis of the recipe's first action on the concrete item.
//
// Expected verdicts, each justified where the case is tested:
// - cases 1, 2 (Adept's at hand) and 6: safe;
// - case 2 (no Adept's): safe if you farm Adept's. π* is safe at hand (add
//   an affix, then enchant the new row into Strength), but no straight
//   recipe is: an add needs a fixed repair for a miss, and every repair at
//   hand can hit a kept row. The result names π* (`reference`);
// - case 2 with another row enchanted and no Adept's: safe if you farm
//   Adept's (π* is not safe at hand either);
// - case 3: impossible;
// - cases 4 and 5: risky (both were safe under the previous model, which let
//   a safe step hit a target affix obtained along the way, with a warning);
// - case 7: impossible under families, and not rejected on that ground with
//   the assumption off;
// - case 8: risky (a non-Legendary ring with four unwanted affixes; the
//   fourth affix does not make an item Legendary, so Remove Affix works on
//   it);
// - the strip test: still safe.

import { describe, expect, it } from 'vitest';
import { gameIndex } from '../data/gameData.ts';
import type { OperationId } from '../data/schema.ts';
import { analyzeAction, occultistOfferChance, type Action, type ActionAnalysis, type RulesContext } from '../rules/actions.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { classifyRows } from '../rules/classify.ts';
import { item, target } from '../rules/testUtil.ts';
import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { CASES, NO_PRISMS, PRISM, type RegressionCase } from './regressionCases.ts';
import { solve } from './solve.ts';
import type { Recipe, RecipeCraft, RecipeStep, SolveResult } from './types.ts';

const CTX: RulesContext = { index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS };

const memo = new Map<string, SolveResult>();

/** Solve a case once per assumption set; dependence is checked only where a test needs it. */
function run(c: RegressionCase, overrides: Partial<Assumptions> = {}, checkDependence = false): SolveResult {
  const key = `${c.name}|${JSON.stringify(overrides)}|${checkDependence}`;
  let r = memo.get(key);
  if (r === undefined) {
    r = solve(c.state, c.target, { ...DEFAULT_ASSUMPTIONS, ...overrides }, c.inventory, { checkDependence });
    memo.set(key, r);
  }
  return r;
}

/** The rules-layer analysis of a Cube recipe on the current item. */
function analyzeRecipe(state: ItemState, t: Target, operation: OperationId, prism: string | null): ActionAnalysis {
  const recipe = gameIndex.data.recipes.find((r) => r.operation === operation && r.prism === prism);
  if (recipe === undefined) throw new Error(`no ${operation} recipe with prism ${prism}`);
  const a = analyzeAction({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, state, t, { kind: 'cube', operation, recipe: recipe.id, prism });
  if (a === null) throw new Error(`${operation} with ${prism} is not legal on the item`);
  return a;
}

function cubeOf(craft: RecipeCraft | null | undefined): { operation: OperationId; prism: string | null } | null {
  return craft === null || craft === undefined ? null : { operation: craft.operation, prism: craft.prism };
}

/** The printed recipe, which must be whole (nothing left out by the cap). */
function fullRecipe(r: SolveResult): Recipe {
  const recipe = r.recipe;
  if (recipe === null) throw new Error('no recipe');
  expect(recipe.omittedSteps).toBe(0);
  return recipe;
}

/** Every craft of the recipe, each step's own and its repair's. */
function crafts(recipe: Recipe): RecipeCraft[] {
  return recipe.steps.flatMap((s) => [s.craft, s.repair?.craft ?? null].filter((c): c is RecipeCraft => c !== null));
}

/**
 * The recipe's first action on the starting item, analysed by the rules
 * layer: the first step's craft, or for an enchant the Occultist enchant of
 * the starting row it names into its first wanted affix.
 */
function startAction(r: SolveResult, state: ItemState, t: Target): { step: RecipeStep; analysis: ActionAnalysis } {
  const step = fullRecipe(r).steps[0];
  if (step === undefined) throw new Error('an empty recipe');
  let action: Action;
  if (step.craft !== null) action = { kind: 'cube', ...step.craft };
  else {
    const affix = step.appliesTo.named[0];
    const row = state.rows.findIndex((x) => x.affix === affix && !x.enchanted);
    const into = step.want?.affixes[0];
    if (step.kind !== 'enchant' || row < 0 || into === undefined) throw new Error('the first step names no starting row to enchant');
    action = { kind: 'occultist', row, affix: into };
  }
  const analysis = analyzeAction(CTX, state, t, action);
  if (analysis === null) throw new Error('the recipe names an illegal action on the starting item');
  return { step, analysis };
}

/**
 * Criterion 2: the printed recipe of a risky result marks the steps that can
 * change a kept row; returns, per affix such a step can hit, the summed loss
 * chance of the steps naming it. Each mark names target affixes, with a
 * positive loss chance, and the steps' loss chances add up to the route's.
 */
function keptRowHits(r: SolveResult, t: Target): Map<string, number> {
  const recipe = fullRecipe(r);
  const loss = recipe.steps.reduce((sum, s) => sum + (s.risk?.lossChance ?? 0), 0);
  expect(loss).toBeGreaterThan(0);
  expect(loss).toBeCloseTo(1 - r.successChance, 6);
  const hits = new Map<string, number>();
  for (const s of recipe.steps) {
    if (s.risk === null) continue;
    expect(s.risk.affixes.length).toBeGreaterThan(0);
    expect(s.risk.lossChance).toBeGreaterThan(0);
    for (const affix of s.risk.affixes) {
      expect(t.affixes).toContain(affix);
      hits.set(affix, (hits.get(affix) ?? 0) + s.risk.lossChance);
    }
  }
  return hits;
}

describe('regression 1: magic boots, Movement Speed (kept) and Life Regeneration', () => {
  const c = CASES.boots;

  // Safe: Movement Speed is the only kept row, and Remove Affix with
  // Protector's matches Life Regeneration alone; the other three target
  // affixes are then added, which touches no existing row.
  it('is safe and starts with Remove Affix with Protector’s', () => {
    const r = run(c);
    expect(r.verdict).toBe('safe');
    const first = startAction(r, c.state, c.target);
    expect(first.step).toMatchObject({ kind: 'remove', craft: { operation: 'removeAffix', prism: PRISM.protector }, appliesTo: { named: ['Life Regeneration'] }, count: 1 });
    expect(first.analysis.safe).toBe(true);
    expect(first.analysis.sourceRows).toEqual([1]);
  });

  it('reports Remove Affix with Pragmatic as able to hit the kept row', () => {
    const a = analyzeRecipe(c.state, c.target, 'removeAffix', PRISM.pragmatic);
    expect(a.safe).toBe(false);
    expect(a.keptHits.map((h) => h.row)).toEqual([0]);
    expect(c.state.rows[0]).toMatchObject({ affix: 'Movement Speed' });
  });

  it('never uses the Pragmatic prism anywhere on the recipe', () => {
    const recipe = fullRecipe(run(c));
    expect(recipe.steps.length).toBeGreaterThan(1);
    for (const craft of crafts(recipe)) expect(craft.prism).not.toBe(PRISM.pragmatic);
    for (const s of recipe.steps) expect(s.risk).toBeNull();
  });
});

describe('regression 2: rare two-handed axe with three kept rows, plus Strength', () => {
  // Safe with Adept's: the three target rows are kept and the fourth affix
  // is added with Adept's, whose pool on the axe is Strength alone, so the
  // add never misses and its repair is never needed.
  it('adds Strength with Adept’s when Adept’s prisms are at hand', () => {
    const r = run(CASES.axe);
    expect(r.verdict).toBe('safe');
    const recipe = fullRecipe(r);
    expect(recipe.steps.map((s) => [s.kind, cubeOf(s.craft), s.want])).toEqual([['add', { operation: 'addAffix', prism: PRISM.adept }, { affixes: ['Strength'], need: 1 }]]);
    expect(recipe.steps[0]).toMatchObject({ count: 1, expectedTries: 1 });
    expect(r.materials?.byPrism).toEqual({ [PRISM.adept]: 1 });
    expect(r.reference).toBeNull();
  });

  // Without Adept's, π* is safe at hand: add an affix, then enchant the new
  // row into Strength at the Occultist when the add missed. A straight recipe
  // cannot say that: an add carries one fixed repair for a miss, and every
  // reroll or removal at hand can hit a kept row. So the recipe is safe only
  // with Adept's farmed, and the result names π*'s safe route beside it.
  it('with zero Adept’s prisms, is safe if you farm Adept’s, and names the safe route π* has at hand', () => {
    const r = run(CASES.axeNoAdept);
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual([PRISM.adept]);
    expect(fullRecipe(r).steps.map((s) => cubeOf(s.craft))).toEqual([{ operation: 'addAffix', prism: PRISM.adept }]);
    expect(r.reference).toEqual({ verdict: 'safe', successChance: 1 });
    // The at-hand recipe is risky: its add misses into a reroll that can hit a kept row.
    const alt = r.alternative;
    if (alt === null) throw new Error('no at-hand alternative');
    expect(alt.successChance).toBeCloseTo(2 / 3, 9);
    expect(alt.recipe.steps.some((s) => s.risk !== null)).toBe(true);
  });

  for (const c of [CASES.axe, CASES.axeNoAdept]) {
    it(`never needs a reroll or a removal (${c.name})`, () => {
      const recipe = fullRecipe(run(c));
      for (const step of recipe.steps) expect(['focusedReroll', 'chaoticReroll', 'removeAffix']).not.toContain(step.craft?.operation);
      // An add's repair is printed with it, but the Adept's add never misses: done once on every route.
      for (const step of recipe.steps) expect(step.count).toBe(1);
      for (const step of recipe.steps) expect(step.risk).toBeNull();
    });
  }

  it('reports Focused Reroll, Chaotic Reroll and Remove Affix with Aggressive as able to hit two kept rows', () => {
    const c = CASES.axe;
    for (const operation of ['focusedReroll', 'chaoticReroll', 'removeAffix'] as const) {
      const a = analyzeRecipe(c.state, c.target, operation, PRISM.aggressive);
      expect(a.safe).toBe(false);
      expect(a.keptHits.map((h) => h.row)).toEqual([0, 2]);
      for (const h of a.keptHits) expect(c.target.affixes).toContain(c.state.rows[h.row]?.affix);
    }
  });

  // Not safe: the slot is on Maximum Life, so the Occultist cannot turn an
  // added row into Strength, and an add without Adept's may miss it; every
  // reroll or removal of the miss can hit a kept row.
  it('calls no route safe when another row is already enchanted and there are no Adept’s prisms', () => {
    const r = run(CASES.axeEnchantedNoAdept);
    expect(r.verdict).not.toBe('safe');
    // The site names the prism to farm rather than switching to a riskier route.
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm).toEqual([PRISM.adept]);
    // The at-hand alternative is risky: it can lose a kept row.
    expect(r.alternative).not.toBeNull();
    expect(r.alternative?.successChance).toBeLessThan(1);
    expect(r.alternative?.recipe.steps.some((s) => s.risk !== null)).toBe(true);
    // π* is not safe at hand either, so there is no safe route to name.
    expect(r.reference).toBeNull();
    // With Adept's at hand the same item is safe again.
    expect(run({ ...CASES.axeEnchantedNoAdept, name: '2 enchanted, Adept’s at hand', inventory: {} }).verdict).toBe('safe');
  });
});

describe('regression 3: rare amulet with Resource Generation in the target', () => {
  // Impossible: settled by the target check before any route is searched.
  it('is impossible and names Resource Generation as not legal on an amulet', () => {
    const r = run(CASES.amulet);
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([{ kind: 'notLegal', affix: 'Resource Generation', itemType: 'Amulet' }]);
    expect(r.recipe).toBeNull();
  });
});

describe('regression 4: legendary pants', () => {
  const c = CASES.pants;

  // Risky (safe under the previous model). Strength is kept from the start and
  // the pants are full, so every change is a reroll or an Occultist enchant.
  // Only one row can be enchanted; the other target affixes come from
  // rerolls, and a reroll whose source set can hold a target affix obtained
  // earlier is not safe now.
  it('is risky', () => {
    const r = run(c);
    expect(r.verdict).toBe('risky');
    expect(r.successChance).toBeGreaterThan(0);
    expect(r.successChance).toBeLessThan(1);
    // The risk is a kept row being changed somewhere on the route: a risk mark names it.
    expect(r.recipe?.steps.some((s) => s.risk !== null && s.risk.lossChance > 0 && s.risk.affixes.length > 0)).toBe(true);
  });

  // Criterion 2: the previous model called this safe; its best recipe now has
  // steps that can change Strength, kept from the start, and target affixes
  // the recipe rolled earlier (also kept).
  it('has a best route with steps that can change Strength and target affixes obtained earlier', () => {
    const r = run(c);
    const hits = keptRowHits(r, c.target);
    expect(hits.get('Strength')).toBeGreaterThan(0);
    const obtained = [...hits.keys()].filter((affix) => !c.state.rows.some((row) => row.affix === affix));
    expect(obtained.length).toBeGreaterThan(0);
  });

  it('never proposes Remove Affix or Add Affix', () => {
    for (const craft of crafts(fullRecipe(run(c)))) expect(['removeAffix', 'addAffix']).not.toContain(craft.operation);
  });

  it('reports Focused Reroll with Protector’s as able to hit either of the two Protector’s rows', () => {
    const a = analyzeRecipe(c.state, c.target, 'focusedReroll', PRISM.protector);
    expect(a.sourceRows).toEqual([1, 2]);
    expect(a.sourceRows.map((i) => c.state.rows[i]?.affix)).toEqual(['Maximum Life', 'Life on Kill']);
    for (const i of a.sourceRows) {
      const chance = a.outcomes.filter((o) => o.sourceRow === i).reduce((n, o) => n + o.probability, 0);
      expect(chance).toBeCloseTo(0.5, 12);
    }
  });

  it('recommends a first step that cannot hit the Strength row', () => {
    const r = run(c);
    const first = startAction(r, c.state, c.target);
    expect(first.analysis.sourceRows).not.toContain(0);
    expect(first.analysis.keptHits).toEqual([]);
    expect(first.step.risk?.affixes ?? []).not.toContain('Strength');
  });

  // Safe: three rows are kept and only "to Bash" has to change. The recipe
  // is one step: the Occultist enchants "to Bash" until the missing affix is
  // offered, its expected enchants one over that offer chance. The chance is
  // the abstract model's, for the class of junk affixes "to Bash" belongs to,
  // so it is within 1 % of "to Bash"'s own.
  it('enchants the junk row straight into the missing affix', () => {
    const state = item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash'], 'legendary');
    const r = solve(state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
    expect(r.verdict).toBe('safe');
    const recipe = fullRecipe(r);
    expect(recipe.steps).toHaveLength(1);
    const first = startAction(r, state, c.target);
    expect(first.step).toMatchObject({ kind: 'enchant', craft: null, appliesTo: { named: ['to Bash'], leftover: false, locked: false }, want: { affixes: ['Resistance to All Elements'], need: 1 }, count: 1 });
    // The concrete enchant works on "to Bash", the fourth row, and is safe.
    expect(first.analysis.action).toMatchObject({ kind: 'occultist', row: 3 });
    expect(first.analysis.safe).toBe(true);
    const p = occultistOfferChance(CTX, state, 3, 'Resistance to All Elements') ?? NaN;
    expect(p).toBeGreaterThan(0);
    expect(Math.abs(first.step.expectedTries * p - 1)).toBeLessThan(0.01);
    expect(r.materials?.operations).toBeCloseTo(first.step.expectedTries, 9);
  });
});

describe('regression 5: rare ring', () => {
  const c = CASES.ring;

  // Risky (safe under the previous model, whose route carried ready-row
  // warnings on steps that can knock out an obtained target affix). None of
  // the ring's affixes is wanted, so nothing is kept at the start; but every
  // target affix obtained along the way is kept, and the route cannot finish
  // without a step that can hit one.
  it('is risky', () => {
    const r = run(c);
    expect(r.verdict).toBe('risky');
    expect(r.successChance).toBeGreaterThan(0);
    expect(r.successChance).toBeLessThan(1);
    expect(classifyRows(c.state, c.target).every((k) => !k.kept)).toBe(true);
    // The first step is safe; the loss comes from a later step that can hit a target affix obtained earlier.
    expect(startAction(r, c.state, c.target).analysis.keptHits).toEqual([]);
    expect(fullRecipe(r).steps.some((s) => s.risk !== null && s.risk.affixes.length > 0)).toBe(true);
  });

  // Criterion 2: the previous model called this safe; its best recipe now has
  // steps that can change a target affix obtained earlier on the ring, the
  // rows the old route only warned about.
  it('has a best route with steps that can change a target affix obtained earlier', () => {
    const r = run(c);
    const hits = keptRowHits(r, c.target);
    expect(hits.size).toBeGreaterThan(0);
    for (const affix of hits.keys()) expect(c.state.rows.some((row) => row.affix === affix)).toBe(false);
  });

  // Strength is matched by Adept's removal alone among the ring's rows, so
  // the recipe opens by removing it safely.
  it('removes Strength first, with Adept’s', () => {
    const first = startAction(run(c), c.state, c.target);
    expect(first.step).toMatchObject({ kind: 'remove', craft: { operation: 'removeAffix', prism: PRISM.adept }, appliesTo: { named: ['Strength'] }, count: 1 });
    expect(first.analysis.sourceRows).toEqual([0]);
  });
});

describe('regression 8: rare ring with four affixes', () => {
  const c = CASES.rareRing;

  // Risky, like case 5: nothing is kept at the start, but every target affix
  // obtained along the way is kept, and the route cannot finish without a step
  // that can hit one. The ring stays non-Legendary with four affixes, so
  // Remove Affix is legal from the start.
  it('is risky, and Remove Affix is legal on the full ring', () => {
    expect(c.state.rows).toHaveLength(4);
    expect(c.state.rarity).toBe('nonLegendary');
    expect(classifyRows(c.state, c.target).every((k) => !k.kept)).toBe(true);
    expect(analyzeRecipe(c.state, c.target, 'removeAffix', null).sourceRows).toEqual([0, 1, 2, 3]);
    const r = run(c);
    expect(r.verdict).toBe('risky');
    expect(r.successChance).toBeGreaterThan(0);
    expect(r.successChance).toBeLessThan(1);
    expect(startAction(r, c.state, c.target).analysis.keptHits).toEqual([]);
    // The removal comes before any step that changes the row count: it works on the full ring.
    const steps = fullRecipe(r).steps;
    const removal = steps.findIndex((s) => s.kind === 'remove');
    expect(removal).toBeGreaterThanOrEqual(0);
    expect(steps.slice(0, removal).every((s) => s.kind === 'enchant')).toBe(true);
    expect(steps.some((s) => s.risk !== null && s.risk.affixes.length > 0)).toBe(true);
  });

  /** A step as "kind: operation prism (the prism's name without "Tuning Prism") on the named affixes → its aim". */
  const stepLine = (s: RecipeStep): string => {
    const prism = (id: string | null): string => (id === null ? 'no prism' : (gameIndex.prisms.find((p) => p.id === id)?.name.replace(' Tuning Prism', '') ?? id));
    const craft = s.craft === null ? 'Occultist' : `${s.craft.operation} ${prism(s.craft.prism)}`;
    const on = [...s.appliesTo.named, ...(s.appliesTo.leftover ? ['a leftover'] : [])].join(', ');
    const want = s.want === null ? '' : ` → ${s.want.need} of ${s.want.affixes.join(', ')}`;
    const repair = s.repair === null ? '' : `; repair ${s.repair.kind} ${s.repair.craft.operation} ${prism(s.repair.craft.prism)}`;
    return `${s.kind}: ${craft}${on === '' ? '' : ` on ${on}`}${want}${repair}`;
  };

  // Criterion 1, solver side: the player's ring prints as a short straight
  // recipe (at most 12 steps). It first works on the four unwanted affixes
  // (an enchant of Maximum Life, a removal of Life on Kill and Fire
  // Resistance, a reroll of Strength), then adds the rest. The recipe class
  // is narrowed (the plan's Task 2 gate), so its chance (22.2 %) is far
  // below π*'s (82.4 %), which the result names as the reference.
  it('prints a five-step recipe that starts on the four unwanted affixes', () => {
    const r = run(c);
    const recipe = fullRecipe(r);
    expect(recipe.goal).toEqual(c.target.affixes);
    expect(recipe.steps.length).toBeLessThanOrEqual(12);
    expect(recipe.steps.map(stepLine)).toEqual([
      'enchant: Occultist on Maximum Life → 1 of Critical Strike Damage Multiplier',
      "remove: removeAffix Protector's on Life on Kill, Fire Resistance",
      'change: focusedReroll Aggressive on Strength, a leftover → 2 of Critical Strike Chance, Critical Strike Damage Multiplier, Vulnerable Damage Multiplier',
      'add: addAffix Aggressive on a leftover → 3 of Critical Strike Chance, Critical Strike Damage Multiplier, Vulnerable Damage Multiplier; repair reroll focusedReroll Aggressive',
      'add: addAffix Pragmatic on a leftover → 1 of Cooldown Reduction; repair reroll focusedReroll Pragmatic',
    ]);
    expect(recipe.steps[1]?.count).toBe(2);
    expect(r.successChance).toBeCloseTo(2 / 9, 9);
    expect(r.reference?.verdict).toBe('risky');
    expect(r.reference?.successChance).toBeCloseTo(0.8242, 4);
  });
});

describe('regression 6: rare boots with three unwanted affixes', () => {
  const c = CASES.junkBoots;

  // Safe: nothing is kept at the start. Protector's removal matches Armor and
  // Fire Resistance but no target affix, so it strips them safely; a
  // Pragmatic reroll turns Impairment Reduction into Movement Speed, and the
  // other target affixes are added.
  it('removes two unwanted affixes with Protector’s and rerolls the third into Movement Speed', () => {
    const r = run(c);
    expect(r.verdict).toBe('safe');
    expect(classifyRows(c.state, c.target).every((k) => !k.kept)).toBe(true);
    const recipe = fullRecipe(r);
    expect(recipe.steps[0]).toMatchObject({ kind: 'remove', craft: { operation: 'removeAffix', prism: PRISM.protector }, appliesTo: { named: ['Armor', 'Fire Resistance'] }, count: 2 });
    const change = recipe.steps.find((s) => s.kind === 'change');
    expect(change).toMatchObject({ craft: { operation: 'focusedReroll', prism: PRISM.pragmatic }, want: { affixes: ['Movement Speed'], need: 1 } });
    expect(change?.appliesTo.named).toEqual(['Impairment Reduction']);
    for (const s of recipe.steps) expect(s.risk).toBeNull();
  });
});

describe('regression 7: a target with two skill-rank affixes', () => {
  const c = CASES.skillRanks;

  // Impossible: two skill ranks share a family, which the target check
  // rejects under the families assumption; with it off, the target passes.
  it('is impossible under the families assumption and names it', () => {
    const r = run(c, {}, true);
    expect(r.verdict).toBe('impossible');
    expect(r.reasons).toEqual([{ kind: 'familyConflict', affixes: ['to War Cry', 'to Kick'], family: expect.any(String), assumption: 'families' }]);
    expect(r.dependsOn).toContain('families');
  });

  it('is not rejected on that ground with the assumption switched off', () => {
    const r = run(c, { families: false });
    expect(r.reasons.some((reason) => reason.kind === 'familyConflict')).toBe(false);
    expect(r.verdict).not.toBe('impossible');
  });
});

describe('stripping never cuts the safe route off', () => {
  // Only Aggressive and Chromatic prisms at hand. On the empty item an
  // Aggressive add always misses this target; the one-row item it leaves has
  // no kept row. Forcing the strip there would loop back to the empty item
  // for ever. π* is still safe: the override is dropped where it cuts the
  // route off. No straight recipe is safe with these prisms, so the result
  // is a safe recipe with a prism to farm, and it names π*'s safe route.
  const inventory: PrismInventory = { ...NO_PRISMS, [PRISM.aggressive]: null, [PRISM.chromatic]: null };
  const state = item('ChestArmor', ['Physical Resistance', 'Impairment Reduction', 'Life on Kill']);
  const goal = target('Life Regeneration', 'Lightning Resistance', 'Armor');

  it('still finds a safe route with a finite expected cost', () => {
    const r = solve(state, goal, DEFAULT_ASSUMPTIONS, inventory, { checkDependence: true });
    expect(r.reference).toEqual({ verdict: 'safe', successChance: 1 });
    expect(r.verdict).toBe('safeNeedsPrisms');
    expect(r.prismsToFarm.length).toBeGreaterThan(0);
    expect(r.recipe?.steps.length).toBeGreaterThan(0);
    expect(r.recipe?.steps.every((s) => s.risk === null)).toBe(true);
    expect(Number.isFinite(r.materials?.operations ?? Infinity)).toBe(true);
  });
});
