// The ticket's solver regressions 1–8, built from the project owner's real
// items, under the kept-row model: a row whose affix is in the target is
// kept, from the start or from the step that rolls it, and a safe step never
// changes a kept row. Route-wide assertions inspect `policySteps`: the step
// the recommended policy takes at every state it can reach, whatever the
// outcomes, not just the most likely path.
//
// Expected verdicts, each justified where the case is tested:
// - cases 1, 2 (Adept's at hand), 2 (no Adept's) and 6: safe;
// - case 2 with another row enchanted and no Adept's: not safe (safe if you
//   farm Adept's);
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
import { analyzeAction, occultistCandidates, type ActionAnalysis } from '../rules/actions.ts';
import { DEFAULT_ASSUMPTIONS } from '../rules/assumptions.ts';
import { classifyRows } from '../rules/classify.ts';
import { item, target } from '../rules/testUtil.ts';
import type { Assumptions, ItemState, PrismInventory, Target } from '../rules/types.ts';
import { CASES, NO_PRISMS, PRISM, type RegressionCase } from './regressionCases.ts';
import { solve } from './solve.ts';
import { STATABLE_COST_MARGIN } from './strategy.ts';
import type { ListAction, RouteStep, SolveResult } from './types.ts';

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

function cubeOf(step: RouteStep): { operation: OperationId; prism: string | null } | null {
  return step.action.kind === 'cube' ? { operation: step.action.operation, prism: step.action.prism } : null;
}

/** Every kept row a step can change. */
function hitAffixes(step: RouteStep): string[] {
  return step.keptHits.flatMap((h) => h.row.candidates);
}

/**
 * Criterion 2: the printed route of a risky result (whose every branch is
 * `policySteps`) has steps that can change a kept row; returns, per affix of
 * such a row, the step's estimated chance of changing it. Each hit names a
 * kept row whose affix is in the target, with a positive chance, and the
 * step's `failChance` is positive and covers it. The list marks the same
 * risk: its items' loss chances add up to the route's.
 */
function keptRowHits(r: SolveResult, t: Target): Map<string, number> {
  const list = r.strategy;
  if (list === null) throw new Error('no risky route');
  const loss = list.items.reduce((sum, it) => sum + (it.risk?.lossChance ?? 0), 0);
  expect(loss).toBeGreaterThan(0);
  if (list.omittedItems === 0) expect(loss).toBeCloseTo(1 - r.successChance, 6);
  const hits = new Map<string, number>();
  for (const step of r.policySteps) {
    for (const h of step.keptHits) {
      expect(h.row.kept).toBe(true);
      expect(h.row.affix).not.toBeNull();
      expect(t.affixes).toContain(h.row.affix);
      expect(h.chance).toBeGreaterThan(0);
      expect(step.failChance).toBeGreaterThanOrEqual(h.chance - 1e-12);
      const affix = h.row.affix ?? '';
      hits.set(affix, Math.max(hits.get(affix) ?? 0, h.chance));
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
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'removeAffix', prism: PRISM.protector });
    expect(r.next?.analysis.safe).toBe(true);
    expect(r.next?.analysis.sourceRows).toEqual([1]);
  });

  it('reports Remove Affix with Pragmatic as able to hit the kept row', () => {
    const a = analyzeRecipe(c.state, c.target, 'removeAffix', PRISM.pragmatic);
    expect(a.safe).toBe(false);
    expect(a.keptHits.map((h) => h.row)).toEqual([0]);
    expect(c.state.rows[0]).toMatchObject({ affix: 'Movement Speed' });
  });

  it('never uses the Pragmatic prism anywhere on the route', () => {
    const r = run(c);
    expect(r.policySteps.length).toBeGreaterThan(1);
    for (const step of r.policySteps) {
      expect(cubeOf(step)?.prism ?? null).not.toBe(PRISM.pragmatic);
      expect(step.keptHits).toEqual([]);
    }
  });
});

describe('regression 2: rare two-handed axe with three kept rows, plus Strength', () => {
  // Safe in both inventories: the three target rows are kept and the fourth
  // affix is added, which touches no existing row; without Adept's the new
  // row is enchanted into Strength at the Occultist when the add misses.
  it('adds Strength with Adept’s when Adept’s prisms are at hand', () => {
    const r = run(CASES.axe);
    expect(r.verdict).toBe('safe');
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'addAffix', prism: PRISM.adept });
    expect(r.policySteps.map(cubeOf)).toEqual([{ operation: 'addAffix', prism: PRISM.adept }]);
    expect(r.materials?.byPrism).toEqual({ [PRISM.adept]: 1 });
  });

  it('with zero Adept’s prisms, is still safe: add an affix, then reroll that new row at the Occultist until it is Strength', () => {
    const r = run(CASES.axeNoAdept);
    expect(r.verdict).toBe('safe');
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'addAffix' });
    const [first, ...rest] = r.policySteps;
    expect(first !== undefined && cubeOf(first)?.operation).toBe('addAffix');
    expect(first !== undefined && cubeOf(first)?.prism).not.toBe(PRISM.adept);
    expect(rest.length).toBeGreaterThan(0);
    for (const step of rest) {
      expect(step.action.kind).toBe('occultist');
      if (step.action.kind !== 'occultist') continue;
      // The new row: not kept and not yet enchanted, turned into Strength.
      expect(step.action.row.kept).toBe(false);
      expect(step.action.row.enchanted).toBe(false);
      expect(step.action.into).not.toBe('keep');
      if (step.action.into !== 'keep') expect(step.action.into.affix).toBe('Strength');
    }
  });

  for (const c of [CASES.axe, CASES.axeNoAdept]) {
    it(`never recommends a reroll or a removal (${c.name})`, () => {
      for (const step of run(c).policySteps) {
        expect(['focusedReroll', 'chaoticReroll', 'removeAffix']).not.toContain(cubeOf(step)?.operation);
        expect(step.keptHits).toEqual([]);
      }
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
    expect(r.alternative?.strategy.items.some((it) => it.risk !== null)).toBe(true);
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
    expect(r.next).toBeNull();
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
    expect(r.strategy?.items.some((it) => it.risk !== null)).toBe(true);
    // The risk is a kept row being changed somewhere on the policy.
    expect(r.policySteps.some((step) => step.failChance > 0 && step.keptHits.length > 0)).toBe(true);
  });

  // Criterion 2: the previous model called this safe; its best route now has
  // steps that can change Strength, kept from the start, and steps that can
  // change a target affix the route rolled earlier (also kept).
  it('has a best route with steps that can change Strength and target affixes obtained earlier', () => {
    const r = run(c);
    const hits = keptRowHits(r, c.target);
    expect(hits.get('Strength')).toBeGreaterThan(0);
    const obtained = [...hits.keys()].filter((affix) => !c.state.rows.some((row) => row.affix === affix));
    expect(obtained.length).toBeGreaterThan(0);
  });

  it('never proposes Remove Affix or Add Affix', () => {
    const r = run(c);
    for (const step of [...r.policySteps, ...r.steps]) expect(['removeAffix', 'addAffix']).not.toContain(cubeOf(step)?.operation);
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
    expect(r.next?.analysis.sourceRows).not.toContain(0);
    expect(r.next?.analysis.keptHits).toEqual([]);
    expect(hitAffixes(r.policySteps[0] as RouteStep)).not.toContain('Strength');
  });

  // Safe: three rows are kept and only "to Bash" has to change. π* (the
  // printed route with a budget of 1) has the Occultist turn it into a junk
  // class first, then into the missing affix.
  it('enchants a junk row into any member of the class the plan accepts, at the class-level cost', () => {
    const state = item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash'], 'legendary');
    const r = solve(state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false, strategyBudget: 1 });
    const next = r.next;
    expect(next?.action).toMatchObject({ kind: 'occultist', row: 3 });
    expect(next?.anyOf).toEqual(['Dodge Chance', 'Maximum Life']);
    // One outcome per member, and the same expected enchants as the route step.
    const outcomes = next?.analysis.outcomes ?? [];
    const offered = outcomes.filter((o) => o.offered !== false);
    expect(offered.map((o) => o.affix).sort()).toEqual(['Dodge Chance', 'Maximum Life']);
    expect(outcomes.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(1, 12);
    expect(next?.analysis.expectedOperations).toBeCloseTo(r.steps[0]?.expectedOperations ?? 0, 12);
    // One enchant offers a member with the class chance; otherwise the row keeps "to Bash" and takes the slot.
    const pClass = 1 / (next?.analysis.expectedOperations ?? NaN);
    expect(pClass).toBeGreaterThan(0);
    expect(pClass).toBeLessThan(1);
    expect(offered.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(pClass, 12);
    const missed = outcomes.filter((o) => o.offered === false);
    expect(missed).toHaveLength(1);
    expect(missed[0]?.probability).toBeCloseTo(1 - pClass, 12);
    expect(missed[0]?.affix).toBe('to Bash');
    expect(missed[0]?.state.rows[3]).toEqual({ ...state.rows[3], enchanted: true });
    // The members share the class chance by weight.
    const pool = occultistCandidates({ index: gameIndex, assumptions: DEFAULT_ASSUMPTIONS }, state, 3).members.filter((m) => m.name === 'Dodge Chance' || m.name === 'Maximum Life');
    const total = pool.reduce((n, m) => n + m.weight, 0);
    for (const m of pool) expect(offered.find((o) => o.affix === m.name)?.probability).toBeCloseTo((m.weight / total) * pClass, 12);
    const step = r.steps[0]?.action;
    expect(step?.kind === 'occultist' && step.into !== 'keep' ? step.into : null).toEqual({ affix: null, candidates: ['Dodge Chance', 'Maximum Life'] });
    expect(r.strategy?.items).toHaveLength(2);
  });

  // The printed route spends the margin on a shorter list: one item that
  // enchants "to Bash" straight into the missing affix, a little dearer.
  it('prints a one-item list for the same item, within the cost margin of π*', () => {
    const state = item('Legs', ['Strength', 'Fury Regeneration', 'Armor', 'to Bash'], 'legendary');
    const star = solve(state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false, strategyBudget: 1 });
    const r = solve(state, c.target, DEFAULT_ASSUMPTIONS, c.inventory, { checkDependence: false });
    expect(r.verdict).toBe('safe');
    expect(r.strategy?.items.map((it) => it.cases.map((k) => k.action))).toEqual([
      [{ kind: 'occultist', row: { kind: 'unlocked', choices: [['to Bash', 'to Basic Skills', 'to Flay', 'to Frenzy', 'to Lunging Strike']] }, into: ['Resistance to All Elements'] }],
    ]);
    expect(r.next?.action).toEqual({ kind: 'occultist', row: 3, affix: 'Resistance to All Elements' });
    const ops = r.materials?.operations ?? NaN;
    expect(ops).toBeGreaterThan(star.materials?.operations ?? NaN);
    expect(ops).toBeLessThanOrEqual((1 + STATABLE_COST_MARGIN) * (star.materials?.operations ?? NaN));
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
    expect(r.next?.analysis.keptHits).toEqual([]);
    expect(r.policySteps.some((step) => step.failChance > 0 && step.keptHits.length > 0)).toBe(true);
  });

  // Criterion 2: the previous model called this safe; its best route now has
  // steps that can change a target affix obtained earlier on the ring, the
  // rows the old route only warned about.
  it('has a best route with steps that can change a target affix obtained earlier', () => {
    const r = run(c);
    const hits = keptRowHits(r, c.target);
    expect(hits.size).toBeGreaterThan(0);
    for (const affix of hits.keys()) expect(c.state.rows.some((row) => row.affix === affix)).toBe(false);
  });

  // The fourth affix does not make the ring Legendary, so the route can
  // still remove a wrong fourth roll instead of rerolling it.
  it('also removes on a ring with four affixes', () => {
    const r = run(c);
    const removals = r.policySteps.filter((s) => cubeOf(s)?.operation === 'removeAffix');
    expect(removals.length).toBeGreaterThan(0);
    expect(removals.some((step) => step.rows.length === 4)).toBe(true);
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
    expect(r.next?.analysis.keptHits).toEqual([]);
    expect(r.policySteps.some((step) => cubeOf(step)?.operation === 'removeAffix' && step.rows.length === 4)).toBe(true);
    expect(r.policySteps.some((step) => step.failChance > 0 && step.keptHits.length > 0)).toBe(true);
  });

  /** The actions an item of the full list prints, as "operation prism" (the prism's name without "Tuning Prism"), in order, each once. */
  const itemActions = (shape: string): string[] => {
    const prism = (id: string | null): string => (id === null ? 'no prism' : (gameIndex.prisms.find((p) => p.id === id)?.name.replace(' Tuning Prism', '') ?? id));
    const label = (a: ListAction): string => (a.kind === 'cube' ? `${a.operation} ${prism(a.prism)}` : a.into === 'keep' ? 'Occultist keep' : 'Occultist enchant');
    return [...new Set((JSON.parse(shape) as { actions: ListAction[] }).actions.map(label))];
  };

  // Criterion 1, solver side. The ticket expected a list of 10 to 15 items
  // that removes the four affixes first. The best route within the player's
  // priorities is π* itself (26 items, 196 lines): stripping first keeps
  // the chance but costs 24.46 expected operations against π*'s 21.62
  // (+13 %, beyond the 10 % margin), and no rule order keeps the chance.
  // The plan's Notes (Task 5) record why. Pinned as it is.
  it('prints π*’s route: 26 items, the page showing the first 5 and the count of the rest', () => {
    const r = run(c);
    expect(r.strategy?.goal).toEqual(c.target.affixes);
    expect(r.shape).toHaveLength(26);
    expect(r.strategy?.items).toHaveLength(5);
    expect(r.strategy?.omittedItems).toBe(21);
    expect(r.strategy?.omittedLines).toBe(137);
    expect(JSON.parse(r.shape[0] as string).appliesTo).toEqual(['Strength', 'All Damage Multiplier', 'Fire Damage Multiplier', 'Physical Damage Multiplier', 'Attack Speed', 'Damage Over Time Multiplier']);
    expect(r.shape.map(itemActions)).toEqual([
      ['focusedReroll Aggressive'],
      ['Occultist enchant'],
      ['removeAffix Resourceful', 'chaoticReroll Chromatic', 'chaoticReroll Resourceful'],
      ['focusedReroll Aggressive', 'removeAffix no prism', 'addAffix Aggressive'],
      ['removeAffix Pragmatic', "removeAffix Protector's", 'removeAffix Chromatic', 'focusedReroll Aggressive', 'removeAffix Aggressive', "chaoticReroll Protector's", 'chaoticReroll Pragmatic'],
      ['focusedReroll Aggressive', "removeAffix Protector's", 'removeAffix Chromatic', 'removeAffix Aggressive', 'chaoticReroll Chromatic', "chaoticReroll Protector's"],
      ['addAffix Pragmatic'],
      ['Occultist enchant', "removeAffix Protector's", 'removeAffix Chromatic', 'focusedReroll Pragmatic'],
      ['removeAffix Aggressive', "removeAffix Adept's", 'removeAffix no prism', 'focusedReroll Chromatic', "removeAffix Protector's", 'Occultist enchant'],
      ['focusedReroll Chromatic', "removeAffix Protector's", 'Occultist enchant'],
      ['removeAffix Resourceful', 'chaoticReroll Resourceful'],
      ["removeAffix Protector's", 'removeAffix Chromatic', 'focusedReroll Chromatic', 'chaoticReroll Chromatic', 'Occultist enchant'],
      ['removeAffix Aggressive', "removeAffix Adept's", 'removeAffix no prism', "removeAffix Protector's", 'focusedReroll Chromatic', 'Occultist enchant'],
      ["removeAffix Protector's", 'focusedReroll Chromatic', 'removeAffix Chromatic', 'chaoticReroll Chromatic', 'Occultist enchant'],
      ["removeAffix Protector's", 'Occultist enchant'],
      ['focusedReroll Chromatic', 'Occultist enchant'],
      ["removeAffix Protector's", 'focusedReroll Chromatic', 'chaoticReroll Chromatic', 'Occultist enchant'],
      ['Occultist enchant'],
      ['Occultist enchant'],
      ['Occultist enchant'],
      ['focusedReroll Aggressive', "removeAffix Adept's", 'removeAffix no prism', 'focusedReroll Chromatic', "removeAffix Protector's", 'Occultist enchant'],
      ['focusedReroll Aggressive', "removeAffix Adept's", 'removeAffix no prism', "removeAffix Protector's", 'focusedReroll Chromatic', 'Occultist enchant'],
      ['focusedReroll Chromatic', 'Occultist enchant'],
      ["removeAffix Protector's"],
      ["removeAffix Adept's"],
      ['addAffix Aggressive'],
    ]);
  });
});

describe('regression 6: rare boots with three unwanted affixes', () => {
  const c = CASES.junkBoots;

  // Safe: nothing is kept at the start, so the item is stripped with Remove
  // Affix and no prism, and the target affixes are added one by one.
  it('strips the item with Remove Affix and no prism', () => {
    const r = run(c);
    expect(r.verdict).toBe('safe');
    expect(classifyRows(c.state, c.target).every((k) => !k.kept)).toBe(true);
    expect(r.next?.action).toMatchObject({ kind: 'cube', operation: 'removeAffix', prism: null });
    expect(r.steps.slice(0, 3).map(cubeOf)).toEqual([
      { operation: 'removeAffix', prism: null },
      { operation: 'removeAffix', prism: null },
      { operation: 'removeAffix', prism: null },
    ]);
    // Wherever the item has no kept row (the start, every partly stripped
    // item, and an item whose only added row missed), the route strips
    // without a prism.
    const strip = r.policySteps.filter((s) => s.rows.length > 0 && s.rows.every((row) => !row.kept));
    expect(strip.length).toBeGreaterThanOrEqual(3);
    for (const step of strip) expect(cubeOf(step)).toEqual({ operation: 'removeAffix', prism: null });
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
  // for ever. Still safe: the override is dropped where it cuts the route off.
  const inventory: PrismInventory = { ...NO_PRISMS, [PRISM.aggressive]: null, [PRISM.chromatic]: null };
  const state = item('ChestArmor', ['Physical Resistance', 'Impairment Reduction', 'Life on Kill']);
  const goal = target('Life Regeneration', 'Lightning Resistance', 'Armor');

  it('still finds a safe route with a finite expected cost', () => {
    const r = solve(state, goal, DEFAULT_ASSUMPTIONS, inventory, { checkDependence: true });
    expect(r.verdict).toBe('safe');
    expect(r.next).not.toBeNull();
    expect(Number.isFinite(r.materials?.operations ?? Infinity)).toBe(true);
  });
});
